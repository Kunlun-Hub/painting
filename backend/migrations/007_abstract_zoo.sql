-- 007_abstract_zoo.sql
-- 抽象动物园：把作品笔迹单独做成可公开展示的「果冻生物」。
--
-- 设计要点：
--   1. 只新增字段，不改动、不删除任何现有数据（ALTER TABLE ADD COLUMN 安全）
--   2. in_zoo      —— 是否加入动物园，默认 1（现有作品自动全部加入）
--   3. zoo_blocked —— 管理员踢出标记；被踢出后用户不能自行加回
--
-- 注意：SQLite 的 ADD COLUMN 带 DEFAULT 时，已有行会自动填充该默认值。

ALTER TABLE artworks ADD COLUMN in_zoo INTEGER NOT NULL DEFAULT 1;
ALTER TABLE artworks ADD COLUMN zoo_blocked INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_artworks_zoo
  ON artworks (status, in_zoo, zoo_blocked);
