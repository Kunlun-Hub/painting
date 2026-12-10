-- 005_interactions.sql
-- 作品互动：点赞、收藏。同一用户对同一作品只能有一条有效记录（可取消）。
-- 计数采用「明细表 + 聚合查询」，避免维护冗余计数导致不一致。

CREATE TABLE IF NOT EXISTS artwork_likes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (artwork_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_likes_artwork ON artwork_likes (artwork_id);
CREATE INDEX IF NOT EXISTS idx_likes_user ON artwork_likes (user_id);

CREATE TABLE IF NOT EXISTS artwork_favorites (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (artwork_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_favorites_artwork ON artwork_favorites (artwork_id);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON artwork_favorites (user_id);
