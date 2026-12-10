// 作品评论：列表 / 发表 / 删除
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf } from '../lib/csrf.js';
import { consume } from '../lib/rateLimit.js';
import { requireActive } from '../lib/session.js';
import { now, hours } from '../lib/time.js';

const BODY_MAX = 300;
const BODY_MIN = 1;

function parseId(raw: unknown): number {
  const id = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(id) || id <= 0) throw Errors.badRequest('ID 不合法');
  return id;
}

function ipOf(request: FastifyRequest): string {
  return request.ip;
}

function requirePublishedArtwork(id: number): { id: number; user_id: number } {
  const row = getDb()
    .prepare("SELECT id, user_id FROM artworks WHERE id = ? AND status = 'published'")
    .get(id) as { id: number; user_id: number } | undefined;
  if (!row) throw Errors.notFound('作品不存在');
  return row;
}

export async function registerCommentRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 评论列表 ----------
  app.get('/api/artworks/:id/comments', async (request, reply) => {
    const viewer = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    requirePublishedArtwork(id);

    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
    const rawSize = Number.parseInt(String(query.size ?? '20'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, 50) : 20;
    const offset = (page - 1) * size;

    const db = getDb();
    const total = (
      db
        .prepare('SELECT COUNT(*) AS c FROM comments WHERE artwork_id = ? AND deleted_at IS NULL')
        .get(id) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT c.id, c.body, c.created_at, c.user_id, u.nickname, u.role
           FROM comments c JOIN users u ON u.id = c.user_id
          WHERE c.artwork_id = ? AND c.deleted_at IS NULL
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(id, size, offset) as Array<{
      id: number;
      body: string;
      created_at: number;
      user_id: number;
      nickname: string;
      role: 'user' | 'admin';
    }>;

    return reply.send({
      ok: true,
      page,
      size,
      total,
      items: rows.map((row) => ({
        id: row.id,
        body: row.body,
        created_at: row.created_at,
        author: row.nickname,
        author_role: row.role,
        is_mine: row.user_id === viewer.id,
      })),
    });
  });

  // ---------- 发表评论 ----------
  app.post('/api/artworks/:id/comments', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    requirePublishedArtwork(id);

    const body = (request.body ?? {}) as Record<string, unknown>;
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (text.length < BODY_MIN || text.length > BODY_MAX) {
      throw Errors.badRequest(`评论需 1-${BODY_MAX} 个字符`);
    }

    // 防刷：每人每小时 60 条
    if (!consume(`comment:user:${user.id}`, 60, hours(1))) {
      throw Errors.tooMany('评论过于频繁，请稍后再试');
    }

    const ts = now();
    const result = getDb()
      .prepare('INSERT INTO comments (artwork_id, user_id, body, created_at) VALUES (?, ?, ?, ?)')
      .run(id, user.id, text, ts);

    writeAudit({
      actorId: user.id,
      action: 'comment.create',
      targetType: 'artwork',
      targetId: id,
      detail: { comment_id: Number(result.lastInsertRowid) },
      ip: ipOf(request),
    });

    return reply.status(201).send({
      ok: true,
      comment: {
        id: Number(result.lastInsertRowid),
        body: text,
        created_at: ts,
        author: user.nickname,
        author_role: user.role,
        is_mine: true,
      },
    });
  });

  // ---------- 删除评论（作者本人或管理员） ----------
  app.delete('/api/comments/:id', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const commentId = parseId((request.params as Record<string, unknown>).id);

    const row = getDb()
      .prepare('SELECT id, user_id, artwork_id FROM comments WHERE id = ? AND deleted_at IS NULL')
      .get(commentId) as { id: number; user_id: number; artwork_id: number } | undefined;
    if (!row) throw Errors.notFound('评论不存在');

    const canDelete = row.user_id === user.id || user.role === 'admin';
    if (!canDelete) throw Errors.forbidden('只能删除自己的评论');

    getDb().prepare('UPDATE comments SET deleted_at = ? WHERE id = ?').run(now(), commentId);

    writeAudit({
      actorId: user.id,
      action: 'comment.delete',
      targetType: 'comment',
      targetId: commentId,
      detail: { artwork_id: row.artwork_id },
      ip: ipOf(request),
    });

    return reply.send({ ok: true });
  });
}
