// 作品互动：点赞 / 点踩 / 收藏
//
// 赞与踩都是「按天计次」：
//   - 每位用户每天各 5 次（北京时间 0 点重置）
//   - 同一天对同一作品只能赞/踩一次；第二天可以再来
//   - 同一天对同一作品赞和踩互斥
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { assertCsrf } from '../lib/csrf.js';
import { requireActive } from '../lib/session.js';
import { now } from '../lib/time.js';
import {
  DAILY_VOTE_LIMIT,
  countVotesToday,
  hasVotedToday,
  remainingVotesToday,
  todayKey,
  type VoteTable,
} from '../lib/votes.js';

function parseId(raw: unknown): number {
  const id = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(id) || id <= 0) throw Errors.badRequest('ID 不合法');
  return id;
}

function ipOf(request: FastifyRequest): string {
  return request.ip;
}

/** 确认作品存在且已发布（草稿/下架不可互动） */
function requirePublishedArtwork(id: number): { id: number; user_id: number } {
  const row = getDb()
    .prepare("SELECT id, user_id FROM artworks WHERE id = ? AND status = 'published'")
    .get(id) as { id: number; user_id: number } | undefined;
  if (!row) throw Errors.notFound('作品不存在');
  return row;
}

function countOf(table: VoteTable | 'artwork_favorites', artworkId: number): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE artwork_id = ?`)
    .get(artworkId) as { c: number };
  return row.c;
}

/** 当前用户对这件作品的赞/踩状态 + 今日剩余次数 */
function voteState(artworkId: number, userId: number) {
  const day = todayKey();
  return {
    liked: hasVotedToday('artwork_likes', artworkId, userId, day),
    disliked: hasVotedToday('artwork_dislikes', artworkId, userId, day),
    like_count: countOf('artwork_likes', artworkId),
    dislike_count: countOf('artwork_dislikes', artworkId),
    like_remaining: remainingVotesToday('artwork_likes', userId, day),
    dislike_remaining: remainingVotesToday('artwork_dislikes', userId, day),
    daily_limit: DAILY_VOTE_LIMIT,
  };
}

/**
 * 切换一次「赞」或「踩」。
 * 再次点击同一天已投过的作品 = 取消，退还给自己的当日次数。
 */
function toggleVote(
  table: VoteTable,
  opposite: VoteTable,
  artworkId: number,
  userId: number,
  limitMessage: string,
): void {
  const db = getDb();
  const day = todayKey();

  if (hasVotedToday(table, artworkId, userId, day)) {
    db.prepare(
      `DELETE FROM ${table} WHERE artwork_id = ? AND user_id = ? AND day_key = ?`,
    ).run(artworkId, userId, day);
    return;
  }

  if (countVotesToday(table, userId, day) >= DAILY_VOTE_LIMIT) {
    throw Errors.tooMany(limitMessage);
  }

  // 同一天对同一作品赞/踩互斥：投这一边时先撤掉另一边
  db.prepare(
    `DELETE FROM ${opposite} WHERE artwork_id = ? AND user_id = ? AND day_key = ?`,
  ).run(artworkId, userId, day);

  db.prepare(
    `INSERT OR IGNORE INTO ${table} (artwork_id, user_id, day_key, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(artworkId, userId, day, now());
}

export async function registerInteractionRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 点赞（每日 5 次，可取消） ----------
  app.post('/api/artworks/:id/like', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const artwork = requirePublishedArtwork(id);

    toggleVote(
      'artwork_likes',
      'artwork_dislikes',
      id,
      user.id,
      `今天的 ${DAILY_VOTE_LIMIT} 次点赞已经用完，明天再来吧`,
    );

    return reply.send({
      ok: true,
      ...voteState(id, user.id),
      // 作者不能给自己的作品刷赞也不影响计数；这里不额外处理
      owner_id: artwork.user_id,
      ip: ipOf(request),
    });
  });

  // ---------- 点踩（每日 5 次，可取消） ----------
  app.post('/api/artworks/:id/dislike', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    requirePublishedArtwork(id);

    toggleVote(
      'artwork_dislikes',
      'artwork_likes',
      id,
      user.id,
      `今天的 ${DAILY_VOTE_LIMIT} 次点踩已经用完，明天再来吧`,
    );

    return reply.send({
      ok: true,
      ...voteState(id, user.id),
    });
  });

  // ---------- 收藏（切换，不受每日次数限制） ----------
  app.post('/api/artworks/:id/favorite', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    requirePublishedArtwork(id);

    const db = getDb();
    const favorited = Boolean(
      db
        .prepare('SELECT 1 AS x FROM artwork_favorites WHERE artwork_id = ? AND user_id = ?')
        .get(id, user.id),
    );

    if (favorited) {
      db.prepare('DELETE FROM artwork_favorites WHERE artwork_id = ? AND user_id = ?').run(id, user.id);
    } else {
      db.prepare(
        'INSERT OR IGNORE INTO artwork_favorites (artwork_id, user_id, created_at) VALUES (?, ?, ?)',
      ).run(id, user.id, now());
    }

    return reply.send({
      ok: true,
      favorited: !favorited,
      favorite_count: countOf('artwork_favorites', id),
    });
  });

  // ---------- 我的收藏 ----------
  app.get('/api/artworks/favorites', async (request, reply) => {
    const user = requireActive(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
    const rawSize = Number.parseInt(String(query.size ?? '24'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, 60) : 24;
    const offset = (page - 1) * size;

    const db = getDb();
    const total = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM artwork_favorites f
             JOIN artworks a ON a.id = f.artwork_id
            WHERE f.user_id = ? AND a.status = 'published'`,
        )
        .get(user.id) as { c: number }
    ).c;

    const day = todayKey();
    const rows = db
      .prepare(
        `SELECT a.id, a.title, a.created_at, u.nickname AS author,
                (SELECT COUNT(*) FROM artwork_likes l WHERE l.artwork_id = a.id) AS like_count,
                (SELECT COUNT(*) FROM artwork_favorites f2 WHERE f2.artwork_id = a.id) AS favorite_count
           FROM artwork_favorites f
           JOIN artworks a ON a.id = f.artwork_id
           JOIN users u ON u.id = a.user_id
          WHERE f.user_id = ? AND a.status = 'published'
          ORDER BY f.created_at DESC, a.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(user.id, size, offset) as Array<{
      id: number;
      title: string;
      created_at: number;
      author: string;
      like_count: number;
      favorite_count: number;
    }>;

    return reply.send({
      ok: true,
      page,
      size,
      total,
      items: rows.map((row) => ({
        ...row,
        liked: hasVotedToday('artwork_likes', row.id, user.id, day),
        favorited: true,
      })),
    });
  });
}
