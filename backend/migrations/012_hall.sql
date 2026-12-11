-- 展厅多人同场：私密展厅邀请 + 游戏战绩

CREATE TABLE IF NOT EXISTS hall_invites (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hall_invites_owner ON hall_invites (owner_id);
CREATE INDEX IF NOT EXISTS idx_hall_invites_expires ON hall_invites (expires_at);

-- 每用户每游戏一行：参加次数、胜场、经验/等级
CREATE TABLE IF NOT EXISTS hall_game_stats (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game        TEXT NOT NULL CHECK (game IN ('graffiti', 'lts')),
  plays       INTEGER NOT NULL DEFAULT 0,
  wins        INTEGER NOT NULL DEFAULT 0,
  xp          INTEGER NOT NULL DEFAULT 0,
  level       INTEGER NOT NULL DEFAULT 1,
  best_rank   INTEGER,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, game)
);

CREATE INDEX IF NOT EXISTS idx_hall_stats_leaderboard
  ON hall_game_stats (game, wins DESC, plays DESC);

-- 每局每个玩家的结算记录
CREATE TABLE IF NOT EXISTS hall_game_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  game        TEXT NOT NULL CHECK (game IN ('graffiti', 'lts')),
  room_id     TEXT NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rank        INTEGER NOT NULL,
  score       REAL,
  players     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hall_history_user ON hall_game_history (user_id, created_at DESC);
-- 同一房间同一玩家只结算一次，避免重复上报刷战绩
CREATE UNIQUE INDEX IF NOT EXISTS idx_hall_history_room_user
  ON hall_game_history (room_id, user_id);
