// 王的跟班
//
// 权限：所有审核通过的登录用户（requireActive）。
// 次数：每人每天 3 次，北京时间 0 点重置。
// 持续：20 小时自动失效；重复设置刷新为「现在 + 20 小时」。
// 限制：当前的王本身不能被设置成跟班。
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { assertCsrf } from '../lib/csrf.js';
import { requireActive } from '../lib/session.js';
import { writeAudit } from '../lib/audit.js';
import { now } from '../lib/time.js';
import { todayKey } from '../lib/votes.js';
import {
  DAILY_FOLLOWER_LIMIT,
  FOLLOWER_DURATION,
  countFollowerActionsToday,
  followerQuota,
  recordFollowerAction,
} from '../lib/followers.js';

const ZOO_MAX = 20;

function parseId(raw: unknown): number {
  const id = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(id) || id <= 0) throw Errors.badRequest('ID 不合法');
  return id;
}

interface ZooArtwork {
  id: number;
  title: string;
  status: string;
  in_zoo: number;
  zoo_blocked: number;
  zoo_image_path: string | null;
}

/** 跟班的目标必须是动物园里正在展出的涂鸦 */
function requireZooArtwork(id: number): ZooArtwork {
  const row = getDb()
    .prepare(
      `SELECT id, title, status, in_zoo, zoo_blocked, zoo_image_path
         FROM artworks
        WHERE id = ?`,
    )
    .get(id) as ZooArtwork | undefined;

  if (!row) throw Errors.notFound('作品不存在');
  if (
    row.status !== 'published' ||
    row.in_zoo !== 1 ||
    row.zoo_blocked === 1 ||
    !row.zoo_image_path
  ) {
    throw Errors.badRequest('这只涂鸦不在动物园里', 'NOT_IN_ZOO');
  }
  return row;
}

interface RoleRow {
  id: number;
  zoo_image_path: string | null;
  like_count: number;
  dislike_count: number;
}

/**
 * 计算当前的王，规则与 /api/zoo + 前端 pickRoles 保持一致：
 *   1. 被踩最多且至少 1 踩的是「乌云倒霉蛋」；
 *   2. 王是赞最多、且不是乌云倒霉蛋的那一只；
 *   3. 并列时取列表里靠前的那只（updated_at DESC, id DESC）。
 */
function currentKingId(): number | null {
  const rows = getDb()
    .prepare(
      `SELECT a.id, a.zoo_image_path,
              (SELECT COUNT(*) FROM artwork_likes l WHERE l.artwork_id = a.id) AS like_count,
              (SELECT COUNT(*) FROM artwork_dislikes d WHERE d.artwork_id = a.id) AS dislike_count
         FROM artworks a JOIN users u ON u.id = a.user_id
        WHERE a.status = 'published'
          AND a.in_zoo = 1
          AND a.zoo_blocked = 0
          AND a.zoo_image_path IS NOT NULL
          AND u.status = 'active'
        ORDER BY a.updated_at DESC, a.id DESC
        LIMIT ?`,
    )
    .all(ZOO_MAX) as RoleRow[];

  // 与 /api/zoo 一致：磁盘上不存在的图片不会出现在动物园里
  const visible = rows.filter(
    (row) => Boolean(row.zoo_image_path) && fs.existsSync(row.zoo_image_path as string),
  );
  if (visible.length === 0) return null;

  let cursed: RoleRow | null = null;
  for (const row of visible) {
    if (row.dislike_count > 0 && (!cursed || row.dislike_count > cursed.dislike_count)) {
      cursed = row;
    }
  }

  let best: RoleRow | null = null;
  for (const row of visible) {
    if (cursed && row.id === cursed.id) continue;
    if (!best || row.like_count > best.like_count) best = row;
  }
  return best?.id ?? null;
}

export async function registerFollowerRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 今日剩余次数 ----------
  app.get('/api/followers/quota', async (request, reply) => {
    const user = requireActive(request);
    return reply.send({ ok: true, ...followerQuota(user.id) });
  });

  // ---------- 设置「王的跟班」 ----------
  app.post('/api/artworks/:id/follow', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const artwork = requireZooArtwork(id);

    if (currentKingId() === id) {
      throw Errors.badRequest('王不需要当跟班，换一只涂鸦吧', 'TARGET_IS_KING');
    }

    const db = getDb();
    const apply = db.transaction((userId: number) => {
      const ts = now();
      const day = todayKey(ts);

      if (countFollowerActionsToday(userId, day) >= DAILY_FOLLOWER_LIMIT) {
        throw Errors.tooMany(
          `今天的 ${DAILY_FOLLOWER_LIMIT} 次「王的跟班」已经用完，明天再来吧`,
        );
      }

      const expiresAt = ts + FOLLOWER_DURATION;
      db.prepare(
        `INSERT INTO artwork_followers (artwork_id, user_id, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(artwork_id) DO UPDATE SET
           user_id    = excluded.user_id,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`,
      ).run(id, userId, expiresAt, ts, ts);

      recordFollowerAction(userId, id, ts);
      return expiresAt;
    });

    const followerUntil = apply(user.id);

    writeAudit({
      actorId: user.id,
      action: 'follower.apply',
      targetType: 'artwork',
      targetId: id,
      detail: { title: artwork.title, follower_until: followerUntil },
      ip: request.ip,
    });

    return reply.send({
      ok: true,
      artwork_id: id,
      follower_until: followerUntil,
      ...followerQuota(user.id),
    });
  });
}
