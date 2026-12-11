-- 私人展厅公开开关：开启后其他用户可在公共展厅查看作品时直接进入
ALTER TABLE users ADD COLUMN hall_public INTEGER NOT NULL DEFAULT 0;
