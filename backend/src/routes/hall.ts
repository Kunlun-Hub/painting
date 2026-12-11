// 展厅多人：邀请链接、同场 WebSocket、小游戏战绩与排行榜
import type { FastifyInstance } from 'fastify';
import { getDb } from '../db.js';
import { Errors } from '../lib/errors.js';
import { assertCsrf } from '../lib/csrf.js';
import { requireActive } from '../lib/session.js';
import { createHallInvite, resolveHallInvite } from '../lib/hallInvites.js';
import { HALL_GAMES, hallLeaderboard, readHallStats, type HallGame } from '../lib/hallStats.js';
import { HallPresence } from '../lib/hallPresence.js';
import { HallGameRooms } from '../lib/hallGames.js';

/** 私密展厅最多陈列的作品数，与前端 PERSONAL_LIMIT 保持一致 */
const PERSONAL_LIMIT = 10;

interface InviteArtworkRow {
  id: number;
  title: string;
  status: string;
}

/** 邀请 token 放在请求体里，避免出现在访问日志/URL 中 */
function readInviteToken(body: unknown): string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Errors.badRequest('缺少邀请码', 'INVITE_INVALID');
  }
  const token = (body as Record<string, unknown>).token;
  if (typeof token !== 'string' || !token || token.length > 128) {
    throw Errors.badRequest('缺少邀请码', 'INVITE_INVALID');
  }
  return token;
}

function parseGame(value: unknown): HallGame {
  if (value === 'graffiti' || value === 'lts') return value;
  throw Errors.badRequest('未知的游戏类型', 'GAME_INVALID');
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function mapGameError(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  if (message === 'ROOM_NOT_FOUND') throw Errors.notFound('房间不存在或已解散');
  if (message === 'ROOM_PLAYING') throw Errors.conflict('这一局已经开始了', 'ROOM_PLAYING');
  if (message === 'ROOM_FULL') throw Errors.conflict('房间里人满了', 'ROOM_FULL');
  if (message === 'ROOM_LIMIT') throw Errors.tooMany('当前房间太多了，稍后再试');
  throw error;
}

export async function registerHallRoutes(app: FastifyInstance): Promise<void> {
  const presence = new HallPresence(app.log);
  const games = new HallGameRooms(app.log);
  app.addHook('onClose', async () => {
    presence.close();
    games.close();
  });

  // ---------- 生成私密展厅邀请链接 ----------
  app.post('/api/hall/invites', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const invite = createHallInvite(user.id);
    return reply.send({
      ok: true,
      token: invite.token,
      expires_at: invite.expiresAt,
      // token 放在 hash 里，浏览器不会把它发给服务端
      path: `/hall/visit#${invite.token}`,
    });
  });

  // ---------- 解析邀请：返回房主与展厅作品 ----------
  app.post('/api/hall/invites/resolve', async (request, reply) => {
    assertCsrf(request);
    requireActive(request);
    const invite = resolveHallInvite(readInviteToken(request.body));
    if (!invite) {
      throw Errors.notFound('邀请链接无效或已过期');
    }

    const rows = getDb()
      .prepare(
        `SELECT id, title, status
           FROM artworks
          WHERE user_id = ?
            AND image_path IS NOT NULL
            AND status <> 'removed'
          ORDER BY updated_at DESC, id DESC
          LIMIT ?`,
      )
      .all(invite.ownerId, PERSONAL_LIMIT) as InviteArtworkRow[];

    return reply.send({
      ok: true,
      owner: { id: invite.ownerId, nickname: invite.ownerNickname },
      expires_at: invite.expiresAt,
      artworks: rows,
    });
  });

  // ---------- 我的战绩 + 两款游戏排行榜 ----------
  app.get('/api/hall/stats', async (request, reply) => {
    const user = requireActive(request);
    const games = readHallStats(user.id);
    const leaderboards = {} as Record<HallGame, ReturnType<typeof hallLeaderboard>>;
    for (const game of HALL_GAMES) leaderboards[game] = hallLeaderboard(game);
    return reply.send({ ok: true, games, leaderboards });
  });

  // ---------- 同场位置同步 ----------
  app.get('/api/hall/ws', { websocket: true }, (socket, request) => {
    presence.handle(socket, request);
  });

  // ---------- 小游戏房间 ----------
  app.post('/api/hall/game/rooms', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const game = parseGame(body.game);
    const maxPlayers = clampInt(body.max_players, 2, 8, 8);
    const duration =
      game === 'lts'
        ? clampInt(body.duration, 120, 600, 300)
        : clampInt(body.duration, 60, 300, 120);
    const layers = clampInt(body.layers, 3, 5, 5);
    try {
      const room = games.createRoom(user, { game, maxPlayers, duration, layers });
      return reply.send({ ok: true, room });
    } catch (error) {
      mapGameError(error);
    }
  });

  app.get('/api/hall/game/rooms', async (request, reply) => {
    requireActive(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const game = parseGame(query.game ?? 'graffiti');
    return reply.send({ ok: true, rooms: games.listRooms(game) });
  });

  app.get('/api/hall/game/rooms/:id', async (request, reply) => {
    requireActive(request);
    const id = (request.params as Record<string, unknown>).id;
    const room = games.getRoom(typeof id === 'string' ? id : '');
    if (!room) throw Errors.notFound('房间不存在或已解散');
    return reply.send({ ok: true, room });
  });

  app.post('/api/hall/game/rooms/:id/join', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = (request.params as Record<string, unknown>).id;
    try {
      const room = games.joinRoom(user, typeof id === 'string' ? id : '');
      return reply.send({ ok: true, room });
    } catch (error) {
      mapGameError(error);
    }
  });

  app.get('/api/hall/game/ws', { websocket: true }, (socket, request) => {
    games.handle(socket, request);
  });
}
