// 用户主页：/u/:nickname 的公开信息与作品列表
// 需要登录；只展示已发布作品（草稿/下架对任何人都不显示）。
import type { FastifyInstance } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { requireActive } from '../lib/session.js';
import { todayKey } from '../lib/votes.js';

export async function registerProfileRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 主页基本信息 + 作品 ----------
  app.get('/api/users/:nickname/profile', async (request, reply) => {
    const viewer = requireActive(request);
    const raw = String((request.params as Record<string, unknown>).nickname ?? '').trim();
    if (!raw || raw.length > 20) throw Errors.notFound('用户不存在');

    const user = getDb()
      .prepare(
        `SELECT id, nickname FROM users
          WHERE nickname = ? COLLATE NOCASE AND status = 'active'`,
      )
      .get(raw) as { id: number; nickname: string } | undefined;
    if (!user) throw Errors.notFound('用户不存在');

    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
    const rawSize = Number.parseInt(String(query.size ?? '24'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, 60) : 24;
    const offset = (page - 1) * size;

    const db = getDb();
    // 只统计已发布
    const total = (
      db
        .prepare("SELECT COUNT(*) AS c FROM artworks WHERE user_id = ? AND status = 'published'")
        .get(user.id) as { c: number }
    ).c;

    // 收到的总赞数与收藏数（仅统计已发布作品）
    const stats = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM artwork_likes l
              JOIN artworks a ON a.id = l.artwork_id
             WHERE a.user_id = ? AND a.status = 'published') AS likes,
           (SELECT COUNT(*) FROM artwork_favorites f
              JOIN artworks a ON a.id = f.artwork_id
             WHERE a.user_id = ? AND a.status = 'published') AS favorites`,
      )
      .get(user.id, user.id) as { likes: number; favorites: number };

    const rows = db
      .prepare(
        `SELECT a.id, a.title, a.created_at,
                (SELECT COUNT(*) FROM artwork_likes l WHERE l.artwork_id = a.id) AS like_count,
                (SELECT COUNT(*) FROM artwork_favorites f WHERE f.artwork_id = a.id) AS favorite_count,
                (SELECT COUNT(*) FROM artwork_likes l2 WHERE l2.artwork_id = a.id AND l2.user_id = ? AND l2.day_key = ?) AS liked,
                (SELECT COUNT(*) FROM artwork_favorites f2 WHERE f2.artwork_id = a.id AND f2.user_id = ?) AS favorited
           FROM artworks a
          WHERE a.user_id = ? AND a.status = 'published'
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(viewer.id, todayKey(), viewer.id, user.id, size, offset) as Array<Record<string, unknown>>;

    return reply.send({
      ok: true,
      profile: {
        nickname: user.nickname,
        is_self: user.id === viewer.id,
        artwork_count: total,
        like_count: stats.likes,
        favorite_count: stats.favorites,
      },
      page,
      size,
      total,
      items: rows.map((row) => ({
        ...row,
        author: user.nickname,
        liked: row.liked === 1,
        favorited: row.favorited === 1,
      })),
    });
  });
}
