// 认证路由：注册 / 登录 / 登出 / 当前用户 / 找回密码
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import argon2 from 'argon2';
import { getDb } from '../db.js';
import { ApiError, Errors } from '../lib/errors.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf, issueCsrf } from '../lib/csrf.js';
import type { Mailer } from '../lib/mailer.js';
import { consume, lastAt } from '../lib/rateLimit.js';
import {
  cookieOptions,
  currentUser,
  destroySession,
  destroyUserSessions,
  hashToken,
  requireUser,
  SESSION_COOKIE,
  createSession,
} from '../lib/session.js';
import { now, minutes, hours } from '../lib/time.js';
import {
  clipUserAgent,
  MAX_PASSWORD_LENGTH,
  normalizeEmail,
  validCode,
  validNickname,
  validPassword,
} from '../lib/validators.js';

const ARGON_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** 登录失败计数：users 表外单独记，避免污染业务字段 */
interface LoginAttempt {
  id: number;
  email: string;
  attempts: number;
  locked_until: number | null;
}

// 同一账号连续失败 5 次锁 15 分钟
const MAX_LOGIN_FAILS = 5;
const LOCK_MINUTES = 15;

function getAttempt(email: string): LoginAttempt | null {
  return (
    (getDb()
      .prepare('SELECT id, email, attempts, locked_until FROM login_attempts WHERE email = ?')
      .get(email) as LoginAttempt | undefined) ?? null
  );
}

function bumpAttempt(email: string): void {
  const db = getDb();
  const row = getAttempt(email);
  if (!row) {
    db.prepare('INSERT INTO login_attempts (email, attempts, locked_until) VALUES (?, 1, NULL)').run(email);
    return;
  }
  const attempts = row.attempts + 1;
  // 达到阈值的那一次就写入锁定时间（本轮已经返回失败，下一次起拒绝）
  const lockedUntil = attempts >= MAX_LOGIN_FAILS ? now() + minutes(LOCK_MINUTES) : null;
  db.prepare('UPDATE login_attempts SET attempts = ?, locked_until = ? WHERE email = ?').run(
    attempts,
    lockedUntil ?? row.locked_until,
    email,
  );
}

function clearAttempt(email: string): void {
  getDb().prepare('DELETE FROM login_attempts WHERE email = ?').run(email);
}

/** 判断是否在锁定期内 */
function isLocked(email: string): boolean {
  const row = getAttempt(email);
  if (!row?.locked_until) return false;
  if (row.locked_until <= now()) {
    // 解锁后计数归零
    clearAttempt(email);
    return false;
  }
  return true;
}

function clientIp(request: FastifyRequest): string {
  return request.ip;
}

export async function registerAuthRoutes(app: FastifyInstance, mailer: Mailer): Promise<void> {
  // ---------- 注册 ----------
  app.post('/api/auth/register', async (request, reply) => {
    assertCsrf(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    const nickname = validNickname(body.nickname);
    const password = validPassword(body.password);

    if (!email) throw Errors.badRequest('邮箱格式不正确');
    if (!nickname) throw Errors.badRequest('昵称需 2-20 个字符');
    if (!password) throw Errors.badRequest('密码需 8-128 位，且需同时包含字母和数字');

    const ip = clientIp(request);
    // 同 IP 每小时最多 5 次注册
    if (!consume(`register:ip:${ip}`, 5, hours(1))) {
      throw Errors.tooMany('注册过于频繁，请稍后再试');
    }

    const db = getDb();
    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);

    // 防枚举：无论邮箱是否存在，对外响应完全一致
    if (!exists) {
      // 占用邮箱的限流计数（按 IP + 按邮箱双维度）
      if (!consume(`register:email:${email}`, 3, hours(1))) {
        // 静默丢弃，仍然返回相同的成功文案
        issueCsrf(reply);
        return reply.status(202).send({ ok: true, message: '申请已提交，请等待审核' });
      }

      const hash = await argon2.hash(password, ARGON_OPTIONS);
      const ts = now();
      db.prepare(
        `INSERT INTO users (email, nickname, password_hash, role, status, created_at, updated_at)
         VALUES (?, ?, ?, 'user', 'pending', ?, ?)`,
      ).run(email, nickname, hash, ts, ts);

      writeAudit({ action: 'auth.register', targetType: 'user', targetId: email, ip });
    } else {
      writeAudit({ action: 'auth.register.duplicate', targetType: 'user', targetId: email, ip });
    }

    issueCsrf(reply);
    return reply.status(202).send({ ok: true, message: '申请已提交，请等待审核' });
  });

  // ---------- 登录 ----------
  app.post('/api/auth/login', async (request, reply) => {
    assertCsrf(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const remember = body.remember === true;

    if (!email || !password || password.length > MAX_PASSWORD_LENGTH) {
      throw Errors.badRequest('邮箱或密码不正确');
    }

    const ip = clientIp(request);

    // 按 IP 的暴力破解兜底
    if (!consume(`login:ip:${ip}`, 30, hours(1))) {
      throw Errors.tooMany('登录尝试过于频繁，请稍后再试');
    }

    // 账号锁定检查：返回与普通失败一致的信息
    if (isLocked(email)) {
      writeAudit({ action: 'auth.login.locked', targetType: 'user', targetId: email, ip });
      throw new ApiError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
    }

    const user = getDb()
      .prepare(
        `SELECT id, email, nickname, password_hash, role, status, review_note
           FROM users WHERE email = ?`,
      )
      .get(email) as
      | {
          id: number;
          email: string;
          nickname: string;
          password_hash: string;
          role: 'user' | 'admin';
          status: 'pending' | 'active' | 'rejected' | 'banned';
          review_note: string | null;
        }
      | undefined;

    let passwordOk = false;
    if (user) {
      try {
        passwordOk = await argon2.verify(user.password_hash, password);
      } catch {
        passwordOk = false;
      }
    }

    if (!user || !passwordOk) {
      bumpAttempt(email);
      writeAudit({ action: 'auth.login.failed', targetType: 'user', targetId: email, ip });
      throw new ApiError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
    }

    // 密码正确：清空失败计数
    clearAttempt(email);

    // 状态分支：pending/rejected/banned 给出明确 code（此时密码已正确，不构成枚举）
    if (user.status === 'pending') {
      // pending 用户按需求「可创作、不可看墙」：也要建立会话，
      // 但响应仍是 403 + PENDING_REVIEW，前端据此提示"审核中"。
      // requireActive 会在作品墙/图片接口上继续拦成 403。
      const { token, expiresAt } = createSession(user.id, {
        ip,
        userAgent: clipUserAgent(request.headers['user-agent']),
        remember,
      });
      reply.setCookie(SESSION_COOKIE, token, cookieOptions(expiresAt));
      issueCsrf(reply);
      writeAudit({ actorId: user.id, action: 'auth.login.pending', targetType: 'user', targetId: user.id, ip });
      throw new ApiError(403, 'PENDING_REVIEW', '账号正在审核中，可先使用创作台，作品墙待审核通过后开放');
    }
    if (user.status === 'rejected') {
      throw new ApiError(403, 'REJECTED', '账号审核未通过', { review_note: user.review_note ?? null });
    }
    if (user.status === 'banned') {
      throw new ApiError(403, 'BANNED', '账号已被封禁');
    }

    const { token, expiresAt } = createSession(user.id, {
      ip,
      userAgent: clipUserAgent(request.headers['user-agent']),
      remember,
    });

    reply.setCookie(SESSION_COOKIE, token, cookieOptions(expiresAt));
    issueCsrf(reply);
    writeAudit({ actorId: user.id, action: 'auth.login.success', targetType: 'user', targetId: user.id, ip });

    return reply.send({
      ok: true,
      user: { id: user.id, email: user.email, nickname: user.nickname, role: user.role, status: user.status },
    });
  });

  // ---------- 登出 ----------
  app.post('/api/auth/logout', async (request, reply) => {
    assertCsrf(request);
    const token = request.cookies?.[SESSION_COOKIE];
    const user = currentUser(request);
    if (token) destroySession(token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    if (user) {
      writeAudit({ actorId: user.id, action: 'auth.logout', targetType: 'user', targetId: user.id, ip: clientIp(request) });
    }
    return reply.send({ ok: true });
  });

  // ---------- 当前用户 ----------
  app.get('/api/auth/me', async (request, reply) => {
    const user = requireUser(request);
    return reply.send({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        nickname: user.nickname,
        role: user.role,
        status: user.status,
      },
    });
  });

  // ---------- 忘记密码：发验证码 ----------
  app.post('/api/auth/forgot', async (request, reply) => {
    assertCsrf(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    if (!email) throw Errors.badRequest('邮箱格式不正确');

    const ip = clientIp(request);
    const minute = 60 * 1000;

    // 同邮箱 60 秒 1 次
    const last = lastAt(`forgot:email:${email}`);
    if (last !== null && now() - last < minute) {
      throw Errors.tooMany('发送过于频繁，请 60 秒后再试');
    }
    // 同邮箱每小时 5 次
    if (!consume(`forgot:email:${email}`, 5, hours(1))) {
      throw Errors.tooMany('该邮箱请求次数过多，请稍后再试');
    }
    // 同 IP 每小时 10 次
    if (!consume(`forgot:ip:${ip}`, 10, hours(1))) {
      throw Errors.tooMany('请求次数过多，请稍后再试');
    }

    // 无论邮箱是否存在都返回同样结果
    const user = getDb().prepare('SELECT id FROM users WHERE email = ?').get(email) as
      | { id: number }
      | undefined;

    if (user) {
      const code = String(cryptoRandomInt(0, 999999)).padStart(6, '0');
      const codeHash = hashToken(code);
      const ts = now();
      const db = getDb();
      // 新码生效即作废旧码，避免同一邮箱同时存在多个可用验证码
      db.prepare(
        "UPDATE email_codes SET used_at = ? WHERE email = ? AND purpose = 'reset' AND used_at IS NULL",
      ).run(ts, email);
      db.prepare(
        `INSERT INTO email_codes (email, code_hash, purpose, expires_at, used_at, ip, created_at)
           VALUES (?, ?, 'reset', ?, NULL, ?, ?)`,
      ).run(email, codeHash, ts + minutes(10), ip, ts);

      await mailer.send({
        to: email,
        subject: '【渲 · AND888】密码重置验证码',
        text: `你的验证码是 ${code}，10 分钟内有效。如非本人操作请忽略本邮件。`,
      });

      writeAudit({ actorId: user.id, action: 'auth.forgot.send', targetType: 'user', targetId: user.id, ip });
    } else {
      writeAudit({ action: 'auth.forgot.unknown', targetType: 'email', targetId: email, ip });
    }

    return reply.send({ ok: true, message: '如果该邮箱已注册，验证码已发送' });
  });

  // ---------- 重置密码 ----------
  app.post('/api/auth/reset', async (request, reply) => {
    assertCsrf(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    const code = validCode(body.code);
    const password = validPassword(body.password);

    if (!email || !code) throw Errors.badRequest('验证码不正确');
    if (!password) throw Errors.badRequest('密码需 8-128 位，且需同时包含字母和数字');

    const ip = clientIp(request);
    // 重置接口按 IP 兜底限流，防止跨邮箱批量尝试
    if (!consume(`reset:ip:${ip}`, 20, hours(1))) {
      throw Errors.tooMany('验证过于频繁，请稍后再试');
    }
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, code_hash, expires_at, used_at
           FROM email_codes
          WHERE email = ? AND purpose = 'reset'
          ORDER BY id DESC LIMIT 1`,
      )
      .get(email) as
      | { id: number; code_hash: string; expires_at: number; used_at: number | null }
      | undefined;

    if (!row || row.used_at !== null || row.expires_at <= now() || row.code_hash !== hashToken(code)) {
      // 验证码错误：同邮箱每小时最多 5 次错误
      if (!consume(`reset:fail:${email}`, 5, hours(1))) {
        throw Errors.tooMany('验证失败次数过多，请重新获取验证码');
      }
      writeAudit({ action: 'auth.reset.invalid', targetType: 'email', targetId: email, ip });
      throw Errors.badRequest('验证码不正确或已过期', 'INVALID_CODE');
    }

    // 原子消费验证码：并发提交同一个码时只有一个请求能成功
    const consumed = db
      .prepare('UPDATE email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(now(), row.id);
    if (consumed.changes !== 1) {
      throw Errors.badRequest('验证码不正确或已过期', 'INVALID_CODE');
    }

    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as
      | { id: number }
      | undefined;
    if (!user) throw Errors.badRequest('验证码不正确或已过期', 'INVALID_CODE');

    const hash = await argon2.hash(password, ARGON_OPTIONS);
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hash,
      now(),
      user.id,
    );
    // 改密后吊销全部会话
    destroyUserSessions(user.id);
    clearAttempt(email);

    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    issueCsrf(reply);
    writeAudit({ actorId: user.id, action: 'auth.reset.success', targetType: 'user', targetId: user.id, ip });

    return reply.send({ ok: true, message: '密码已重置，请重新登录' });
  });
}

/** 安全随机整数 [min, max] */
function cryptoRandomInt(min: number, max: number): number {
  const range = max - min + 1;
  const bytes = Math.ceil(Math.log2(range) / 8) || 1;
  const buffer = new Uint8Array(bytes + 4);
  crypto.getRandomValues(buffer);
  const value = buffer.reduce((acc, byte) => acc * 256 + byte, 0);
  return min + (value % range);
}
