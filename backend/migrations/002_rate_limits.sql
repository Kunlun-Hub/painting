-- 002_rate_limits.sql
-- 限流计数表：一个事件一行，过期由写入时顺带清理
CREATE TABLE IF NOT EXISTS rate_limits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_key_created
  ON rate_limits (key, created_at);
CREATE INDEX IF NOT EXISTS idx_rate_limits_created
  ON rate_limits (created_at);
