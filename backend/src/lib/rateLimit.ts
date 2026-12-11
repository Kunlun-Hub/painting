// 基于 SQLite 的滑窗限流（不引 Redis，量级完全够用）
// 计数放在 settings 之外的独立表结构里，随迁移演进；这里用内存+持久双方案中的持久方案。
import { getDb } from '../db.js';

const WINDOW_MS = 60 * 60 * 1000; // 默认 1 小时窗口

export type RateKey = string;

/**
 * 检查并消费一次配额。
 * @returns 是否允许本次操作
 */
const RETENTION_MS = 24 * 60 * 60 * 1000;

/** 清掉超过保留期的限流记录（启动与定时维护时调用） */
export function purgeOldRateLimits(olderThanMs = RETENTION_MS): void {
  getDb().prepare('DELETE FROM rate_limits WHERE created_at < ?').run(Date.now() - olderThanMs);
}

export function consume(key: RateKey, limit: number, windowMs = WINDOW_MS): boolean {
  const now = Date.now();
  const windowStart = now - windowMs;
  const db = getDb();

  const tx = db.transaction(() => {
    purgeOldRateLimits();
    const row = db
      .prepare('SELECT COUNT(*) AS c FROM rate_limits WHERE key = ? AND created_at >= ?')
      .get(key, windowStart) as { c: number };

    if (row.c >= limit) return false;

    db.prepare('INSERT INTO rate_limits (key, created_at) VALUES (?, ?)').run(key, now);
    return true;
  });

  return tx() as boolean;
}

/** 只统计不消费（用于判断是否还可发送） */
export function count(key: RateKey, windowMs = WINDOW_MS): number {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM rate_limits WHERE key = ? AND created_at >= ?')
    .get(key, Date.now() - windowMs) as { c: number };
  return row.c;
}

/** 最近一次操作的时间戳（用于 60 秒冷却） */
export function lastAt(key: RateKey): number | null {
  const db = getDb();
  const row = db
    .prepare('SELECT MAX(created_at) AS t FROM rate_limits WHERE key = ?')
    .get(key) as { t: number | null };
  return row.t ?? null;
}
