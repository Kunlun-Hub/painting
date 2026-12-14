// 2D 像素艺术街区实时同场服务：WebSocket 位置同步、头顶气泡聊天/表情、全街区事件广播
import crypto from 'node:crypto';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { getDb } from '../db.js';
import { isRequestOriginAllowed } from './csrf.js';
import { currentUser } from './session.js';
import { now } from './time.js';
import {
  getVehicleSpeedMultiplier,
  TOWN_AVATAR_COLORS,
  TOWN_EMOTE_KEYS,
  TOWN_WORLD,
} from './townCatalog.js';
import type { TownWeatherState } from './townWeather.js';

const WS_OPEN = 1;
const MAX_CLIENTS = 120;
const MAX_GUESTS_PER_IP = 4;
const STATE_MIN_INTERVAL = 35;
const STATE_BROADCAST_INTERVAL = 100;
const IDLE_TIMEOUT = 120_000;
const MAX_MESSAGE_BYTES = 2048;
const CHAT_COOLDOWN_MS = 2000;
const EMOTE_COOLDOWN_MS = 1500;
const TELEPORT_COOLDOWN_MS = 1200;
const MAX_CHAT_LENGTH = 60;
const MAX_MOVE_SPEED = 900; // px/s（前端常规移速约 240px/s，骑乘载具时按载具倍率动态放宽）
const MSG_RATE_WINDOW_MS = 1000;
const MAX_MSGS_PER_WINDOW = 40;

export type TownDir = 'up' | 'down' | 'left' | 'right';

export interface TownPlayerState {
  id: string;
  userId: number | null;
  nickname: string;
  x: number;
  y: number;
  dir: TownDir;
  moving: boolean;
  avatarColor: string;
  hat: string | null;
  title: string | null;
  aura: string | null;
  outfit: string | null;
  fishingApparel: string | null;
  vehicle: string | null;
  isGuest: boolean;
}

export interface TownCosmeticSnapshot {
  avatarColor: string;
  hat: string | null;
  title: string | null;
  aura: string | null;
  outfit: string | null;
  fishingApparel?: string | null;
  vehicle?: string | null;
}

interface TownClient {
  id: string;
  socket: WebSocket;
  userId: number | null;
  ip: string;
  isGuest: boolean;
  player: TownPlayerState;
  lastStateAt: number;
  lastTeleportAt: number;
  lastChatAt: number;
  lastEmoteAt: number;
  lastMessageAt: number;
  msgWindowStart: number;
  msgWindowCount: number;
}

function finiteClamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function parseDir(value: unknown, fallback: TownDir): TownDir {
  if (value === 'up' || value === 'down' || value === 'left' || value === 'right') return value;
  return fallback;
}

/** 兼容 string / Buffer / Buffer[] / ArrayBuffer / ArrayBufferView 分片帧 */
export function decodeWsMessage(raw: unknown): Record<string, unknown> | null {
  let text = '';
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > MAX_MESSAGE_BYTES) return null;
    text = raw;
  } else if (Buffer.isBuffer(raw)) {
    if (raw.length > MAX_MESSAGE_BYTES) return null;
    text = raw.toString('utf8');
  } else if (Array.isArray(raw)) {
    let total = 0;
    const chunks: Buffer[] = [];
    for (const part of raw) {
      if (!Buffer.isBuffer(part)) return null;
      total += part.length;
      if (total > MAX_MESSAGE_BYTES) return null;
      chunks.push(part);
    }
    text = Buffer.concat(chunks, total).toString('utf8');
  } else if (raw instanceof ArrayBuffer) {
    if (raw.byteLength > MAX_MESSAGE_BYTES) return null;
    text = Buffer.from(raw).toString('utf8');
  } else if (ArrayBuffer.isView(raw)) {
    if (raw.byteLength > MAX_MESSAGE_BYTES) return null;
    text = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8');
  } else {
    return null;
  }

  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    out += code < 32 || code === 127 ? ' ' : input[i];
  }
  return out;
}

function sanitizeChat(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  return Array.from(cleaned).slice(0, MAX_CHAT_LENGTH).join('');
}

function loadUserCosmetics(userId: number): Required<TownCosmeticSnapshot> {
  const row = getDb()
    .prepare(
      `SELECT avatar_color, equipped_hat, equipped_title, equipped_aura, equipped_outfit,
              equipped_fishing_apparel, equipped_vehicle, riding_vehicle
         FROM town_wallets
        WHERE user_id = ?`,
    )
    .get(userId) as
    | {
        avatar_color: string;
        equipped_hat: string | null;
        equipped_title: string | null;
        equipped_aura: string | null;
        equipped_outfit: string | null;
        equipped_fishing_apparel: string | null;
        equipped_vehicle: string | null;
        riding_vehicle: number;
      }
    | undefined;

  return {
    avatarColor: row?.avatar_color || '#e07a5f',
    hat: row?.equipped_hat ?? null,
    title: row?.equipped_title ?? null,
    aura: row?.equipped_aura ?? null,
    outfit: row?.equipped_outfit ?? null,
    fishingApparel: row?.equipped_fishing_apparel ?? null,
    vehicle: row?.riding_vehicle && row.equipped_vehicle ? row.equipped_vehicle : null,
  };
}

export class TownPresence {
  private readonly clients = new Map<string, TownClient>();
  private readonly userClients = new Map<number, TownClient>();
  private readonly guestIpCounts = new Map<string, number>();
  private dirty = false;
  private readonly broadcastTimer: NodeJS.Timeout;
  private readonly sweepTimer: NodeJS.Timeout;
  private readonly getWeather?: () => TownWeatherState;

  constructor(
    private readonly log: FastifyBaseLogger,
    options: { getWeather?: () => TownWeatherState } = {},
  ) {
    this.getWeather = options.getWeather;
    this.broadcastTimer = setInterval(() => this.broadcastStates(), STATE_BROADCAST_INTERVAL);
    this.broadcastTimer.unref();
    this.sweepTimer = setInterval(() => this.sweepIdle(), 15_000);
    this.sweepTimer.unref();
  }

  /** 当前街区在线总人数（居民 + 观光游客） */
  getOnlineCount(): number {
    return this.clients.size;
  }

  /** 处理一条 WebSocket 连接 */
  handle(socket: WebSocket, request: FastifyRequest): void {
    if (!isRequestOriginAllowed(request)) {
      socket.close(1008, 'origin');
      return;
    }

    if (this.clients.size >= MAX_CLIENTS) {
      this.fail(socket, 'TOWN_FULL', '街区太热闹了，稍后再试');
      return;
    }

    const ip = request.ip || 'unknown';
    const sessionUser = currentUser(request);
    const activeUser = sessionUser && sessionUser.status === 'active' ? sessionUser : null;

    let client: TownClient;

    if (activeUser) {
      // 同账号新连接替换旧连接，先移除旧引用避免误踢
      const existing = this.userClients.get(activeUser.id);
      if (existing) {
        this.removeClient(existing, true);
        try {
          existing.socket.close(1000, 'replaced');
        } catch {
          // ignore
        }
      }

      const id = `u_${activeUser.id}_${crypto.randomBytes(4).toString('hex')}`;
      const cosmetics = loadUserCosmetics(activeUser.id);
      // 略微错开出生点，避免多人叠在一起
      const jitterX = (crypto.randomBytes(1)[0] - 128) * 0.4;
      const jitterY = (crypto.randomBytes(1)[0] - 128) * 0.25;

      client = {
        id,
        socket,
        userId: activeUser.id,
        ip,
        isGuest: false,
        player: {
          id,
          userId: activeUser.id,
          nickname: activeUser.nickname,
          x: Math.round(TOWN_WORLD.spawnX + jitterX),
          y: Math.round(TOWN_WORLD.spawnY + jitterY),
          dir: 'down',
          moving: false,
          avatarColor: cosmetics.avatarColor,
          hat: cosmetics.hat,
          title: cosmetics.title,
          aura: cosmetics.aura,
          outfit: cosmetics.outfit,
          fishingApparel: cosmetics.fishingApparel,
          vehicle: cosmetics.vehicle,
          isGuest: false,
        },
        lastStateAt: 0,
        lastTeleportAt: 0,
        lastChatAt: 0,
        lastEmoteAt: 0,
        lastMessageAt: now(),
        msgWindowStart: now(),
        msgWindowCount: 0,
      };

      this.clients.set(id, client);
      this.userClients.set(activeUser.id, client);
      this.dirty = true;
    } else {
      // 游客全员互相可见观光会话：单 IP 最多 4 条连接，禁止发言/表情
      const count = this.guestIpCounts.get(ip) ?? 0;
      if (count >= MAX_GUESTS_PER_IP) {
        this.fail(socket, 'GUEST_LIMIT', '当前网络观光连接过多，请稍后再试');
        return;
      }
      this.guestIpCounts.set(ip, count + 1);

      const id = `guest_${crypto.randomBytes(6).toString('hex')}`;
      const guestTag = 1000 + crypto.randomInt(9000);
      const guestColor = TOWN_AVATAR_COLORS[crypto.randomInt(TOWN_AVATAR_COLORS.length)];
      const jitterX = (crypto.randomBytes(1)[0] - 128) * 0.45;
      const jitterY = (crypto.randomBytes(1)[0] - 128) * 0.28;
      client = {
        id,
        socket,
        userId: null,
        ip,
        isGuest: true,
        player: {
          id,
          userId: null,
          nickname: `游客 #${guestTag}`,
          x: Math.round(TOWN_WORLD.spawnX + jitterX),
          y: Math.round(TOWN_WORLD.spawnY + jitterY),
          dir: 'down',
          moving: false,
          avatarColor: guestColor,
          hat: null,
          title: null,
          aura: null,
          outfit: null,
          fishingApparel: null,
          vehicle: null,
          isGuest: true,
        },
        lastStateAt: 0,
        lastTeleportAt: 0,
        lastChatAt: 0,
        lastEmoteAt: 0,
        lastMessageAt: now(),
        msgWindowStart: now(),
        msgWindowCount: 0,
      };
      this.clients.set(id, client);
      this.dirty = true;
    }

    // 立即下发 joined 快照（包含全部在线居民与游客）
    this.send(socket, {
      type: 'joined',
      selfId: client.id,
      isGuest: client.isGuest,
      self: { ...client.player },
      players: this.allPlayers(client.id),
      onlineCount: this.clients.size,
      ...(this.getWeather ? { weather: this.getWeather() } : {}),
    });

    this.broadcastAll(
      { type: 'join', player: { ...client.player }, onlineCount: this.clients.size },
      client.id,
    );

    socket.on('message', (raw: unknown) => {
      if (this.clients.get(client.id) !== client) return;
      const at = now();
      if (at - client.msgWindowStart >= MSG_RATE_WINDOW_MS) {
        client.msgWindowStart = at;
        client.msgWindowCount = 0;
      }
      client.msgWindowCount += 1;
      if (client.msgWindowCount > MAX_MSGS_PER_WINDOW) return;

      const message = decodeWsMessage(raw);
      if (!message) return;
      client.lastMessageAt = at;

      switch (message.type) {
        case 'ping':
          this.send(socket, { type: 'pong', now: now() });
          break;
        case 'state':
          this.handleState(client, message);
          break;
        case 'chat':
          this.handleChat(client, message);
          break;
        case 'emote':
          this.handleEmote(client, message);
          break;
        default:
          break;
      }
    });

    const cleanup = (): void => {
      // 严格身份守卫：确保被替换的旧连接不会误删新连接
      if (this.clients.get(client.id) !== client) return;
      this.removeClient(client, false);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  /** 换装、穿戴钓获服饰、上下载具或换色后实时同步到全街区 */
  syncUserCosmetics(userId: number, cosmetics: TownCosmeticSnapshot): void {
    const client = this.userClients.get(userId);
    if (!client) return;
    client.player.avatarColor = cosmetics.avatarColor;
    client.player.hat = cosmetics.hat;
    client.player.title = cosmetics.title;
    client.player.aura = cosmetics.aura;
    client.player.outfit = cosmetics.outfit;
    if ('fishingApparel' in cosmetics) {
      client.player.fishingApparel = cosmetics.fishingApparel ?? null;
    }
    if ('vehicle' in cosmetics) {
      client.player.vehicle = cosmetics.vehicle ?? null;
    }
    this.dirty = true;
    this.broadcastAll({ type: 'avatar_updated', player: { ...client.player } });
  }

  /** 广播新点播曲目 */
  broadcastJukebox(track: Record<string, unknown>): void {
    this.broadcastAll({ type: 'jukebox', track });
  }

  /** 广播广告位内容变更，通知客户端刷新广告牌 */
  broadcastBillboardUpdated(slotId: string): void {
    this.broadcastAll({ type: 'billboard_updated', slotId, at: now() });
  }

  /** 广播新便利贴 */
  broadcastNoticeAdded(notice: Record<string, unknown>): void {
    this.broadcastAll({ type: 'notice_added', notice });
  }

  /** 广播全街区动态天气变更 */
  broadcastWeather(weather: TownWeatherState): void {
    this.broadcastAll({ type: 'weather_updated', weather });
  }

  /** 广播跳蚤市场挂单变动 */
  broadcastMarketUpdated(payload: Record<string, unknown> = {}): void {
    this.broadcastAll({ type: 'market_updated', at: now(), ...payload });
  }

  /** 向指定在线用户单播钱包余额变动 */
  notifyWalletUpdated(
    userId: number,
    coins: number,
    delta: number,
    note: string,
    source?: 'admin' | 'market_sell',
  ): void {
    const client = this.userClients.get(userId);
    if (!client) return;
    this.send(client.socket, {
      type: 'wallet_updated',
      coins,
      delta,
      note,
      ...(source ? { source } : {}),
    });
  }

  /** 清理定时器和连接 */
  close(): void {
    clearInterval(this.broadcastTimer);
    clearInterval(this.sweepTimer);
    for (const client of this.clients.values()) {
      try {
        client.socket.close(1001, 'server shutdown');
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    this.userClients.clear();
    this.guestIpCounts.clear();
    this.dirty = false;
  }

  private removeClient(client: TownClient, silentReplace: boolean): void {
    if (this.clients.get(client.id) !== client) return;
    this.clients.delete(client.id);

    if (client.userId !== null && this.userClients.get(client.userId) === client) {
      this.userClients.delete(client.userId);
    }

    if (client.isGuest) {
      const prev = this.guestIpCounts.get(client.ip) ?? 0;
      if (prev <= 1) this.guestIpCounts.delete(client.ip);
      else this.guestIpCounts.set(client.ip, prev - 1);
    }

    if (!silentReplace) {
      this.dirty = true;
      this.broadcastAll(
        { type: 'leave', id: client.id, onlineCount: this.clients.size },
        client.id,
      );
    }
  }

  private handleState(client: TownClient, message: Record<string, unknown>): void {
    const at = now();
    if (at - client.lastStateAt < STATE_MIN_INTERVAL) return;

    const prevAt = client.lastStateAt;
    client.lastStateAt = at;

    const targetX = finiteClamp(message.x, 24, TOWN_WORLD.width - 24, client.player.x);
    const targetY = finiteClamp(message.y, 24, TOWN_WORLD.height - 24, client.player.y);
    const nextDir = parseDir(message.dir, client.player.dir);
    const nextMoving = message.moving === true;
    const isTeleport = message.teleport === true;

    let nextX = targetX;
    let nextY = targetY;

    if (prevAt > 0) {
      const dx = targetX - client.player.x;
      const dy = targetY - client.player.y;
      const dist = Math.hypot(dx, dy);
      if (isTeleport && at - client.lastTeleportAt >= TELEPORT_COOLDOWN_MS) {
        client.lastTeleportAt = at;
      } else {
        const speedMult = client.isGuest ? 1 : getVehicleSpeedMultiplier(client.player.vehicle);
        const dtSec = Math.min(2, Math.max(0.05, (at - prevAt) / 1000));
        const maxDist = Math.max(96 * speedMult, dtSec * MAX_MOVE_SPEED * speedMult);
        if (dist > maxDist && dist > 0) {
          const ratio = maxDist / dist;
          nextX = client.player.x + dx * ratio;
          nextY = client.player.y + dy * ratio;
        }
      }
    }

    nextX = Math.round(nextX * 10) / 10;
    nextY = Math.round(nextY * 10) / 10;

    const changed =
      Math.abs(nextX - client.player.x) > 0.1 ||
      Math.abs(nextY - client.player.y) > 0.1 ||
      nextDir !== client.player.dir ||
      nextMoving !== client.player.moving;

    if (!changed) return;

    client.player.x = nextX;
    client.player.y = nextY;
    client.player.dir = nextDir;
    client.player.moving = nextMoving;
    this.dirty = true;
  }

  private handleChat(client: TownClient, message: Record<string, unknown>): void {
    if (client.isGuest) {
      this.send(client.socket, {
        type: 'error',
        code: 'AUTH_REQUIRED',
        message: '登录后即可在街区发言',
      });
      return;
    }

    const at = now();
    if (at - client.lastChatAt < CHAT_COOLDOWN_MS) {
      this.send(client.socket, {
        type: 'error',
        code: 'CHAT_COOLDOWN',
        message: '发言太快啦，请稍等 2 秒',
      });
      return;
    }

    const text = sanitizeChat(message.text);
    if (!text) return;

    client.lastChatAt = at;
    this.broadcastAll({
      type: 'chat',
      id: client.id,
      nickname: client.player.nickname,
      text,
      at,
    });
  }

  private handleEmote(client: TownClient, message: Record<string, unknown>): void {
    if (client.isGuest) {
      this.send(client.socket, {
        type: 'error',
        code: 'AUTH_REQUIRED',
        message: '登录后即可发送表情',
      });
      return;
    }

    const at = now();
    if (at - client.lastEmoteAt < EMOTE_COOLDOWN_MS) {
      this.send(client.socket, {
        type: 'error',
        code: 'EMOTE_COOLDOWN',
        message: '表情发送太频繁，稍等一下',
      });
      return;
    }

    const key = typeof message.key === 'string' ? message.key : '';
    if (!TOWN_EMOTE_KEYS.has(key)) return;

    client.lastEmoteAt = at;
    this.broadcastAll({
      type: 'emote',
      id: client.id,
      key,
      at,
    });
  }

  private allPlayers(excludeId?: string): TownPlayerState[] {
    const list: TownPlayerState[] = [];
    for (const client of this.clients.values()) {
      if (client.id === excludeId) continue;
      list.push({ ...client.player });
    }
    return list;
  }

  private broadcastStates(): void {
    if (!this.dirty) return;
    this.dirty = false;
    if (this.clients.size === 0) return;

    const payload = JSON.stringify({
      type: 'states',
      players: this.allPlayers(),
      onlineCount: this.clients.size,
    });
    for (const client of this.clients.values()) {
      this.sendRaw(client.socket, payload);
    }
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
        this.removeClient(client, false);
      }
    }
  }

  private broadcastAll(message: Record<string, unknown>, excludeId?: string): void {
    const payload = JSON.stringify(message);
    for (const client of this.clients.values()) {
      if (client.id === excludeId) continue;
      this.sendRaw(client.socket, payload);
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
      this.log.warn({ err: error }, '街区消息发送失败');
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
