-- 006_comments.sql
-- 作品评论：一层评论即可，不做楼中楼（此处留 parent_id 以便后续扩展，暂不使用）。
CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artwork_id INTEGER NOT NULL REFERENCES artworks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_comments_artwork
  ON comments (artwork_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_user
  ON comments (user_id, created_at);
