import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'and888-games-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.NODE_ENV = 'test';

type HallGameRoomsCtor = typeof import('./hallGames.js').HallGameRooms;
type CreateSessionFn = typeof import('./session.js').createSession;
type GetDbFn = typeof import('../db.js').getDb;
type CloseDbFn = typeof import('../db.js').closeDb;

let HallGameRooms: HallGameRoomsCtor;
let createSession: CreateSessionFn;
let getDb: GetDbFn;
let closeDb: CloseDbFn;

class MockSocket extends EventEmitter {
  readyState = 1;
  sent: string[] = [];
  closed = false;
  autoEmitClose = true;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    if (this.autoEmitClose) this.emit('close');
  }

  receive(payload: Record<string, unknown>): void {
    this.emit('message', JSON.stringify(payload));
  }

  messages(): Array<Record<string, unknown>> {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }
}

const noopLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  fatal() {},
  trace() {},
  child() {
    return noopLogger;
  },
} as unknown as FastifyBaseLogger;

function applyMigrations(): void {
  const db = getDb();
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrationsDir = path.resolve(here, '../../migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en'));
  for (const name of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, name), 'utf8'));
  }
}

let userSeq = 1;
function createUser(nickname: string): { id: number; nickname: string; token: string } {
  const db = getDb();
  const ts = Date.now();
  const email = `guser-${userSeq++}@example.com`;
  const res = db
    .prepare(
      `INSERT INTO users (email, password_hash, nickname, role, status, created_at, updated_at)
       VALUES (?, 'hash', ?, 'user', 'active', ?, ?)`,
    )
    .run(email, nickname, ts, ts);
  const id = Number(res.lastInsertRowid);
  const { token } = createSession(id, {});
  return { id, nickname, token };
}

function makeRequest(token: string): FastifyRequest {
  return {
    headers: {},
    cookies: { sid: token },
  } as unknown as FastifyRequest;
}

function connectPlayer(
  games: InstanceType<HallGameRoomsCtor>,
  roomId: string,
  user: { id: number; nickname: string; token: string },
  autoEmitClose = true,
): MockSocket {
  const ws = new MockSocket();
  ws.autoEmitClose = autoEmitClose;
  games.handle(ws as unknown as WebSocket, makeRequest(user.token));
  ws.receive({ type: 'hello', roomId });
  return ws;
}

before(async () => {
  ({ getDb, closeDb } = await import('../db.js'));
  ({ createSession } = await import('./session.js'));
  ({ HallGameRooms } = await import('./hallGames.js'));
  applyMigrations();
});

after(() => {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('HallGameRooms 状态机、房主移交、反作弊与断线恢复', () => {
  it('重连替换旧 socket 后，旧 socket 异步触发 close 不会误踢新连接', () => {
    const games = new HallGameRooms(noopLogger);
    const host = createUser('Host');
    const guest = createUser('Guest');
    const created = games.createRoom(host, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });
    games.joinRoom(guest, created.id);

    const oldSocket = connectPlayer(games, created.id, host, false);
    connectPlayer(games, created.id, guest);

    // 同一玩家重新连入，旧连接尚未触发异步 close
    const newSocket = connectPlayer(games, created.id, host);
    assert.equal(oldSocket.closed, true);

    // 模拟旧 socket 异步触发 close
    oldSocket.emit('close');

    const summary = games.getRoom(created.id);
    assert.ok(summary);
    const hostEntry = summary.players.find((p) => p.user_id === host.id);
    assert.ok(hostEntry);
    assert.equal(hostEntry.connected, true);
    assert.equal(newSocket.closed, false);

    games.close();
  });

  it('房主赛中离场后结算与重置正确移交新房主，空房时回收', () => {
    const games = new HallGameRooms(noopLogger);
    const host = createUser('HostLeave');
    const guest = createUser('NextHost');
    const created = games.createRoom(host, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });
    games.joinRoom(guest, created.id);

    const sHost = connectPlayer(games, created.id, host);
    const sGuest = connectPlayer(games, created.id, guest);

    const room = (games as any).rooms.get(created.id);
    (games as any).beginGame(room);
    assert.equal(room.phase, 'playing');

    // 房主赛中彻底断线
    sHost.close();
    assert.equal(room.players.get(host.id)?.connected, false);

    // 对局结束进入结算：应自动将房主移交给在线的 guest
    (games as any).finishGame(room, Date.now());
    assert.equal(room.hostId, guest.id);
    assert.equal(games.getRoom(created.id)?.host_nickname, guest.nickname);

    // 强制模拟 resetRoom 时旧 hostId 已不在 players 中也能正确移交
    room.hostId = host.id;
    (games as any).resetRoom(room);
    assert.equal(room.phase, 'waiting');
    assert.equal(room.hostId, guest.id);
    assert.equal(room.players.has(host.id), false);
    assert.equal(games.getRoom(created.id)?.host_id, guest.id);
    assert.equal(games.getRoom(created.id)?.host_nickname, guest.nickname);

    // 若结算/重置时已无任何在线玩家，resetRoom 清理空房
    sGuest.close();
    (games as any).resetRoom(room);
    assert.equal(games.getRoom(created.id), null);

    games.close();
  });

  it('waiting 阶段超期未连 WS 的幽灵玩家被定期清理，且 beginGame 仅纳入已连接玩家', () => {
    const games = new HallGameRooms(noopLogger);
    const u1 = createUser('GhostHost');
    const u2 = createUser('RealP2');
    const u3 = createUser('GhostP3');

    const created = games.createRoom(u1, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });
    games.joinRoom(u2, created.id);
    games.joinRoom(u3, created.id);
    connectPlayer(games, created.id, u2);

    const room = (games as any).rooms.get(created.id);
    // u1（房主）和 u3 都没连 WS，把 u1 的 joinedAt 推回 35 秒前
    room.players.get(u1.id).joinedAt = Date.now() - 35_000;
    (games as any).tick();

    // u1 被清理且房主移交给在线的 u2
    assert.equal(room.players.has(u1.id), false);
    assert.equal(room.hostId, u2.id);

    // 此时只有 u2 已连接、u3 仍为未连接幽灵：beginGame 因有效人数 < 2 拒绝开局
    room.phase = 'countdown';
    (games as any).beginGame(room);
    assert.equal(room.phase, 'waiting');

    // 再加入并连接 u4，开局时应踢掉未连接的 u3，仅纳入已连接的 u2 和 u4
    const u4 = createUser('RealP4');
    games.joinRoom(u4, created.id);
    connectPlayer(games, created.id, u4);
    (games as any).beginGame(room);
    assert.equal(room.phase, 'playing');
    assert.equal(room.players.has(u3.id), false);
    assert.equal(room.players.size, 2);

    games.close();
  });

  it('反作弊校验限制水平瞬移速度与各模式高度上限', () => {
    const games = new HallGameRooms(noopLogger);
    const p1 = createUser('CheatGraffiti');
    const p2 = createUser('PeerGraffiti');
    const gRoomInfo = games.createRoom(p1, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });
    games.joinRoom(p2, gRoomInfo.id);
    const s1 = connectPlayer(games, gRoomInfo.id, p1);
    connectPlayer(games, gRoomInfo.id, p2);

    const gRoom = (games as any).rooms.get(gRoomInfo.id);
    (games as any).beginGame(gRoom);
    const gp1 = gRoom.players.get(p1.id);
    const startX = gp1.x;
    const startZ = gp1.z;
    gp1.lastMoveAt = Date.now() - 100; // 100ms 间隔

    // 尝试瞬间跨图移动 25 米并飞到 y=30
    s1.receive({ type: 'state', x: -startX, y: 30, z: -startZ, yaw: 0, moving: true, airborne: false });
    const moved = Math.hypot(gp1.x - startX, gp1.z - startZ);
    assert.ok(moved <= 2.2, `期望单步水平位移被限幅，实际位移 ${moved}`);
    assert.ok(gp1.y <= 5.5, `期望涂鸦高度被限幅，实际 y=${gp1.y}`);

    // LTS 模式下禁止上报 y: 40 悬空
    const p3 = createUser('CheatLts');
    const p4 = createUser('PeerLts');
    const lRoomInfo = games.createRoom(p3, { game: 'lts', maxPlayers: 4, duration: 300, layers: 3 });
    games.joinRoom(p4, lRoomInfo.id);
    const s3 = connectPlayer(games, lRoomInfo.id, p3);
    connectPlayer(games, lRoomInfo.id, p4);

    const lRoom = (games as any).rooms.get(lRoomInfo.id);
    (games as any).beginGame(lRoom);
    const lp3 = lRoom.players.get(p3.id);
    lp3.lastMoveAt = Date.now() - 100;
    s3.receive({ type: 'state', x: lp3.x, y: 40, z: lp3.z, yaw: 0, moving: false, airborne: true });
    assert.ok(lp3.y < 16, `期望 3 层 LTS 高度被限幅，实际 y=${lp3.y}`);

    games.close();
  });

  it('满道具栏玩家接触奖励箱时不会销毁奖励箱，空槽玩家仍可拾取', () => {
    const games = new HallGameRooms(noopLogger);
    const p1 = createUser('FullBag');
    const p2 = createUser('EmptyBag');
    const created = games.createRoom(p1, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });
    games.joinRoom(p2, created.id);
    connectPlayer(games, created.id, p1);
    connectPlayer(games, created.id, p2);

    const room = (games as any).rooms.get(created.id);
    (games as any).beginGame(room);

    const gp1 = room.players.get(p1.id);
    const gp2 = room.players.get(p2.id);
    gp1.inventory = ['shield', 'blind'];
    gp1.x = 2;
    gp1.y = 1.05;
    gp1.z = 2;
    gp2.x = 10;
    gp2.y = 1.05;
    gp2.z = 10;
    room.boxes = [{ id: 99, x: 2, z: 2 }];

    (games as any).updateBoxes(room, Date.now());
    assert.equal(room.boxes.length, 1);
    assert.equal(room.boxes[0].id, 99);
    assert.equal(gp1.inventory.length, 2);

    // 道具栏未满的 p2 靠近时正常拾取并移除箱子
    gp2.x = 2;
    gp2.z = 2;
    (games as any).updateBoxes(room, Date.now());
    assert.equal(room.boxes.length, 0);
    assert.equal(gp2.inventory.length, 1);

    games.close();
  });

  it('同一用户同时只能拥有 1 个未结束房间', () => {
    const games = new HallGameRooms(noopLogger);
    const creator = createUser('Spammer');
    const first = games.createRoom(creator, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });

    assert.throws(
      () => games.createRoom(creator, { game: 'lts', maxPlayers: 4, duration: 300, layers: 5 }),
      /USER_ROOM_LIMIT/,
    );

    // 离开第一个房间后可以正常建新房
    const s = connectPlayer(games, first.id, creator);
    s.close();
    const second = games.createRoom(creator, { game: 'lts', maxPlayers: 4, duration: 300, layers: 5 });
    assert.ok(second.id);

    games.close();
  });

  it('涂鸦中途重连与结算期重连在 joined 中带回完整恢复数据，并支持 ping/pong', () => {
    const games = new HallGameRooms(noopLogger);
    const p1 = createUser('ReconnectA');
    const p2 = createUser('ReconnectB');
    const created = games.createRoom(p1, { game: 'graffiti', maxPlayers: 4, duration: 120, layers: 0 });
    games.joinRoom(p2, created.id);
    const s1 = connectPlayer(games, created.id, p1);
    connectPlayer(games, created.id, p2);

    const room = (games as any).rooms.get(created.id);
    (games as any).beginGame(room);

    // ping/pong 检查
    s1.sent.length = 0;
    s1.receive({ type: 'ping' });
    const pong = s1.messages().find((m) => m.type === 'pong');
    assert.ok(pong);
    assert.equal(typeof pong.now, 'number');

    // 涂染地板并移动玩家 1，随后断线重连
    const gp1 = room.players.get(p1.id);
    gp1.x = 4.25;
    gp1.y = 1.05;
    gp1.z = -3.5;
    gp1.yaw = 0.75;
    (games as any).paintFloor(room, Date.now());
    assert.ok(gp1.cells > 0);

    s1.close();
    const s1Re = connectPlayer(games, created.id, p1);
    const joinedPlaying = s1Re.messages().find((m) => m.type === 'joined') as any;
    assert.ok(joinedPlaying);
    assert.equal(typeof joinedPlaying.now, 'number');
    assert.equal(joinedPlaying.selfAlive, true);
    assert.equal(joinedPlaying.selfPos.x, 4.25);
    assert.equal(joinedPlaying.selfPos.z, -3.5);
    assert.ok(Array.isArray(joinedPlaying.paint) && joinedPlaying.paint.length >= gp1.cells);
    assert.equal(joinedPlaying.results, null);

    // 进入结算期后再重连，应带回完整 results 与 resetAt
    (games as any).finishGame(room, Date.now());
    s1Re.close();
    const s1Res = connectPlayer(games, created.id, p1);
    const joinedResults = s1Res.messages().find((m) => m.type === 'joined') as any;
    assert.ok(joinedResults);
    assert.equal(joinedResults.room.phase, 'results');
    assert.ok(joinedResults.results);
    assert.equal(joinedResults.results.game, 'graffiti');
    assert.equal(joinedResults.results.items.length, 2);
    assert.ok(joinedResults.resetAt > 0);

    games.close();
  });
});
