// 展厅多人同场：公共展厅 / 私密展厅的房间内位置广播
// 服务端只做轻量存在同步，游戏逻辑另见 hallGames.ts
import crypto from 'node:crypto';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { currentUser, type SessionUser } from './session.js';
import { isRequestOriginAllowed } from './csrf.js';
import { getDb } from '../db.js';
import { resolveHallInvite } from './hallInvites.js';
import { now } from './time.js';

const WS_OPEN = 1;
const MAX_PLAYERS_PER_HALL = 24;
/** 同一连接两次位置上报的最小间隔（≈25Hz 上限） */
const STATE_MIN_INTERVAL = 35;
const STATE_BROADCAST_INTERVAL = 100;
const IDLE_TIMEOUT = 120_000;
const MAX_MESSAGE_BYTES = 2048;
const MAX_COORD = 80;

export interface PresencePlayer {
  id: string;
  nickname: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  moving: boolean;
  airborne: boolean;
}

interface Client {
  id: string;
  socket: WebSocket;
  user: SessionUser;
  hallId: string;
  ownerId: number | null;
  player: PresencePlayer;
  lastStateAt: number;
  lastMessageAt: number;
}

interface HelloMessage {
  hall?: unknown;
  invite?: unknown;
  /** 公开的私人展厅：直接按房主用户 ID 进入 */
  owner?: unknown;
}

function finite(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function readMessage(raw: unknown): Record<string, unknown> | null {
  const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : '';
  if (!text || text.length > MAX_MESSAGE_BYTES) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export class HallPresence {
  private readonly clients = new Map<string, Client>();
  private readonly halls = new Map<string, Set<string>>();
  private readonly dirtyHalls = new Set<string>();
  private readonly broadcastTimer: NodeJS.Timeout;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(private readonly log: FastifyBaseLogger) {
    this.broadcastTimer = setInterval(() => this.broadcastStates(), STATE_BROADCAST_INTERVAL);
    this.broadcastTimer.unref();
    this.sweepTimer = setInterval(() => this.sweepIdle(), 15_000);
    this.sweepTimer.unref();
  }

  /** 处理一条 WebSocket 连接（已经过 Fastify 路由） */
  handle(socket: WebSocket, request: FastifyRequest): void {
    if (!isRequestOriginAllowed(request)) {
      socket.close(1008, 'origin');
      return;
    }

    const user = currentUser(request);
    if (!user) {
      this.fail(socket, 'AUTH_REQUIRED', '请先登录');
      return;
    }

    let client: Client | null = null;
    let joined = false;
    const helloTimeout = setTimeout(() => {
      if (!joined) {
        this.fail(socket, 'HELLO_TIMEOUT', '未收到展厅握手消息');
      }
    }, 10_000);
    helloTimeout.unref();

    socket.on('message', (raw: unknown) => {
      const message = readMessage(raw);
      if (!message) return;
      if (client) {
        client.lastMessageAt = now();
        if (message.type === 'state') this.updateState(client, message);
        else if (message.type === 'ping') this.send(socket, { type: 'pong', now: now() });
        return;
      }
      if (message.type === 'ping') {
        this.send(socket, { type: 'pong', now: now() });
        return;
      }
      if (!joined && message.type === 'hello') {
        const created = this.join(socket, request, user, message);
        if (created) {
          client = created;
          joined = true;
          clearTimeout(helloTimeout);
        }
      }
    });

    const cleanup = (): void => {
      clearTimeout(helloTimeout);
      if (client) this.leave(client);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  close(): void {
    clearInterval(this.broadcastTimer);
    clearInterval(this.sweepTimer);
    for (const client of this.clients.values()) {
      try {
        client.socket.close(1001, 'server shutdown');
      } catch {
        // 关闭阶段的异常忽略
      }
    }
    this.clients.clear();
    this.halls.clear();
    this.dirtyHalls.clear();
  }

  private join(
    socket: WebSocket,
    request: FastifyRequest,
    user: SessionUser,
    hello: HelloMessage,
  ): Client | null {
    // 目前展厅社交只对审核通过的用户开放
    if (user.status !== 'active') {
      this.fail(socket, 'ACCOUNT_NOT_ACTIVE', '账号审核通过后才能与他人同场');
      return null;
    }

    const kind = hello.hall;
    let hallId: string;
    let ownerId: number | null = null;

    if (kind === 'public') {
      hallId = 'public';
    } else if (kind === 'mine') {
      hallId = `private:${user.id}`;
      ownerId = user.id;
    } else if (kind === 'visit') {
      const invite = typeof hello.invite === 'string' ? hello.invite : '';
      if (invite) {
        const resolved = resolveHallInvite(invite);
        if (!resolved) {
          this.fail(socket, 'INVITE_INVALID', '邀请链接无效或已过期');
          return null;
        }
        hallId = `private:${resolved.ownerId}`;
        ownerId = resolved.ownerId;
      } else {
        // 公开的私人展厅：只校验房主把展厅设为公开
        const target = Number.parseInt(String(hello.owner ?? ''), 10);
        if (!Number.isFinite(target) || target <= 0) {
          this.fail(socket, 'INVITE_INVALID', '邀请链接无效或已过期');
          return null;
        }
        const owner = getDb()
          .prepare('SELECT status, hall_public FROM users WHERE id = ?')
          .get(target) as { status: string; hall_public: number } | undefined;
        if (!owner || owner.status !== 'active' || owner.hall_public !== 1) {
          this.fail(socket, 'HALL_NOT_PUBLIC', '该用户的私人展厅暂未开放');
          return null;
        }
        hallId = `private:${target}`;
        ownerId = target;
      }
    } else {
      this.fail(socket, 'BAD_HALL', '未知的展厅类型');
      return null;
    }

    const hallSet = this.halls.get(hallId) ?? new Set<string>();
    if (hallSet.size >= MAX_PLAYERS_PER_HALL) {
      this.fail(socket, 'HALL_FULL', '展厅里人太多了，稍后再试');
      return null;
    }

    const id = crypto.randomBytes(9).toString('hex');
    const player: PresencePlayer = {
      id,
      nickname: user.nickname,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      moving: false,
      airborne: false,
    };
    const client: Client = {
      id,
      socket,
      user,
      hallId,
      ownerId,
      player,
      lastStateAt: 0,
      lastMessageAt: now(),
    };

    this.clients.set(id, client);
    hallSet.add(id);
    this.halls.set(hallId, hallSet);
    this.dirtyHalls.add(hallId);

    const others = this.playersInHall(hallId, id);
    this.send(socket, {
      type: 'joined',
      selfId: id,
      hallId,
      ownerId,
      players: others,
      capacity: MAX_PLAYERS_PER_HALL,
    });
    this.broadcast(hallId, { type: 'join', player }, id);
    this.log.info({ hallId, nickname: user.nickname, count: hallSet.size }, '展厅访客加入');
    return client;
  }

  private leave(client: Client): void {
    if (!this.clients.delete(client.id)) return;
    const hallSet = this.halls.get(client.hallId);
    if (hallSet) {
      hallSet.delete(client.id);
      if (hallSet.size === 0) {
        this.halls.delete(client.hallId);
        this.dirtyHalls.delete(client.hallId);
      } else {
        this.dirtyHalls.add(client.hallId);
      }
    }
    this.broadcast(client.hallId, { type: 'leave', id: client.id }, client.id);
  }

  private updateState(client: Client, message: Record<string, unknown>): void {
    const at = now();
    if (at - client.lastStateAt < STATE_MIN_INTERVAL) return;
    client.lastStateAt = at;
    const { player } = client;

    const nextX = finite(message.x, -MAX_COORD, MAX_COORD);
    const nextY = finite(message.y, -5, 30);
    const nextZ = finite(message.z, -MAX_COORD, MAX_COORD);
    const yaw = finite(message.yaw, -Math.PI * 4, Math.PI * 4);
    const nextYaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    const nextMoving = message.moving === true;
    const nextAirborne = message.airborne === true;

    const changed =
      Math.abs(nextX - player.x) > 1e-4 ||
      Math.abs(nextY - player.y) > 1e-4 ||
      Math.abs(nextZ - player.z) > 1e-4 ||
      Math.abs(nextYaw - player.yaw) > 1e-4 ||
      nextMoving !== player.moving ||
      nextAirborne !== player.airborne;

    if (!changed) return;

    player.x = nextX;
    player.y = nextY;
    player.z = nextZ;
    player.yaw = nextYaw;
    player.moving = nextMoving;
    player.airborne = nextAirborne;
    this.dirtyHalls.add(client.hallId);
  }

  private playersInHall(hallId: string, excludeId?: string): PresencePlayer[] {
    const ids = this.halls.get(hallId);
    if (!ids) return [];
    const list: PresencePlayer[] = [];
    for (const id of ids) {
      if (id === excludeId) continue;
      const client = this.clients.get(id);
      if (client) list.push({ ...client.player });
    }
    return list;
  }

  private broadcastStates(): void {
    if (this.dirtyHalls.size === 0) return;
    for (const hallId of this.dirtyHalls) {
      const ids = this.halls.get(hallId);
      if (!ids || ids.size <= 1) continue;
      // 每个展厅每 tick 只序列化一次全员快照并复用发送（前端已按 selfId 过滤自身）
      const payload = JSON.stringify({
        type: 'states',
        players: this.playersInHall(hallId),
      });
      for (const id of ids) {
        const client = this.clients.get(id);
        if (client) this.sendRaw(client.socket, payload);
      }
    }
    this.dirtyHalls.clear();
  }

  private sweepIdle(): void {
    const at = now();
    for (const client of [...this.clients.values()]) {
      if (at - client.lastMessageAt > IDLE_TIMEOUT) {
        try {
          client.socket.terminate();
        } catch {
          // ignore
        }
        this.leave(client);
      }
    }
  }

  private broadcast(hallId: string, message: Record<string, unknown>, excludeId?: string): void {
    const payload = JSON.stringify(message);
    const ids = this.halls.get(hallId);
    if (!ids) return;
    for (const id of ids) {
      if (id === excludeId) continue;
      const client = this.clients.get(id);
      if (client) this.sendRaw(client.socket, payload);
    }
  }

  private send(socket: WebSocket, message: Record<string, unknown>): void {
    this.sendRaw(socket, JSON.stringify(message));
  }

  private sendRaw(socket: WebSocket, payload: string): void {
    if (socket.readyState !== WS_OPEN) return;
    try {
      socket.send(payload);
    } catch (error) {
      this.log.warn({ err: error }, '展厅消息发送失败');
    }
  }

  private fail(socket: WebSocket, code: string, message: string): void {
    this.send(socket, { type: 'error', code, message });
    try {
      socket.close(1008, code);
    } catch {
      // ignore
    }
  }
}
