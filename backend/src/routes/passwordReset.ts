// 密码重置一次性链接：管理员在后台为用户生成，用户凭链接设新密码
import type { FastifyInstance, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import { APP_ORIGIN } from '../config.js';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf } from '../lib/csrf.js';
import { hashToken } from '../lib/session.js';
import { destroyUserSessions, requireAdmin } from '../lib/session.js';
import { now, minutes } from '../lib/time.js';
import { validPassword } from '../lib/validators.js';

const TOKEN_TTL = minutes(30);

const ARGON_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

function ipOf(request: FastifyRequest): string {
  return request.ip;
}

export async function registerPasswordResetRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 管理员生成一次性链接 ----------
  app.post('/api/admin/users/:id/reset-link', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const rawId = Number.parseInt(String((request.params as Record<string, unknown>).id), 10);
    if (!Number.isFinite(rawId) || rawId <= 0) throw Errors.badRequest('ID 不合法');

    const target = getDb()
      .prepare('SELECT id, email, nickname FROM users WHERE id = ?')
      .get(rawId) as { id: number; email: string; nickname: string } | undefined;
    if (!target) throw Errors.notFound('用户不存在');

    // 作废该用户旧的未使用令牌
    getDb()
      .prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL')
      .run(target.id);

    const token = crypto.randomBytes(32).toString('hex');
    const ts = now();
    getDb()
      .prepare(
        `INSERT INTO password_reset_tokens (user_id, token_hash, issued_by, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`,
      )
      .run(target.id, hashToken(token), admin.id, ts + TOKEN_TTL, ts);

    writeAudit({
      actorId: admin.id,
      action: 'admin.user.reset_link',
      targetType: 'user',
      targetId: target.id,
      ip: ipOf(request),
    });

    return reply.send({
      ok: true,
      url: `${APP_ORIGIN}/reset-link?token=${token}`,
      expires_at: ts + TOKEN_TTL,
    });
  });

  // ---------- 校验令牌（页面打开时调用，不消耗）----------
  app.get('/api/auth/reset-link', async (request, reply) => {
    const token = (request.query as Record<string, unknown>).token;
    if (typeof token !== 'string' || token.length < 32) {
      throw Errors.badRequest('链接无效或已过期', 'INVALID_TOKEN');
    }
    const row = getDb()
      .prepare(
        `SELECT t.id, t.expires_at, t.used_at, u.email, u.nickname
           FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
          WHERE t.token_hash = ?`,
      )
      .get(hashToken(token)) as
      | { id: number; expires_at: number; used_at: number | null; email: string; nickname: string }
      | undefined;

    if (!row || row.used_at !== null || row.expires_at <= now()) {
      throw Errors.badRequest('链接无效或已过期', 'INVALID_TOKEN');
    }

    return reply.send({ ok: true, email: row.email, nickname: row.nickname, expires_at: row.expires_at });
  });

  // ---------- 使用令牌重置密码 ----------
  app.post('/api/auth/reset-link', async (request, reply) => {
    assertCsrf(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const token = typeof body.token === 'string' ? body.token : '';
    const password = validPassword(body.password);

    if (!token) throw Errors.badRequest('链接无效或已过期', 'INVALID_TOKEN');
    if (!password) throw Errors.badRequest('密码至少 8 位，且需同时包含字母和数字');

    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, user_id, expires_at, used_at
           FROM password_reset_tokens WHERE token_hash = ?`,
      )
      .get(hashToken(token)) as
      | { id: number; user_id: number; expires_at: number; used_at: number | null }
      | undefined;

    if (!row || row.used_at !== null || row.expires_at <= now()) {
      throw Errors.badRequest('链接无效或已过期', 'INVALID_TOKEN');
    }

    const hash = await argon2.hash(password, ARGON_OPTIONS);
    const ts = now();

    const tx = db.transaction(() => {
      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(ts, row.id);
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hash,
        ts,
        row.user_id,
      );
      // 同用户其它未用令牌一并作废
      db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL').run(
        row.user_id,
      );
    });
    tx();

    destroyUserSessions(row.user_id);
    writeAudit({
      action: 'auth.reset_link.success',
      targetType: 'user',
      targetId: row.user_id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, message: '密码已重置，请使用新密码登录' });
  });
}
