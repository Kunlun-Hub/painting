-- 008_zoo_image.sql
-- 抽象动物园改用「透明底压缩图」，不再下发笔迹数据。
-- 只新增字段：
--   zoo_image_path —— 透明底 webp 的磁盘路径；为空表示还没生成（不进动物园）
--
-- 为什么不在接口里实时从笔迹生成：
--   1. 传笔迹 JSON 体积大（单只几十上百 KB），前端还要逐笔重绘
--   2. 之前限制笔数导致「最后画的五官被截断」
--   3. 图片方案传输更小、零解析、无截断

ALTER TABLE artworks ADD COLUMN zoo_image_path TEXT;
