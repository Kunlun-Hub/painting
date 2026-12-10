-- 011_followers.sql
-- 「王的跟班」。
--
-- 规则：
--   1. 每位审核通过的登录用户，每天可设置 3 次跟班（北京时间 0 点重置）；
--   2. 跟班状态持续 20 小时，到期自动失效；
--   3. 跟班头顶显示侍从图标，会主动去找当前的王贴贴；
--      贴贴后获得 40 秒金光，金光期间可以主动追着其它涂鸦踢；
--      金光结束后再次去找王，如此循环（金光属于前端动画状态，不落库）；
--   4. 王不会踢自己的跟班；其它角色仍可踢跟班（例如跟班恰好是乌云倒霉蛋时）；
--   5. 王本身不能设置成跟班。
--
-- 数据安全：只新增两张表，不修改、不删除任何现有数据。

CREATE TABLE IF NOT EXISTS artwork_followers (
  artwork_id INTEGER PRIMARY KEY REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_followers_expires
  ON artwork_followers (expires_at);

-- 每次设置跟班记一条，用于「每人每天 3 次」的计数
CREATE TABLE IF NOT EXISTS follower_actions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  day_key    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_follower_actions_user_day
  ON follower_actions (user_id, day_key);

CREATE INDEX IF NOT EXISTS idx_follower_actions_artwork
  ON follower_actions (artwork_id);
