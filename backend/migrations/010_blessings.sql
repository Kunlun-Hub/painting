-- 010_blessings.sql
-- 「王的祝福」与「驱散」。
--
-- 规则：
--   1. 每位审核通过的登录用户，每天可祝福 3 次、驱散 3 次（北京时间 0 点重置）；
--   2. 祝福持续 20 小时；对已祝福的涂鸦再次祝福，刷新为「现在 + 20 小时」；
--   3. 祝福期间该涂鸦不会被任何其它角色踢飞；被踩最多的「乌云倒霉蛋」即使被祝福，
--      乌云和下雨仍然保留；
--   4. 所有祝福状态对所有访客可见（由 /api/zoo 下发 blessed_until）。
--
-- 数据安全：本迁移只新增两张表，不修改、不删除任何现有表的数据。

CREATE TABLE IF NOT EXISTS artwork_blessings (
  artwork_id INTEGER PRIMARY KEY REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blessings_expires
  ON artwork_blessings (expires_at);

-- 每次祝福 / 驱散都记一条，用于「每人每天各 3 次」的计数
CREATE TABLE IF NOT EXISTS blessing_actions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('bless', 'dispel')),
  day_key    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blessing_actions_user_day
  ON blessing_actions (user_id, kind, day_key);

CREATE INDEX IF NOT EXISTS idx_blessing_actions_artwork
  ON blessing_actions (artwork_id);
