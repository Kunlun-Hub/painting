-- 015_town_community.sql
-- 2D 像素艺术街区社区（/town）：广告牌矩阵、虚拟币钱包与流水、打工、装扮、涂鸦公告板、点歌台

CREATE TABLE IF NOT EXISTS town_billboard_slots (
  id            TEXT    PRIMARY KEY,
  name          TEXT    NOT NULL,
  zone          TEXT    NOT NULL,
  tier          TEXT    NOT NULL CHECK (tier IN ('mega', 'large', 'standard', 'poster')),
  x             INTEGER NOT NULL,
  y             INTEGER NOT NULL,
  w             INTEGER NOT NULL,
  h             INTEGER NOT NULL,
  price_coins   INTEGER NOT NULL,
  duration_days INTEGER NOT NULL,
  sort_order    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS town_billboard_orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_id      TEXT    NOT NULL REFERENCES town_billboard_slots(id) ON DELETE CASCADE,
  user_id      INTEGER NULL     REFERENCES users(id) ON DELETE SET NULL,
  source       TEXT    NOT NULL CHECK (source IN ('admin_direct', 'user_apply')),
  content_type TEXT    NOT NULL CHECK (content_type IN ('custom', 'artwork')),
  artwork_id   INTEGER NULL     REFERENCES artworks(id) ON DELETE SET NULL,
  title        TEXT    NOT NULL,
  subtitle     TEXT    NOT NULL DEFAULT '',
  badge        TEXT    NOT NULL DEFAULT '',
  bg_color     TEXT    NOT NULL DEFAULT '#1a1b2e',
  accent_color TEXT    NOT NULL DEFAULT '#ff6b6b',
  image_path   TEXT    NULL,
  link_url     TEXT    NULL,
  cost_coins   INTEGER NOT NULL DEFAULT 0,
  status       TEXT    NOT NULL CHECK (status IN ('pending', 'active', 'rejected', 'expired', 'removed')),
  review_note  TEXT    NULL,
  starts_at    INTEGER NULL,
  ends_at      INTEGER NULL,
  impressions  INTEGER NOT NULL DEFAULT 0,
  clicks       INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_orders_slot_status_ends
  ON town_billboard_orders(slot_id, status, ends_at);

CREATE INDEX IF NOT EXISTS idx_town_orders_status_created
  ON town_billboard_orders(status, created_at);

CREATE INDEX IF NOT EXISTS idx_town_orders_user_created
  ON town_billboard_orders(user_id, created_at);

CREATE TABLE IF NOT EXISTS town_wallets (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coins            INTEGER NOT NULL DEFAULT 100,
  total_earned     INTEGER NOT NULL DEFAULT 100,
  checkin_streak   INTEGER NOT NULL DEFAULT 0,
  last_checkin_day TEXT    NULL,
  equipped_hat     TEXT    NULL,
  equipped_title   TEXT    NULL,
  equipped_aura    TEXT    NULL,
  equipped_outfit  TEXT    NULL,
  avatar_color     TEXT    NOT NULL DEFAULT '#e07a5f',
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS town_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta         INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason        TEXT    NOT NULL,
  ref_id        TEXT    NULL,
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_ledger_user_created
  ON town_ledger(user_id, created_at);

CREATE TABLE IF NOT EXISTS town_work_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_key      TEXT    NOT NULL,
  day_key      TEXT    NOT NULL,
  reward_coins INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_work_logs_user_day
  ON town_work_logs(user_id, day_key, job_key, created_at);

CREATE TABLE IF NOT EXISTS town_user_cosmetics (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key     TEXT    NOT NULL,
  purchased_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_key)
);

CREATE TABLE IF NOT EXISTS town_notices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nickname   TEXT    NOT NULL,
  content    TEXT    NOT NULL,
  color      TEXT    NOT NULL DEFAULT '#fef3c7',
  pinned     INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_notices_created
  ON town_notices(created_at);

CREATE TABLE IF NOT EXISTS town_jukebox (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nickname    TEXT    NOT NULL,
  track_id    TEXT    NOT NULL,
  track_title TEXT    NOT NULL,
  message     TEXT    NOT NULL DEFAULT '',
  cost_coins  INTEGER NOT NULL DEFAULT 20,
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_jukebox_ends
  ON town_jukebox(ends_at);
