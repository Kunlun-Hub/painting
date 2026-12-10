// 王的祝福 / 驱散
//
// 权限：所有审核通过的登录用户（requireActive）。
// 次数：每人每天各 3 次，北京时间 0 点重置（blessing_actions 按 day_key 计数）。
// 持续：祝福 20 小时；重复祝福刷新为「现在 + 20 小时」。
import type { FastifyInstance } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { assertCsrf } from '../lib/csrf.js';
import { requireActive } from '../lib/session.js';
import { writeAudit } from '../lib/audit.js';
import { now } from '../lib/time.js';
import { todayKey } from '../lib/votes.js';
import {
  BLESSING_DURATION,
  DAILY_BLESS_LIMIT,
  DAILY_DISPEL_LIMIT,
  activeBlessing,
  blessingQuota,
  countActionsToday,
  recordBlessingAction,
} from '../lib/blessings.js';
import { activeFollower } from '../lib/followers.js';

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

/** 祝福 / 驱散的对象必须是动物园里正在展出的涂鸦 */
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

export async function registerBlessingRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 今日剩余次数 ----------
  app.get('/api/blessings/quota', async (request, reply) => {
    const user = requireActive(request);
    return reply.send({ ok: true, ...blessingQuota(user.id) });
  });

  // ---------- 施加「王的祝福」 ----------
  app.post('/api/artworks/:id/bless', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const artwork = requireZooArtwork(id);

    const db = getDb();
    const apply = db.transaction((userId: number) => {
      const ts = now();
      const day = todayKey(ts);

      if (countActionsToday('bless', userId, day) >= DAILY_BLESS_LIMIT) {
        throw Errors.tooMany(
          `今天的 ${DAILY_BLESS_LIMIT} 次「王的祝福」已经用完，明天再来吧`,
        );
      }

      const expiresAt = ts + BLESSING_DURATION;
      db.prepare(
        `INSERT INTO artwork_blessings (artwork_id, user_id, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(artwork_id) DO UPDATE SET
           user_id    = excluded.user_id,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`,
      ).run(id, userId, expiresAt, ts, ts);

      recordBlessingAction('bless', userId, id, ts);
      return expiresAt;
    });

    const blessedUntil = apply(user.id);

    writeAudit({
      actorId: user.id,
      action: 'blessing.bless',
      targetType: 'artwork',
      targetId: id,
      detail: { title: artwork.title, blessed_until: blessedUntil },
      ip: request.ip,
    });

    return reply.send({
      ok: true,
      artwork_id: id,
      blessed_until: blessedUntil,
      ...blessingQuota(user.id),
    });
  });

  // ---------- 驱散：同时清掉「王的祝福」和「王的跟班」 ----------
  // 一次驱散算一次当日次数；只要身上有任意一种效果就能驱散，两种会一起清掉。
  app.post('/api/artworks/:id/dispel', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const artwork = requireZooArtwork(id);

    const db = getDb();
    const dispel = db.transaction((userId: number) => {
      const ts = now();
      const day = todayKey(ts);

      const blessing = activeBlessing(id, ts);
      const follower = activeFollower(id, ts);

      if (!blessing && !follower) {
        // 顺手清掉过期的残留行，避免表里越积越多
        db.prepare(
          'DELETE FROM artwork_blessings WHERE artwork_id = ? AND expires_at <= ?',
        ).run(id, ts);
        db.prepare(
          'DELETE FROM artwork_followers WHERE artwork_id = ? AND expires_at <= ?',
        ).run(id, ts);
        throw Errors.badRequest('这只涂鸦身上没有可驱散的效果', 'NO_EFFECT');
      }

      if (countActionsToday('dispel', userId, day) >= DAILY_DISPEL_LIMIT) {
        throw Errors.tooMany(
          `今天的 ${DAILY_DISPEL_LIMIT} 次「驱散」已经用完，明天再来吧`,
        );
      }

      if (blessing) {
        db.prepare('DELETE FROM artwork_blessings WHERE artwork_id = ?').run(id);
      }
      if (follower) {
        db.prepare('DELETE FROM artwork_followers WHERE artwork_id = ?').run(id);
      }
      recordBlessingAction('dispel', userId, id, ts);

      return { blessing: Boolean(blessing), follower: Boolean(follower) };
    });

    const cleared = dispel(user.id);

    writeAudit({
      actorId: user.id,
      action: 'blessing.dispel',
      targetType: 'artwork',
      targetId: id,
      detail: {
        title: artwork.title,
        cleared_blessing: cleared.blessing,
        cleared_follower: cleared.follower,
      },
      ip: request.ip,
    });

    return reply.send({
      ok: true,
      artwork_id: id,
      blessed_until: null,
      follower_until: null,
      cleared_blessing: cleared.blessing,
      cleared_follower: cleared.follower,
      ...blessingQuota(user.id),
    });
  });
}
