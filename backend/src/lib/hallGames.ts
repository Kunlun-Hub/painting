// 展厅小游戏房间：涂鸦大战 / 站到最后
//
// 房间与对局状态都在内存里，HTTP 负责建房/加入，WebSocket 负责实时指令与快照。
// 服务端权威结算涂鸦覆盖率、蜂窝块消失、道具与胜负，前端只负责表现和本地移动。
import crypto from 'node:crypto';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { currentUser } from './session.js';
import { isRequestOriginAllowed } from './csrf.js';
import { recordGameResults, type HallGame } from './hallStats.js';

const WS_OPEN = 1;
const TICK_MS = 100;
const COUNTDOWN_MS = 3000;
const RESULTS_MS = 30_000;
const EMPTY_ROOM_TTL = 60_000;
const WAITING_CONNECT_TIMEOUT = 30_000;
const EXPECT_TTL = 5 * 60_000;
const DISCONNECT_GRACE = 10_000;
const MAX_ROOMS = 80;
const MAX_MESSAGE_BYTES = 2048;
/** 允许的最大水平移动速度（m/s），为正常冲刺（~11m/s）与网络抖动留出余量 */
const MAX_HORIZONTAL_SPEED = 18;
/** 允许的最大向上垂直速度（m/s），为跳跃与物理微弹留出余量 */
const MAX_UPWARD_SPEED = 12;
const GRAFFITI_MAX_Y = 5.5;
const LTS_JUMP_HEADROOM = 2.5;

// 涂鸦场地：28m × 20m，网格 1m
export const ARENA_WIDTH = 28;
export const ARENA_DEPTH = 20;
const GRID_W = ARENA_WIDTH;
const GRID_H = ARENA_DEPTH;
const PAINT_RADIUS = 1.7;
const PAINT_MAX_Y = 2.4;
const BOX_LIMIT = 3;
const BOX_MIN_GAP = 5000;
const BOX_MAX_GAP = 9000;

// 站到最后：半径 3 的六边形场地，默认 5 层
const HEX_RADIUS = 3;
const HEX_SIZE = 1.15;
const HEX_THICKNESS = 0.3;
const LAYER_GAP = 4.2;
const BASE_Y = 2.2;
const STEP_WARN_MS = 1200;
const AUTO_WARN_MS = 1800;
const AUTO_WARN_INTERVAL = 4200;
const KILL_Y = 0.8;
const TOP_SPAWN_AXIAL: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
  [-1, 1],
  [0, -1],
  [-1, -1],
];

export const PLAYER_COLORS = [
  '#ff5c8a',
  '#54d2ff',
  '#ffd24a',
  '#a77bff',
  '#5ee08a',
  '#ff8f4a',
  '#f2f2f2',
  '#ff4d4d',
] as const;

export type GameItem = 'blind' | 'freeze' | 'shield' | 'invis';
const ITEM_NAMES: Record<GameItem, string> = {
  blind: '致盲',
  freeze: '冰冻',
  shield: '盾牌',
  invis: '隐身',
};

type GamePhase = 'waiting' | 'countdown' | 'playing' | 'results';

interface GamePlayer {
  userId: number;
  nickname: string;
  colorIndex: number;
  socket: WebSocket | null;
  connected: boolean;
  joinedAt: number;
  disconnectedAt: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  moving: boolean;
  airborne: boolean;
  alive: boolean;
  eliminatedAt: number | null;
  inventory: GameItem[];
  shieldUntil: number;
  invisibleUntil: number;
  blindUntil: number;
  freezeUntil: number;
  frozenAt: { x: number; y: number; z: number } | null;
  cells: number;
  lastStateAt: number;
  lastMoveAt: number;
  lastMessageAt: number;
  lastItemAt: number;
}

interface HexTile {
  id: number;
  layer: number;
  q: number;
  r: number;
  x: number;
  y: number;
  z: number;
  solid: boolean;
  vanishAt: number;
}

interface RewardBox {
  id: number;
  x: number;
  z: number;
}

interface GameResultEntry {
  user_id: number;
  nickname: string;
  rank: number;
  score: number;
  color: string;
}

interface GameResultsSnapshot {
  game: HallGame;
  winnerId: number;
  items: GameResultEntry[];
  resetAt: number;
}

interface GameRoom {
  id: string;
  game: HallGame;
  hostId: number;
  createdAt: number;
  emptySince: number;
  phase: GamePhase;
  maxPlayers: number;
  durationMs: number;
  layers: number;
  players: Map<number, GamePlayer>;
  expected: Map<number, number>;
  startAt: number;
  startedAt: number;
  endsAt: number;
  resetAt: number;
  matchId: string;
  resultRecorded: boolean;
  lastResults: GameResultsSnapshot | null;
  // 涂鸦
  grid: Int16Array;
  paintDelta: Array<[number, number]>;
  boxes: RewardBox[];
  nextBoxId: number;
  nextBoxAt: number;
  // 站到最后
  tiles: HexTile[];
  tileWarnDelta: Set<number>;
  tileGoneDelta: Set<number>;
  nextAutoAt: number;
}

export interface RoomSummary {
  id: string;
  game: HallGame;
  host_id: number;
  host_nickname: string;
  max_players: number;
  duration: number;
  layers: number;
  phase: GamePhase;
  players: Array<{ user_id: number; nickname: string; color: string; connected: boolean }>;
}

export interface CreateRoomInput {
  game: HallGame;
  maxPlayers: number;
  duration: number;
  layers: number;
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

function finite(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function hexCoords(radius: number): Array<{ q: number; r: number }> {
  const list: Array<{ q: number; r: number }> = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      if (Math.abs(q + r) <= radius) list.push({ q, r });
    }
  }
  return list;
}

function hexPosition(q: number, r: number, _layer: number): { x: number; z: number } {
  // 各层使用同一套轴向坐标，蜂窝块上下对齐：
  // 上层塌陷后脚下正对下一层的同一块，不会卡在层与层之间的缝里。
  const x = Math.sqrt(3) * HEX_SIZE * (q + r / 2);
  const z = 1.5 * HEX_SIZE * r;
  return { x, z };
}

/** 涂鸦出生点：场地边缘一圈，面向中心 */
function graffitiSpawns(): Array<{ x: number; z: number; yaw: number }> {
  const list: Array<{ x: number; z: number; yaw: number }> = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const x = Math.cos(angle) * 11.2;
    const z = Math.sin(angle) * 7.6;
    list.push({ x, z, yaw: Math.atan2(-x, -z) });
  }
  return list;
}

const GRAFFITI_SPAWNS = graffitiSpawns();

function randomItem(): GameItem {
  const roll = Math.random();
  if (roll < 0.3) return 'blind';
  if (roll < 0.6) return 'freeze';
  if (roll < 0.8) return 'shield';
  return 'invis';
}

function summary(room: GameRoom): RoomSummary {
  const host = room.players.get(room.hostId);
  return {
    id: room.id,
    game: room.game,
    host_id: room.hostId,
    host_nickname: host?.nickname ?? '',
    max_players: room.maxPlayers,
    duration: Math.round(room.durationMs / 1000),
    layers: room.layers,
    phase: room.phase,
    players: [...room.players.values()].map((player) => ({
      user_id: player.userId,
      nickname: player.nickname,
      color: PLAYER_COLORS[player.colorIndex] ?? PLAYER_COLORS[0],
      connected: player.connected,
    })),
  };
}

function roster(room: GameRoom) {
  return [...room.players.values()].map((player) => ({
    userId: player.userId,
    nickname: player.nickname,
    colorIndex: player.colorIndex,
    color: PLAYER_COLORS[player.colorIndex] ?? PLAYER_COLORS[0],
    connected: player.connected,
  }));
}

function alivePlayers(room: GameRoom): GamePlayer[] {
  return [...room.players.values()].filter((player) => player.alive);
}

function connectedCount(room: GameRoom): number {
  let count = 0;
  for (const player of room.players.values()) if (player.connected) count += 1;
  return count;
}

export class HallGameRooms {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly tickTimer: NodeJS.Timeout;

  constructor(private readonly log: FastifyBaseLogger) {
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
    this.tickTimer.unref();
  }

  close(): void {
    clearInterval(this.tickTimer);
    for (const room of this.rooms.values()) {
      for (const player of room.players.values()) {
        try {
          player.socket?.close(1001, 'server shutdown');
        } catch {
          // ignore
        }
      }
    }
    this.rooms.clear();
  }

  createRoom(user: { id: number; nickname: string }, input: CreateRoomInput): RoomSummary {
    for (const existing of this.rooms.values()) {
      if (existing.hostId === user.id && existing.players.has(user.id)) {
        throw new Error('USER_ROOM_LIMIT');
      }
    }
    if (this.rooms.size >= MAX_ROOMS) {
      throw new Error('ROOM_LIMIT');
    }
    const id = this.newRoomId();
    const room: GameRoom = {
      id,
      game: input.game,
      hostId: user.id,
      createdAt: Date.now(),
      emptySince: 0,
      phase: 'waiting',
      maxPlayers: input.maxPlayers,
      durationMs: input.duration * 1000,
      layers: input.game === 'lts' ? input.layers : 0,
      players: new Map(),
      expected: new Map(),
      startAt: 0,
      startedAt: 0,
      endsAt: 0,
      resetAt: 0,
      matchId: '',
      resultRecorded: false,
      lastResults: null,
      grid: new Int16Array(GRID_W * GRID_H),
      paintDelta: [],
      boxes: [],
      nextBoxId: 1,
      nextBoxAt: 0,
      tiles: [],
      tileWarnDelta: new Set(),
      tileGoneDelta: new Set(),
      nextAutoAt: 0,
    };
    this.rooms.set(id, room);
    this.addPlayer(room, user);
    this.log.info({ roomId: id, game: room.game, host: user.nickname }, '游戏房间创建');
    return summary(room);
  }

  listRooms(game: HallGame): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.game === game && room.phase === 'waiting')
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20)
      .map(summary);
  }

  getRoom(id: string): RoomSummary | null {
    const room = this.rooms.get(id.toUpperCase());
    return room ? summary(room) : null;
  }

  joinRoom(user: { id: number; nickname: string }, id: string): RoomSummary {
    const room = this.rooms.get(id.toUpperCase());
    if (!room) throw new Error('ROOM_NOT_FOUND');
    if (room.phase !== 'waiting') throw new Error('ROOM_PLAYING');
    if (room.players.size >= room.maxPlayers && !room.players.has(user.id)) {
      throw new Error('ROOM_FULL');
    }
    this.addPlayer(room, user);
    room.expected.set(user.id, Date.now() + EXPECT_TTL);
    return summary(room);
  }

  /** WebSocket 入口：与展厅 presence 相同，校验来源并基于会话鉴权 */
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
    if (user.status !== 'active') {
      this.fail(socket, 'ACCOUNT_NOT_ACTIVE', '账号审核通过后才能参与游戏');
      return;
    }

    let room: GameRoom | null = null;
    let player: GamePlayer | null = null;
    let helloTimeout: NodeJS.Timeout | null = setTimeout(() => {
      if (!player) this.fail(socket, 'HELLO_TIMEOUT', '未收到房间握手消息');
    }, 10_000);
    helloTimeout.unref();

    const attach = (raw: Record<string, unknown>): void => {
      const roomId = typeof raw.roomId === 'string' ? raw.roomId.toUpperCase() : '';
      const target = this.rooms.get(roomId);
      if (!target) {
        this.fail(socket, 'ROOM_NOT_FOUND', '房间不存在');
        return;
      }
      const expected = target.expected.get(user.id) ?? 0;
      const existing = target.players.get(user.id);
      const reconnect = existing && !existing.connected;
      if (!existing && expected < Date.now()) {
        this.fail(socket, 'ROOM_NOT_JOINED', '请先加入房间');
        return;
      }
      if (target.phase === 'waiting' && !existing && target.players.size >= target.maxPlayers) {
        this.fail(socket, 'ROOM_FULL', '房间已满');
        return;
      }
      if (target.phase !== 'waiting' && !existing) {
        this.fail(socket, 'ROOM_PLAYING', '这一局已经开始了');
        return;
      }

      const member = existing ?? this.addPlayer(target, { id: user.id, nickname: user.nickname });
      const nowTs = Date.now();
      // 先切换当前引用再关旧连接，防止旧 socket 同步/异步触发 close 时误踢新连接
      const previousSocket = member.socket;
      member.socket = socket;
      member.connected = true;
      member.disconnectedAt = 0;
      member.lastMessageAt = nowTs;
      member.lastMoveAt = nowTs;
      if (previousSocket && previousSocket !== socket) {
        try {
          previousSocket.close(1000, 'replaced');
        } catch {
          // ignore
        }
      }
      if (helloTimeout) {
        clearTimeout(helloTimeout);
        helloTimeout = null;
      }
      room = target;
      player = member;
      target.expected.delete(user.id);

      this.send(socket, {
        type: 'joined',
        now: nowTs,
        selfId: user.id,
        selfPos: {
          x: +member.x.toFixed(2),
          y: +member.y.toFixed(2),
          z: +member.z.toFixed(2),
          yaw: +member.yaw.toFixed(3),
        },
        selfAlive: member.alive,
        room: summary(target),
        startAt: target.startAt,
        endsAt: target.endsAt,
        resetAt: target.resetAt,
        players: roster(target),
        tiles: target.game === 'lts' ? this.tileList(target) : [],
        paint: target.game === 'graffiti' ? this.paintSnapshot(target) : [],
        boxes:
          target.game === 'graffiti'
            ? target.boxes.map((box) => ({ id: box.id, x: +box.x.toFixed(2), z: +box.z.toFixed(2) }))
            : [],
        results: target.phase === 'results' ? target.lastResults : null,
      });
      this.broadcastRoster(target);
      if (reconnect && target.phase === 'playing') {
        this.send(socket, { type: 'notice', message: '已重新连接' });
      }
      this.log.info(
        { roomId: target.id, game: target.game, nickname: user.nickname },
        reconnect ? '游戏玩家重连' : '游戏玩家加入',
      );
    };

    socket.on('message', (raw: unknown) => {
      const message = readMessage(raw);
      if (!message) return;
      if (message.type === 'ping') {
        const at = Date.now();
        if (player) player.lastMessageAt = at;
        this.send(socket, { type: 'pong', now: at });
        return;
      }
      if (!player || !room) {
        if (message.type === 'hello') attach(message);
        return;
      }
      player.lastMessageAt = Date.now();
      switch (message.type) {
        case 'state':
          this.updateState(room, player, message);
          break;
        case 'useItem':
          this.useItem(room, player);
          break;
        case 'start':
          this.startGame(room, player);
          break;
        case 'restart':
          this.restartGame(room, player);
          break;
        case 'leave':
          socket.close(1000, 'leave');
          break;
        default:
          break;
      }
    });

    socket.on('close', () => {
      if (helloTimeout) {
        clearTimeout(helloTimeout);
        helloTimeout = null;
      }
      if (!room || !player || player.socket !== socket) return;
      player.socket = null;
      player.connected = false;
      player.disconnectedAt = Date.now();
      if (room.phase === 'waiting') {
        this.removeWaitingPlayer(room, player);
        return;
      }
      if (room.phase === 'results' && room.hostId === player.userId) {
        this.ensureHost(room);
      }
      this.broadcastRoster(room);
    });

    socket.on('error', () => {
      // close 会跟着触发
    });
  }

  private newRoomId(): string {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    for (let attempt = 0; attempt < 40; attempt++) {
      let id = '';
      const bytes = crypto.randomBytes(5);
      for (const byte of bytes) id += alphabet[byte % alphabet.length];
      if (!this.rooms.has(id)) return id;
    }
    return crypto.randomBytes(4).toString('hex').toUpperCase();
  }

  private addPlayer(room: GameRoom, user: { id: number; nickname: string }): GamePlayer {
    const nowTs = Date.now();
    const existing = room.players.get(user.id);
    if (existing) {
      existing.nickname = user.nickname;
      if (!existing.connected) existing.joinedAt = nowTs;
      return existing;
    }
    const used = new Set([...room.players.values()].map((player) => player.colorIndex));
    let colorIndex = 0;
    while (used.has(colorIndex) && colorIndex < PLAYER_COLORS.length - 1) colorIndex += 1;
    const player: GamePlayer = {
      userId: user.id,
      nickname: user.nickname,
      colorIndex,
      socket: null,
      connected: false,
      joinedAt: nowTs,
      disconnectedAt: 0,
      x: 0,
      y: 1.05,
      z: 0,
      yaw: 0,
      moving: false,
      airborne: false,
      alive: true,
      eliminatedAt: null,
      inventory: [],
      shieldUntil: 0,
      invisibleUntil: 0,
      blindUntil: 0,
      freezeUntil: 0,
      frozenAt: null,
      cells: 0,
      lastStateAt: 0,
      lastMoveAt: nowTs,
      lastMessageAt: nowTs,
      lastItemAt: 0,
    };
    room.players.set(user.id, player);
    return player;
  }

  /** 确保房间拥有有效房主：优先移交给首位在线玩家，否则退回房间内首位玩家 */
  private ensureHost(room: GameRoom): boolean {
    const current = room.players.get(room.hostId);
    if (current && current.connected) return false;
    const next =
      [...room.players.values()].find((candidate) => candidate.connected) ??
      room.players.values().next().value;
    const nextId = next?.userId ?? 0;
    if (nextId === room.hostId) return false;
    room.hostId = nextId;
    return true;
  }

  private removeWaitingPlayer(room: GameRoom, player: GamePlayer): void {
    room.players.delete(player.userId);
    room.expected.delete(player.userId);
    this.ensureHost(room);
    this.broadcastRoster(room);
  }

  private paintSnapshot(room: GameRoom): Array<[number, number]> {
    const cells: Array<[number, number]> = [];
    for (let index = 0; index < room.grid.length; index++) {
      const code = room.grid[index];
      if (code > 0) cells.push([index, code - 1]);
    }
    return cells;
  }

  private maxLegalY(room: GameRoom, alive: boolean): number {
    if (room.game === 'graffiti') return GRAFFITI_MAX_Y;
    const topSurfaceY =
      BASE_Y + Math.max(0, room.layers - 1) * LAYER_GAP + HEX_THICKNESS / 2;
    return alive ? topSurfaceY + 1.05 + LTS_JUMP_HEADROOM : topSurfaceY + 14;
  }

  private updateState(room: GameRoom, player: GamePlayer, message: Record<string, unknown>): void {
    const at = Date.now();
    if (at - player.lastStateAt < 45) return;
    const prevMoveAt = player.lastMoveAt || room.startedAt || at;
    player.lastStateAt = at;
    player.lastMoveAt = at;

    if (room.phase === 'playing' && player.freezeUntil > at) {
      // 冰冻期间服务端保留最后位置，防止客户端继续滑动
      const frozen = player.frozenAt;
      if (frozen) {
        player.x = frozen.x;
        player.y = frozen.y;
        player.z = frozen.z;
      }
      return;
    }

    const maxX = room.game === 'graffiti' ? ARENA_WIDTH / 2 : 24;
    const maxZ = room.game === 'graffiti' ? ARENA_DEPTH / 2 : 24;
    const minY = room.game === 'graffiti' ? -2 : -20;
    const maxY = this.maxLegalY(room, room.phase === 'playing' ? player.alive : false);

    let nextX = finite(message.x, -maxX, maxX);
    let nextY = finite(message.y, minY, maxY);
    let nextZ = finite(message.z, -maxZ, maxZ);

    if (room.phase === 'playing' && player.alive) {
      const dtSec = Math.min(1.5, Math.max(0.05, (at - prevMoveAt) / 1000));
      const dx = nextX - player.x;
      const dz = nextZ - player.z;
      const horizDist = Math.hypot(dx, dz);
      const maxHorizStep = MAX_HORIZONTAL_SPEED * dtSec;
      if (horizDist > maxHorizStep) {
        const ratio = maxHorizStep / horizDist;
        nextX = player.x + dx * ratio;
        nextZ = player.z + dz * ratio;
      }
      const maxUpY = player.y + MAX_UPWARD_SPEED * dtSec;
      if (nextY > maxUpY) {
        nextY = maxUpY;
      }
    }

    player.x = nextX;
    player.y = nextY;
    player.z = nextZ;
    const yaw = finite(message.yaw, -Math.PI * 4, Math.PI * 4);
    player.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    player.moving = message.moving === true;
    player.airborne = message.airborne === true;
  }

  private startGame(room: GameRoom, player: GamePlayer): void {
    if (room.hostId !== player.userId) {
      this.send(player.socket, { type: 'notice', message: '只有房主可以开始游戏' });
      return;
    }
    if (room.phase !== 'waiting') return;
    if (connectedCount(room) < 2) {
      this.send(player.socket, { type: 'notice', message: '至少需要 2 名玩家才能开始' });
      return;
    }
    room.phase = 'countdown';
    room.startAt = Date.now() + COUNTDOWN_MS;
    this.broadcast(room, { type: 'countdown', startAt: room.startAt });
    this.broadcastRoster(room);
  }

  private restartGame(room: GameRoom, player: GamePlayer): void {
    if (room.phase !== 'results') return;
    if (room.hostId !== player.userId) {
      this.send(player.socket, { type: 'notice', message: '只有房主可以再开一局' });
      return;
    }
    this.resetRoom(room);
  }

  private beginGame(room: GameRoom): void {
    const now = Date.now();
    if (connectedCount(room) < 2) {
      room.phase = 'waiting';
      room.startAt = 0;
      this.ensureHost(room);
      this.broadcastRoster(room);
      return;
    }
    // 仅纳入当前已连接 WS 的玩家，清掉只走了 HTTP 占位未连入的幽灵玩家
    for (const player of [...room.players.values()]) {
      if (!player.connected) {
        room.players.delete(player.userId);
        room.expected.delete(player.userId);
      }
    }
    this.ensureHost(room);

    room.phase = 'playing';
    room.startedAt = now;
    room.endsAt = now + room.durationMs;
    room.matchId = `${room.id}-${now}`;
    room.resultRecorded = false;
    room.lastResults = null;
    room.paintDelta = [];
    room.tileWarnDelta.clear();
    room.tileGoneDelta.clear();
    room.grid = new Int16Array(GRID_W * GRID_H);
    room.boxes = [];
    room.nextBoxId = 1;
    room.nextBoxAt = now + 3000;

    for (const player of room.players.values()) {
      player.alive = true;
      player.eliminatedAt = null;
      player.inventory = [];
      player.shieldUntil = 0;
      player.invisibleUntil = 0;
      player.blindUntil = 0;
      player.freezeUntil = 0;
      player.frozenAt = null;
      player.cells = 0;
      player.lastStateAt = 0;
      player.lastMoveAt = now;
    }

    let spawns: Record<string, { x: number; y: number; z: number; yaw: number }>;
    if (room.game === 'lts') {
      room.tiles = this.buildTiles(room.layers);
      room.nextAutoAt = now + AUTO_WARN_INTERVAL;
      spawns = this.assignLtsSpawns(room);
    } else {
      room.tiles = [];
      spawns = this.assignGraffitiSpawns(room);
      this.spawnBox(room);
      this.spawnBox(room);
    }

    for (const player of room.players.values()) {
      const spawn = spawns[String(player.userId)];
      if (!spawn) continue;
      player.x = spawn.x;
      player.y = spawn.y + 1.05;
      player.z = spawn.z;
      player.yaw = spawn.yaw;
    }

    this.broadcast(room, {
      type: 'gameStart',
      game: room.game,
      startedAt: room.startedAt,
      endsAt: room.endsAt,
      spawns,
      players: roster(room),
      tiles: room.game === 'lts' ? this.tileList(room) : [],
    });
    this.broadcastRoster(room);
  }

  private assignGraffitiSpawns(room: GameRoom): Record<string, { x: number; y: number; z: number; yaw: number }> {
    const result: Record<string, { x: number; y: number; z: number; yaw: number }> = {};
    for (const player of room.players.values()) {
      const spawn = GRAFFITI_SPAWNS[player.colorIndex % GRAFFITI_SPAWNS.length];
      result[String(player.userId)] = { x: spawn.x, y: 0, z: spawn.z, yaw: spawn.yaw };
    }
    return result;
  }

  private assignLtsSpawns(room: GameRoom): Record<string, { x: number; y: number; z: number; yaw: number }> {
    const result: Record<string, { x: number; y: number; z: number; yaw: number }> = {};
    const topLayer = room.layers - 1;
    for (const player of room.players.values()) {
      const axial = TOP_SPAWN_AXIAL[player.colorIndex % TOP_SPAWN_AXIAL.length];
      const position = hexPosition(axial[0], axial[1], topLayer);
      result[String(player.userId)] = {
        x: position.x,
        y: BASE_Y + topLayer * LAYER_GAP + HEX_THICKNESS / 2 + 0.05,
        z: position.z,
        yaw: 0,
      };
    }
    return result;
  }

  private buildTiles(layers: number): HexTile[] {
    const list: HexTile[] = [];
    let id = 1;
    const coords = hexCoords(HEX_RADIUS);
    for (let layer = 0; layer < layers; layer++) {
      const y = BASE_Y + layer * LAYER_GAP;
      for (const { q, r } of coords) {
        const position = hexPosition(q, r, layer);
        list.push({
          id,
          layer,
          q,
          r,
          x: position.x,
          y,
          z: position.z,
          solid: true,
          vanishAt: 0,
        });
        id += 1;
      }
    }
    return list;
  }

  private tileList(room: GameRoom) {
    return room.tiles.map((tile) => ({
      id: tile.id,
      x: +tile.x.toFixed(3),
      y: tile.y,
      z: +tile.z.toFixed(3),
      state: tile.solid ? (tile.vanishAt > 0 ? 'warning' : 'solid') : 'gone',
    }));
  }

  private tick(): void {
    const now = Date.now();
    for (const [id, room] of [...this.rooms]) {
      if (room.phase === 'waiting') {
        let removedGhost = false;
        for (const player of [...room.players.values()]) {
          if (!player.connected && now - player.joinedAt > WAITING_CONNECT_TIMEOUT) {
            room.players.delete(player.userId);
            room.expected.delete(player.userId);
            removedGhost = true;
          }
        }
        if (removedGhost) {
          if (room.players.size === 0) {
            this.rooms.delete(id);
            this.log.info({ roomId: id }, '游戏房间回收');
            continue;
          }
          this.ensureHost(room);
          this.broadcastRoster(room);
        }
      } else if (room.phase === 'countdown' && now >= room.startAt) {
        this.beginGame(room);
      }
      if (room.phase === 'playing') {
        this.updatePlaying(room, now);
        if (room.phase === 'playing') this.broadcastSnapshot(room, now);
      } else if (room.phase === 'results' && room.resetAt > 0 && now >= room.resetAt) {
        this.resetRoom(room);
        if (!this.rooms.has(id)) continue;
      }

      const online = connectedCount(room);
      if (online === 0) {
        if (room.emptySince === 0) room.emptySince = now;
        if (now - room.emptySince > EMPTY_ROOM_TTL) {
          this.rooms.delete(id);
          this.log.info({ roomId: id }, '游戏房间回收');
        }
      } else {
        room.emptySince = 0;
      }
    }
  }

  private updatePlaying(room: GameRoom, now: number): void {
    // 掉线宽限：10 秒内回来还能继续
    for (const player of room.players.values()) {
      if (!player.connected && player.disconnectedAt > 0 && now - player.disconnectedAt > DISCONNECT_GRACE) {
        if (player.alive) {
          player.alive = false;
          player.eliminatedAt = now;
        }
      }
    }

    if (room.game === 'graffiti') {
      this.paintFloor(room, now);
      this.updateBoxes(room, now);
    } else {
      this.updateTiles(room, now);
    }

    if (room.phase === 'playing' && now >= room.endsAt) {
      this.finishGame(room, now);
      return;
    }
    if (room.game === 'lts' && room.phase === 'playing') {
      const alive = alivePlayers(room).length;
      if (alive <= 1) this.finishGame(room, now);
    }
  }

  private paintFloor(room: GameRoom, _now: number): void {
    const byColor = new Map<number, GamePlayer>();
    for (const player of room.players.values()) byColor.set(player.colorIndex + 1, player);
    for (const player of room.players.values()) {
      if (!player.alive) continue;
      if (player.y > PAINT_MAX_Y) continue;
      const gx = Math.floor(player.x + ARENA_WIDTH / 2);
      const gz = Math.floor(player.z + ARENA_DEPTH / 2);
      if (gx < 0 || gx >= GRID_W || gz < 0 || gz >= GRID_H) continue;
      const colorCode = player.colorIndex + 1;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const cx = gx + dx;
          const cz = gz + dz;
          if (cx < 0 || cx >= GRID_W || cz < 0 || cz >= GRID_H) continue;
          const centerX = cx - GRID_W / 2 + 0.5;
          const centerZ = cz - GRID_H / 2 + 0.5;
          if (Math.hypot(centerX - player.x, centerZ - player.z) > PAINT_RADIUS) continue;
          const index = cz * GRID_W + cx;
          const previous = room.grid[index];
          if (previous === colorCode) continue;
          if (previous > 0) {
            const previousPlayer = byColor.get(previous);
            if (previousPlayer) previousPlayer.cells = Math.max(0, previousPlayer.cells - 1);
          }
          room.grid[index] = colorCode;
          player.cells += 1;
          room.paintDelta.push([index, player.colorIndex]);
        }
      }
    }
  }

  private updateBoxes(room: GameRoom, now: number): void {
    if (now >= room.nextBoxAt && room.boxes.length < BOX_LIMIT) {
      this.spawnBox(room);
    }
    for (const box of [...room.boxes]) {
      let collector: GamePlayer | null = null;
      for (const player of room.players.values()) {
        if (!player.alive || !player.connected) continue;
        if (player.inventory.length >= 2) continue;
        if (player.y > 2.6) continue;
        if (Math.hypot(player.x - box.x, player.z - box.z) > 1.05) continue;
        collector = player;
        break;
      }
      if (!collector) continue;
      room.boxes = room.boxes.filter((entry) => entry.id !== box.id);
      const item = randomItem();
      collector.inventory.push(item);
      this.send(collector.socket, {
        type: 'inventory',
        items: collector.inventory,
      });
      this.send(collector.socket, {
        type: 'notice',
        message: `拾取奖励箱：${ITEM_NAMES[item]}`,
      });
    }
  }

  private spawnBox(room: GameRoom): void {
    const margin = 2;
    room.boxes.push({
      id: room.nextBoxId++,
      x: (Math.random() - 0.5) * (ARENA_WIDTH - margin * 2),
      z: (Math.random() - 0.5) * (ARENA_DEPTH - margin * 2),
    });
    room.nextBoxAt = Date.now() + BOX_MIN_GAP + Math.random() * (BOX_MAX_GAP - BOX_MIN_GAP);
  }

  private updateTiles(room: GameRoom, now: number): void {
    // 踩到的块进入倒计时
    for (const player of room.players.values()) {
      if (!player.alive || !player.connected) continue;
      const feet = player.y - 1.05;
      let best: HexTile | null = null;
      for (const tile of room.tiles) {
        if (!tile.solid) continue;
        if (Math.abs(tile.y + HEX_THICKNESS / 2 - feet) > 0.4) continue;
        if (Math.hypot(tile.x - player.x, tile.z - player.z) > HEX_SIZE) continue;
        if (!best || tile.y > best.y) best = tile;
      }
      if (best && best.vanishAt === 0) {
        best.vanishAt = now + STEP_WARN_MS;
        room.tileWarnDelta.add(best.id);
      }
    }

    // 定期随机抽掉几块
    if (now >= room.nextAutoAt) {
      const solid = room.tiles.filter((tile) => tile.solid && tile.vanishAt === 0);
      const count = Math.min(solid.length, 1 + Math.floor(Math.random() * 2));
      for (let i = 0; i < count; i++) {
        const pick = solid.splice(Math.floor(Math.random() * solid.length), 1)[0];
        if (!pick) break;
        pick.vanishAt = now + AUTO_WARN_MS;
        room.tileWarnDelta.add(pick.id);
      }
      room.nextAutoAt = now + AUTO_WARN_INTERVAL;
    }

    // 到点消失
    for (const tile of room.tiles) {
      if (tile.solid && tile.vanishAt > 0 && now >= tile.vanishAt) {
        tile.solid = false;
        tile.vanishAt = 0;
        room.tileGoneDelta.add(tile.id);
      }
    }

    // 掉出场地即淘汰
    for (const player of room.players.values()) {
      if (player.alive && player.y < KILL_Y) {
        player.alive = false;
        player.eliminatedAt = now;
      }
    }
  }

  private useItem(room: GameRoom, player: GamePlayer): void {
    const now = Date.now();
    if (room.phase !== 'playing' || !player.alive) return;
    if (now - player.lastItemAt < 400) return;
    player.lastItemAt = now;
    const item = player.inventory.shift();
    if (!item) {
      this.send(player.socket, { type: 'notice', message: '道具栏是空的' });
      return;
    }
    this.send(player.socket, { type: 'inventory', items: player.inventory });

    if (item === 'shield' || item === 'invis') {
      if (item === 'shield') {
        player.shieldUntil = now + 10_000;
        this.send(player.socket, { type: 'effect', effect: 'shield', until: player.shieldUntil });
      } else {
        player.invisibleUntil = now + 5_000;
        this.send(player.socket, { type: 'effect', effect: 'invis', until: player.invisibleUntil });
      }
      this.broadcast(room, {
        type: 'itemUsed',
        by: player.userId,
        item,
        target: player.userId,
        blocked: false,
      });
      return;
    }

    // 负面道具：找最近的可见对手
    let target: GamePlayer | null = null;
    let bestDistance = Infinity;
    for (const candidate of room.players.values()) {
      if (candidate.userId === player.userId) continue;
      if (!candidate.alive) continue;
      if (now < candidate.invisibleUntil) continue;
      const distance = Math.hypot(
        candidate.x - player.x,
        candidate.y - player.y,
        candidate.z - player.z,
      );
      if (distance < bestDistance) {
        bestDistance = distance;
        target = candidate;
      }
    }
    if (!target) {
      player.inventory.unshift(item);
      this.send(player.socket, { type: 'inventory', items: player.inventory });
      this.send(player.socket, { type: 'notice', message: '场上没有可以瞄准的对手' });
      return;
    }

    if (target.shieldUntil > now) {
      target.shieldUntil = 0;
      this.send(target.socket, { type: 'effect', effect: 'blocked', item });
      this.broadcast(room, {
        type: 'itemUsed',
        by: player.userId,
        item,
        target: target.userId,
        blocked: true,
      });
      return;
    }

    if (item === 'blind') {
      target.blindUntil = now + 3000;
      this.send(target.socket, { type: 'effect', effect: 'blind', until: target.blindUntil });
    } else {
      target.freezeUntil = now + 1500;
      target.frozenAt = { x: target.x, y: target.y, z: target.z };
      this.send(target.socket, { type: 'effect', effect: 'freeze', until: target.freezeUntil });
    }
    this.broadcast(room, {
      type: 'itemUsed',
      by: player.userId,
      item,
      target: target.userId,
      blocked: false,
    });
  }

  private finishGame(room: GameRoom, now: number): void {
    if (room.phase !== 'playing') return;
    room.phase = 'results';
    room.resetAt = now + RESULTS_MS;

    const players = [...room.players.values()];
    let ordered: GamePlayer[];
    const scoreOf = new Map<number, number>();

    if (room.game === 'graffiti') {
      ordered = players.sort((a, b) => b.cells - a.cells);
      const total = GRID_W * GRID_H;
      for (const player of ordered) {
        scoreOf.set(player.userId, Math.round((player.cells / total) * 1000) / 10);
      }
    } else {
      const alive = players.filter((player) => player.alive);
      const dead = players
        .filter((player) => !player.alive)
        .sort((a, b) => (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0));
      alive.sort((a, b) => b.y - a.y);
      ordered = [...alive, ...dead];
      for (const player of ordered) {
        const end = player.eliminatedAt ?? now;
        scoreOf.set(
          player.userId,
          Math.max(0, Math.round(((end - room.startedAt) / 1000) * 10) / 10),
        );
      }
    }

    const items = ordered.map((player, index) => ({
      user_id: player.userId,
      nickname: player.nickname,
      rank: index + 1,
      score: scoreOf.get(player.userId) ?? 0,
      color: PLAYER_COLORS[player.colorIndex] ?? PLAYER_COLORS[0],
    }));
    const winnerId = ordered[0]?.userId ?? 0;

    if (!room.resultRecorded) {
      room.resultRecorded = true;
      try {
        recordGameResults({
          game: room.game,
          roomId: room.matchId,
          players: ordered.map((player, index) => ({
            userId: player.userId,
            rank: index + 1,
            score: scoreOf.get(player.userId) ?? 0,
          })),
        });
      } catch (error) {
        this.log.error({ err: error, roomId: room.id }, '游戏战绩写入失败');
      }
    }

    room.lastResults = {
      game: room.game,
      winnerId,
      items,
      resetAt: room.resetAt,
    };
    this.ensureHost(room);

    this.broadcast(room, {
      type: 'results',
      game: room.game,
      winnerId,
      items,
      resetAt: room.resetAt,
    });
    this.broadcastRoster(room);
    this.log.info({ roomId: room.id, game: room.game, winnerId }, '游戏结束');
  }

  private resetRoom(room: GameRoom): void {
    room.phase = 'waiting';
    room.startAt = 0;
    room.startedAt = 0;
    room.endsAt = 0;
    room.resetAt = 0;
    room.matchId = '';
    room.resultRecorded = false;
    room.lastResults = null;
    room.paintDelta = [];
    room.tileWarnDelta.clear();
    room.tileGoneDelta.clear();
    room.grid = new Int16Array(GRID_W * GRID_H);
    room.boxes = [];
    room.tiles = [];
    for (const player of [...room.players.values()]) {
      if (!player.connected) {
        room.players.delete(player.userId);
        continue;
      }
      player.alive = true;
      player.eliminatedAt = null;
      player.inventory = [];
      player.shieldUntil = 0;
      player.invisibleUntil = 0;
      player.blindUntil = 0;
      player.freezeUntil = 0;
      player.frozenAt = null;
      player.cells = 0;
    }
    if (room.players.size === 0) {
      this.rooms.delete(room.id);
      this.log.info({ roomId: room.id }, '游戏房间回收');
      return;
    }
    if (!room.players.has(room.hostId)) {
      const next =
        [...room.players.values()].find((player) => player.connected) ??
        room.players.values().next().value;
      room.hostId = next?.userId ?? 0;
    } else {
      this.ensureHost(room);
    }
    this.broadcast(room, { type: 'reset' });
    this.broadcastRoster(room);
  }

  private broadcastSnapshot(room: GameRoom, now: number): void {
    const paint = room.paintDelta;
    room.paintDelta = [];
    const warn = [...room.tileWarnDelta];
    const gone = [...room.tileGoneDelta];
    room.tileWarnDelta.clear();
    room.tileGoneDelta.clear();

    const players = [...room.players.values()].map((player) => ({
      userId: player.userId,
      x: +player.x.toFixed(2),
      y: +player.y.toFixed(2),
      z: +player.z.toFixed(2),
      yaw: +player.yaw.toFixed(3),
      moving: player.moving,
      airborne: player.airborne,
      alive: player.alive,
      hidden: now < player.invisibleUntil || !player.alive,
      cells: player.cells,
    }));

    for (const player of room.players.values()) {
      if (!player.connected || !player.socket) continue;
      this.send(player.socket, {
        type: 'snapshot',
        now,
        phase: room.phase,
        timeLeft: Math.max(0, room.endsAt - now),
        players,
        paint,
        boxes: room.boxes.map((box) => ({ id: box.id, x: +box.x.toFixed(2), z: +box.z.toFixed(2) })),
        tiles: { warn, gone },
        you: {
          inventory: player.inventory,
          shieldUntil: player.shieldUntil,
          invisibleUntil: player.invisibleUntil,
          blindUntil: player.blindUntil,
          freezeUntil: player.freezeUntil,
          alive: player.alive,
          cells: player.cells,
        },
      });
    }
  }

  private broadcastRoster(room: GameRoom): void {
    this.broadcast(room, {
      type: 'roster',
      hostId: room.hostId,
      phase: room.phase,
      players: roster(room),
    });
  }

  private broadcast(room: GameRoom, message: Record<string, unknown>): void {
    const payload = JSON.stringify(message);
    for (const player of room.players.values()) {
      if (player.socket) this.sendRaw(player.socket, payload);
    }
  }

  private send(socket: WebSocket | null, message: Record<string, unknown>): void {
    if (!socket) return;
    this.sendRaw(socket, JSON.stringify(message));
  }

  private sendRaw(socket: WebSocket, payload: string): void {
    if (socket.readyState !== WS_OPEN) return;
    try {
      socket.send(payload);
    } catch (error) {
      this.log.warn({ err: error }, '游戏消息发送失败');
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
