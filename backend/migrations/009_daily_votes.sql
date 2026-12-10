-- 009_daily_votes.sql
-- 点赞改为「按天计次」，并新增点踩。
--
-- 规则：
--   1. 每位用户每天最多点赞 5 次、点踩 5 次；
--   2. 同一天对同一作品只能赞/踩一次；第二天可以再次赞/踩；
--   3. 赞和踩互斥：同一天对同一作品赞了就不能踩，反之亦然。
--
-- 因为旧的 artwork_likes 上有 UNIQUE(artwork_id, user_id)，
-- 不重建表就无法记录「第二天再次点赞」，所以这里重建表。
--
-- ⚠️ 数据安全：新表逐行复制旧表全部记录（id / artwork_id / user_id / created_at 原样保留，
--    day_key 由 created_at 按北京时间换算），全部在迁移事务内完成；
--    任何一步失败都会整体回滚，旧表数据不会被破坏。
--    执行前请先跑 deploy/bin/backup.sh 做数据库热备份。

CREATE TABLE artwork_likes_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_key    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (artwork_id, user_id, day_key)
);

INSERT INTO artwork_likes_new (id, artwork_id, user_id, day_key, created_at)
SELECT id,
       artwork_id,
       user_id,
       strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', '+8 hours'),
       created_at
  FROM artwork_likes;

DROP TABLE artwork_likes;
ALTER TABLE artwork_likes_new RENAME TO artwork_likes;

CREATE INDEX IF NOT EXISTS idx_likes_artwork ON artwork_likes (artwork_id);
CREATE INDEX IF NOT EXISTS idx_likes_user_day ON artwork_likes (user_id, day_key);

CREATE TABLE IF NOT EXISTS artwork_dislikes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_key    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (artwork_id, user_id, day_key)
);

CREATE INDEX IF NOT EXISTS idx_dislikes_artwork ON artwork_dislikes (artwork_id);
CREATE INDEX IF NOT EXISTS idx_dislikes_user_day ON artwork_dislikes (user_id, day_key);
