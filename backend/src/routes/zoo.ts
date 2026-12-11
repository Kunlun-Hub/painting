// 抽象动物园
//
// 方案：动物园直接使用「透明底的压缩图」，不再下发笔迹数据。
//   - 用户保存/发布作品时，前端额外导出一张只有笔迹的透明图
//   - 后端用 sharp 压缩成 webp 存盘，路径记录在 artworks.zoo_image_path
//   - 动物园接口只返回图片 URL，浏览器直接用 <img> 加载
//
// 优点：传输小、零解析、无截断风险（不会像传笔迹那样丢掉最后画的五官）。
//
// 权限说明：
//   动物园对未登录访客公开，因此 /api/zoo 无需登录。
//   下发的只有已经压缩好的透明 webp 图片地址，不暴露原图、笔迹、文字等内容。
//   原图接口 /api/artworks/:id/image 仍然要求登录。
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf } from '../lib/csrf.js';
import { sendCachedFile } from '../lib/sendFile.js';
import { requireUser, requireAdmin } from '../lib/session.js';
import { now } from '../lib/time.js';

const ZOO_MAX = 20;

function parseId(raw: unknown): number {
  const id = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(id) || id <= 0) throw Errors.badRequest('ID 不合法');
  return id;
}

interface ZooRow {
  id: number;
  title: string;
  author: string;
  zoo_image_path: string | null;
  like_count: number;
  dislike_count: number;
  blessed_until: number | null;
  follower_until: number | null;
}

export async function registerZooRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 动物园列表（公开，无需登录） ----------
  app.get('/api/zoo', async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawLimit = Number.parseInt(String(query.limit ?? ZOO_MAX), 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, ZOO_MAX) : ZOO_MAX;

    let rows: ZooRow[] = [];
    try {
      rows = getDb()
        .prepare(
          `SELECT a.id, a.title, a.zoo_image_path, u.nickname AS author,
                  (SELECT COUNT(*) FROM artwork_likes l WHERE l.artwork_id = a.id) AS like_count,
                  (SELECT COUNT(*) FROM artwork_dislikes d WHERE d.artwork_id = a.id) AS dislike_count,
                  (SELECT b.expires_at FROM artwork_blessings b
                    WHERE b.artwork_id = a.id AND b.expires_at > ?) AS blessed_until,
                  (SELECT f.expires_at FROM artwork_followers f
                    WHERE f.artwork_id = a.id AND f.expires_at > ?) AS follower_until
             FROM artworks a JOIN users u ON u.id = a.user_id
            WHERE a.status = 'published'
              AND a.in_zoo = 1
              AND a.zoo_blocked = 0
              AND a.zoo_image_path IS NOT NULL
              AND u.status = 'active'
            ORDER BY a.updated_at DESC, a.id DESC
            LIMIT ?`,
        )
        .all(now(), now(), limit) as ZooRow[];
    } catch (error) {
      // 迁移尚未执行（字段不存在）时返回空列表，但真实故障要留下日志
      request.log.warn({ err: error }, '抽象动物园列表查询失败');
      return reply.send({ ok: true, items: [] });
    }

    const items = rows
      .filter((row) => Boolean(row.zoo_image_path) && fs.existsSync(row.zoo_image_path as string))
      .map((row) => ({
        id: row.id,
        title: row.title,
        author: row.author,
        like_count: row.like_count,
        dislike_count: row.dislike_count,
        // 王的祝福到期时间（毫秒）；null 表示没有圣盾
        blessed_until: row.blessed_until ?? null,
        // 王的跟班到期时间（毫秒）；null 表示不是跟班
        follower_until: row.follower_until ?? null,
        // 图片走鉴权接口，不暴露真实磁盘路径
        image_url: `/api/artworks/${row.id}/zoo-image`,
      }));

    return reply.send({ ok: true, items });
  });

  // ---------- 动物园透明图（公开，无需登录） ----------
  // 与作品原图不同，这是专门为动物园生成的透明底小图，可以公开展示。
  app.get('/api/artworks/:id/zoo-image', async (request, reply) => {
    const id = parseId((request.params as Record<string, unknown>).id);

    const row = getDb()
      .prepare(
        `SELECT a.zoo_image_path, a.status, a.in_zoo, a.zoo_blocked
           FROM artworks a
          WHERE a.id = ?`,
      )
      .get(id) as
      | { zoo_image_path: string | null; status: string; in_zoo: number; zoo_blocked: number }
      | undefined;

    if (!row || !row.zoo_image_path) throw Errors.notFound('图片不存在');
    if (row.status !== 'published' || row.in_zoo !== 1 || row.zoo_blocked === 1) {
      throw Errors.notFound('图片不存在');
    }
    if (!fs.existsSync(row.zoo_image_path)) throw Errors.notFound('图片不存在');

    // 可被 CDN/浏览器缓存，因为内容基本不变
    return sendCachedFile(request, reply, row.zoo_image_path, {
      contentType: 'image/webp',
      cacheControl: 'public, max-age=3600, immutable',
    });
  });

  // ---------- 用户开关：是否加入动物园 ----------
  app.put('/api/artworks/:id/zoo', async (request, reply) => {
    assertCsrf(request);
    const user = requireUser(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const enabled = body.enabled === true;

    const row = getDb()
      .prepare('SELECT id, status, zoo_blocked FROM artworks WHERE id = ? AND user_id = ?')
      .get(id, user.id) as
      | { id: number; status: string; zoo_blocked: number }
      | undefined;
    if (!row) throw Errors.notFound('作品不存在');

    if (enabled && row.zoo_blocked === 1) {
      throw Errors.forbidden('该作品已被管理员移出动物园，无法自行加入');
    }
    if (enabled && row.status !== 'published') {
      throw Errors.badRequest('只有已发布的作品可以加入动物园');
    }

    getDb()
      .prepare('UPDATE artworks SET in_zoo = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, now(), id);

    writeAudit({
      actorId: user.id,
      action: enabled ? 'zoo.join' : 'zoo.leave',
      targetType: 'artwork',
      targetId: id,
      ip: request.ip,
    });

    return reply.send({ ok: true, id, in_zoo: enabled });
  });

  // ---------- 管理员踢出动物园 ----------
  app.post('/api/admin/artworks/:id/zoo-kick', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);

    const row = getDb().prepare('SELECT id, title FROM artworks WHERE id = ?').get(id) as
      | { id: number; title: string }
      | undefined;
    if (!row) throw Errors.notFound('作品不存在');

    getDb()
      .prepare('UPDATE artworks SET in_zoo = 0, zoo_blocked = 1, updated_at = ? WHERE id = ?')
      .run(now(), id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.zoo.kick',
      targetType: 'artwork',
      targetId: id,
      detail: { title: row.title },
      ip: request.ip,
    });

    return reply.send({ ok: true, id });
  });

  // ---------- 管理员恢复进动物园 ----------
  app.post('/api/admin/artworks/:id/zoo-restore', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);

    const row = getDb().prepare('SELECT id FROM artworks WHERE id = ?').get(id) as
      | { id: number }
      | undefined;
    if (!row) throw Errors.notFound('作品不存在');

    getDb()
      .prepare('UPDATE artworks SET in_zoo = 1, zoo_blocked = 0, updated_at = ? WHERE id = ?')
      .run(now(), id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.zoo.restore',
      targetType: 'artwork',
      targetId: id,
      ip: request.ip,
    });

    return reply.send({ ok: true, id });
  });
}
