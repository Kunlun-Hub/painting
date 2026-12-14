-- 014_artwork_moderation.sql
-- 区分「作者自行下架」与「管理员下架」：管理员下架的作品，作者不能自行恢复或彻底删除。
ALTER TABLE artworks ADD COLUMN removed_by_admin INTEGER NOT NULL DEFAULT 0;

-- 回填历史数据：现存“已下架”作品中，最近一次下架/恢复类审计是管理员下架的，标记出来。
-- 审计 target_id 是 TEXT，artworks.id 是 INTEGER，需要 CAST。
UPDATE artworks
SET removed_by_admin = 1
WHERE status = 'removed'
  AND (
    SELECT al.action
      FROM audit_logs al
     WHERE al.target_type = 'artwork'
       AND al.target_id = CAST(artworks.id AS TEXT)
       AND al.action IN (
         'admin.artwork.remove',
         'admin.artwork.restore',
         'artwork.unpublish',
         'artwork.restore'
       )
     ORDER BY al.created_at DESC, al.id DESC
     LIMIT 1
  ) = 'admin.artwork.remove';
