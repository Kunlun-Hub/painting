// 私密展厅邀请：只存 token 的 sha256，默认 7 天有效
import crypto from 'node:crypto';
import { getDb } from '../db.js';
import { days, now } from './time.js';

const INVITE_TTL = days(7);
/** 每位房主最多保留的未过期邀请数，超出时删最旧的 */
const MAX_INVITES_PER_OWNER = 5;

export interface HallInviteInfo {
  ownerId: number;
  ownerNickname: string;
  expiresAt: number;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** 为房主创建一条邀请，返回明文 token（只出现一次） */
export function createHallInvite(ownerId: number): { token: string; expiresAt: number } {
  const db = getDb();
  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = now() + INVITE_TTL;

  // 顺手清掉过期邀请，避免表无限增长
  db.prepare('DELETE FROM hall_invites WHERE expires_at <= ?').run(now());
  db.prepare(
    `INSERT INTO hall_invites (owner_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(ownerId, hashToken(token), expiresAt, now());

  // 只留最新的几条，链接可反复生成但不至于无限堆积
  db.prepare(
    `DELETE FROM hall_invites
      WHERE owner_id = ?
        AND id NOT IN (
          SELECT id FROM hall_invites WHERE owner_id = ? ORDER BY id DESC LIMIT ?
        )`,
  ).run(ownerId, ownerId, MAX_INVITES_PER_OWNER);

  return { token, expiresAt };
}

/** 解析邀请；无效或过期返回 null */
export function resolveHallInvite(token: string): HallInviteInfo | null {
  if (!token || token.length > 128) return null;
  const row = getDb()
    .prepare(
      `SELECT i.owner_id, i.expires_at, u.nickname AS owner_nickname
         FROM hall_invites i
         JOIN users u ON u.id = i.owner_id
        WHERE i.token_hash = ?
          AND u.status = 'active'`,
    )
    .get(hashToken(token)) as
    | { owner_id: number; expires_at: number; owner_nickname: string }
    | undefined;

  if (!row) return null;
  if (row.expires_at <= now()) return null;
  return { ownerId: row.owner_id, ownerNickname: row.owner_nickname, expiresAt: row.expires_at };
}
