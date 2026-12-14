-- 017_town_vehicles_and_gear.sql
-- 2D 像素艺术街区：钓获限定服饰穿戴、街区载具系统与鱼王排行榜索引

ALTER TABLE town_wallets ADD COLUMN equipped_fishing_apparel TEXT NULL;
ALTER TABLE town_wallets ADD COLUMN equipped_vehicle TEXT NULL;
ALTER TABLE town_wallets ADD COLUMN riding_vehicle INTEGER NOT NULL DEFAULT 0;

ALTER TABLE town_fishing_logs ADD COLUMN caught_weather TEXT NULL;
ALTER TABLE town_fishing_logs ADD COLUMN caught_period TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_town_fishing_logs_category_size
  ON town_fishing_logs(category, size_cm DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_town_fishing_logs_item_size
  ON town_fishing_logs(item_key, size_cm DESC, created_at ASC);
