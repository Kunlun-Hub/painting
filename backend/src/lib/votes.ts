// 每日赞 / 踩：统一「按天」的计数口径
//
// 每天（北京时间 00:00 切换）每位用户最多：
//   - 点赞 5 次
//   - 点踩 5 次
// 同一作品同一天只能赞/踩一次；到了新的一天可以再次赞/踩。
import { getDb } from '../db.js';

export const DAILY_VOTE_LIMIT = 5;

export type VoteTable = 'artwork_likes' | 'artwork_dislikes';

/** 北京时间的日期键（YYYY-MM-DD）。中国无夏令时，+8 小时即可。 */
export function todayKey(ts = Date.now()): string {
  return new Date(ts + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 今天已经用掉的次数 */
export function countVotesToday(
  table: VoteTable,
  userId: number,
  day = todayKey(),
): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE user_id = ? AND day_key = ?`)
    .get(userId, day) as { c: number };
  return row.c;
}

/** 今天还剩几次 */
export function remainingVotesToday(table: VoteTable, userId: number, day = todayKey()): number {
  return Math.max(0, DAILY_VOTE_LIMIT - countVotesToday(table, userId, day));
}

/** 今天是否已经对这件作品投过票 */
export function hasVotedToday(
  table: VoteTable,
  artworkId: number,
  userId: number,
  day = todayKey(),
): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 AS x FROM ${table} WHERE artwork_id = ? AND user_id = ? AND day_key = ?`,
    )
    .get(artworkId, userId, day);
  return Boolean(row);
}
