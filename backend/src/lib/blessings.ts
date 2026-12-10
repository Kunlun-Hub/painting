// 王的祝福 / 驱散：服务端的持久化与每日次数
//
// 规则（与 010_blessings.sql 保持一致）：
//   - 祝福持续 20 小时，按服务器时间计算；
//   - 每人每天（北京时间 0 点重置）可祝福 3 次、驱散 3 次；
//   - 对已祝福的涂鸦再次祝福会刷新为「现在 + 20 小时」，并消耗一次当日祝福次数；
//   - 驱散只对「当前仍在祝福中」的涂鸦生效，不消耗次数之外的任何数据。
import { getDb } from '../db.js';
import { hours, now } from './time.js';
import { todayKey } from './votes.js';

export const DAILY_BLESS_LIMIT = 3;
export const DAILY_DISPEL_LIMIT = 3;
export const BLESSING_DURATION = hours(20);

export type BlessingAction = 'bless' | 'dispel';

export interface BlessingRow {
  artwork_id: number;
  user_id: number;
  expires_at: number;
  created_at: number;
  updated_at: number;
}

/** 读取某件作品当前仍在生效的祝福；过期或不存在返回 null */
export function activeBlessing(artworkId: number, at = now()): BlessingRow | null {
  const row = getDb()
    .prepare(
      `SELECT artwork_id, user_id, expires_at, created_at, updated_at
         FROM artwork_blessings
        WHERE artwork_id = ? AND expires_at > ?`,
    )
    .get(artworkId, at) as BlessingRow | undefined;
  return row ?? null;
}

/** 某用户今天已经用掉的次数 */
export function countActionsToday(
  kind: BlessingAction,
  userId: number,
  day = todayKey(),
): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS c FROM blessing_actions
        WHERE user_id = ? AND kind = ? AND day_key = ?`,
    )
    .get(userId, kind, day) as { c: number };
  return row.c;
}

/** 某用户今天剩余的祝福 / 驱散次数 */
export function blessingQuota(userId: number, day = todayKey()) {
  return {
    bless_remaining: Math.max(0, DAILY_BLESS_LIMIT - countActionsToday('bless', userId, day)),
    dispel_remaining: Math.max(0, DAILY_DISPEL_LIMIT - countActionsToday('dispel', userId, day)),
    daily_limit: DAILY_BLESS_LIMIT,
  };
}

/** 记一条操作日志（由调用方放在事务里） */
export function recordBlessingAction(
  kind: BlessingAction,
  userId: number,
  artworkId: number,
  at = now(),
): void {
  getDb()
    .prepare(
      `INSERT INTO blessing_actions (user_id, artwork_id, kind, day_key, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(userId, artworkId, kind, todayKey(at), at);
}
