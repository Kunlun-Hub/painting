// 王的跟班：服务端持久化与每日次数
//
// 规则（与 011_followers.sql 保持一致）：
//   - 跟班状态持续 20 小时，到期自动失效；
//   - 每人每天（北京时间 0 点重置）可设置 3 次跟班；
//   - 对已经是跟班的涂鸦再次设置，会刷新为「现在 + 20 小时」并消耗一次当日次数；
//   - 40 秒金光属于前端动画状态，不落库。
import { getDb } from '../db.js';
import { hours, now } from './time.js';
import { todayKey } from './votes.js';

export const DAILY_FOLLOWER_LIMIT = 3;
export const FOLLOWER_DURATION = hours(20);

export interface FollowerRow {
  artwork_id: number;
  user_id: number;
  expires_at: number;
  created_at: number;
  updated_at: number;
}

/** 读取某件作品当前仍在生效的跟班状态；过期或不存在返回 null */
export function activeFollower(artworkId: number, at = now()): FollowerRow | null {
  const row = getDb()
    .prepare(
      `SELECT artwork_id, user_id, expires_at, created_at, updated_at
         FROM artwork_followers
        WHERE artwork_id = ? AND expires_at > ?`,
    )
    .get(artworkId, at) as FollowerRow | undefined;
  return row ?? null;
}

/** 某用户今天已经用掉的跟班次数 */
export function countFollowerActionsToday(userId: number, day = todayKey()): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS c FROM follower_actions
        WHERE user_id = ? AND day_key = ?`,
    )
    .get(userId, day) as { c: number };
  return row.c;
}

/** 某用户今天剩余的跟班次数 */
export function followerQuota(userId: number, day = todayKey()) {
  return {
    follow_remaining: Math.max(0, DAILY_FOLLOWER_LIMIT - countFollowerActionsToday(userId, day)),
    daily_limit: DAILY_FOLLOWER_LIMIT,
  };
}

/** 记一条操作日志（由调用方放在事务里） */
export function recordFollowerAction(
  userId: number,
  artworkId: number,
  at = now(),
): void {
  getDb()
    .prepare(
      `INSERT INTO follower_actions (user_id, artwork_id, day_key, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(userId, artworkId, todayKey(at), at);
}
