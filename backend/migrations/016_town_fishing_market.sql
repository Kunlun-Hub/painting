-- 016_town_fishing_market.sql
-- 2D 像素艺术街区：池塘钓鱼记录、玩家背包物品与跳蚤市场寄售交易

CREATE TABLE IF NOT EXISTS town_inventory_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key       TEXT    NOT NULL,
  category       TEXT    NOT NULL CHECK (category IN ('fish', 'apparel', 'antique', 'curio')),
  rarity         TEXT    NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary')),
  name           TEXT    NOT NULL,
  icon           TEXT    NOT NULL,
  description    TEXT    NOT NULL DEFAULT '',
  size_cm        INTEGER NULL,
  recycle_price  INTEGER NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'owned' CHECK (status IN ('owned', 'listed', 'sold', 'recycled')),
  caught_weather TEXT    NULL,
  caught_period  TEXT    NULL,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_inventory_user_status_created
  ON town_inventory_items(user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS town_market_listings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id         INTEGER NOT NULL REFERENCES town_inventory_items(id) ON DELETE CASCADE,
  seller_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_nickname TEXT    NOT NULL,
  price_coins     INTEGER NOT NULL,
  note            TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold', 'cancelled')),
  buyer_id        INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  buyer_nickname  TEXT    NULL,
  created_at      INTEGER NOT NULL,
  sold_at         INTEGER NULL,
  updated_at      INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_town_market_listings_active_item
  ON town_market_listings(item_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_town_market_listings_status_created
  ON town_market_listings(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_town_market_listings_seller_status
  ON town_market_listings(seller_id, status);

CREATE TABLE IF NOT EXISTS town_fishing_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key   TEXT    NOT NULL,
  category   TEXT    NOT NULL,
  rarity     TEXT    NOT NULL,
  size_cm    INTEGER NULL,
  day_key    TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_town_fishing_logs_user_day
  ON town_fishing_logs(user_id, day_key, created_at DESC);
