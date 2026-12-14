// 会话与鉴权：cookie 里只放随机 token，数据库只存 sha256 哈希
import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { IS_PROD } from '../config.js';
import { getDb } from '../db.js';
import { ApiError, Errors } from './errors.js';
import { days, now } from './time.js';

export const SESSION_COOKIE = 'sid';
const SESSION_TTL = days(7);
const REMEMBER_TTL = days(30);

export interface SessionUser {
  id: number;
  email: string;
  nickname: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'rejected' | 'banned';
  review_note: string | null;
}

interface SessionRow {
  session_id: number;
  expires_at: number;
  user_id: number;
  email: string;
  nickname: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'rejected' | 'banned';
  review_note: string | null;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** 创建会话，返回明文 token（只此一次出现在内存/响应中） */
export function createSession(
  userId: number,
  meta: { ip?: string; userAgent?: string | null; remember?: boolean },
): { token: string; expiresAt: number } {
  const token = crypto.randomBytes(32).toString('hex');
  const ttl = meta.remember ? REMEMBER_TTL : SESSION_TTL;
  const expiresAt = now() + ttl;

  getDb()
    .prepare(
      `INSERT INTO sessions (user_id, token_hash, ip, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, hashToken(token), meta.ip ?? null, meta.userAgent ?? null, expiresAt, now());

  return { token, expiresAt };
}

/** 吊销单个会话 */
export function destroySession(token: string): void {
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

/** 吊销某用户全部会话（改密、封禁时用） */
export function destroyUserSessions(userId: number): void {
  getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

/** 从请求 cookie 解析当前用户；会话过期或用户被删则返回 null */
export function currentUser(request: FastifyRequest): SessionUser | null {
  const token = request.cookies?.[SESSION_COOKIE];
  if (!token) return null;

  const row = getDb()
    .prepare(
      `SELECT s.id AS session_id, s.expires_at,
              u.id AS user_id, u.email, u.nickname, u.role, u.status, u.review_note
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`,
    )
    .get(hashToken(token)) as SessionRow | undefined;

  if (!row) return null;

  if (row.expires_at <= now()) {
    getDb().prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  return {
    id: row.user_id,
    email: row.email,
    nickname: row.nickname,
    role: row.role,
    status: row.status,
    review_note: row.review_note,
  };
}

/**
 * 必须登录；未登录抛 401。
 * pending 允许登录（产品设计：可先创作，不可看作品墙），
 * rejected / banned 即使残留旧会话也一律拒绝，避免继续写入。
 */
export function requireUser(request: FastifyRequest): SessionUser {
  const user = currentUser(request);
  if (!user) throw Errors.unauthorized();
  if (user.status === 'rejected') {
    throw new ApiError(403, 'REJECTED', '账号审核未通过', {
      review_note: user.review_note,
    });
  }
  if (user.status === 'banned') {
    throw new ApiError(403, 'BANNED', '账号已被封禁');
  }
  return user;
}

/** 必须管理员 */
export function requireAdmin(request: FastifyRequest): SessionUser {
  const user = requireUser(request);
  if (user.role !== 'admin') throw Errors.forbidden('需要管理员权限');
  return user;
}

/** 必须 active（作品墙、发布等） */
export function requireActive(request: FastifyRequest): SessionUser {
  const user = requireUser(request);
  if (user.status === 'pending') {
    throw new ApiError(403, 'PENDING_REVIEW', '账号正在审核中，审核通过后即可浏览');
  }
  if (user.status === 'rejected') {
    throw new ApiError(403, 'REJECTED', '账号审核未通过', {
      review_note: user.review_note,
    });
  }
  if (user.status === 'banned') {
    throw new ApiError(403, 'BANNED', '账号已被封禁');
  }
  return user;
}

/** 写 cookie 的统一参数 */
export function cookieOptions(expiresAt: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: IS_PROD,
    path: '/',
    expires: new Date(expiresAt),
  };
}

/** 清理过期会话（启动时或定时调用） */
export function purgeExpiredSessions(): void {
  getDb().prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
}
