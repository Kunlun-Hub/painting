import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'and888-town-presence-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.NODE_ENV = 'test';

let TownPresence: typeof import('./townPresence.js').TownPresence;
let decodeWsMessage: typeof import('./townPresence.js').decodeWsMessage;
let createSession: typeof import('./session.js').createSession;
let getDb: typeof import('../db.js').getDb;
let closeDb: typeof import('../db.js').closeDb;

class MockSocket extends EventEmitter {
  readyState = 1;
  sent: string[] = [];
  closed = false;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.emit('close');
  }

  terminate(): void {
    this.close();
  }

  receive(payload: unknown): void {
    const raw =
      typeof payload === 'string' || Buffer.isBuffer(payload) || Array.isArray(payload) || payload instanceof ArrayBuffer
        ? payload
        : JSON.stringify(payload);
    this.emit('message', raw);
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

function createActiveUserSession(nickname: string, email: string): { id: number; token: string } {
  const db = getDb();
  const ts = Date.now();
  const res = db
    .prepare(
      `INSERT INTO users (email, password_hash, nickname, role, status, created_at, updated_at)
       VALUES (?, 'hash', ?, 'user', 'active', ?, ?)`,
    )
    .run(email, nickname, ts, ts);
  const id = Number(res.lastInsertRowid);
  const { token } = createSession(id, {});
  return { id, token };
}

function makeRequest(token?: string, ip = '127.0.0.1'): FastifyRequest {
  return {
    ip,
    headers: {},
    cookies: token ? { sid: token } : {},
  } as unknown as FastifyRequest;
}

before(async () => {
  ({ getDb, closeDb } = await import('../db.js'));
  ({ createSession } = await import('./session.js'));
  ({ TownPresence, decodeWsMessage } = await import('./townPresence.js'));
  applyMigrations();
});

after(() => {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('TownPresence 2D 街区实时同场服务', () => {
  it('游客免登录获得只读观光会话，拦截 chat/emote 写指令并限制单 IP 并发', () => {
    const presence = new TownPresence(noopLogger);
    const guestWs = new MockSocket();

    presence.handle(guestWs as unknown as WebSocket, makeRequest(undefined, '10.1.1.1'));
    const joined = guestWs.messages()[0];
    assert.equal(joined.type, 'joined');
    assert.equal(joined.isGuest, true);
    assert.match(String(joined.selfId), /^guest_/);

    guestWs.sent.length = 0;
    guestWs.receive({ type: 'chat', text: '游客尝试发言' });
    guestWs.receive({ type: 'emote', key: 'wave' });
    const errs = guestWs.messages();
    assert.equal(errs.length, 2);
    assert.equal(errs[0].type, 'error');
    assert.equal(errs[0].code, 'AUTH_REQUIRED');
    assert.equal(errs[1].code, 'AUTH_REQUIRED');

    // 单 IP 最多 4 条游客连接，第 5 条拒绝
    const extra: MockSocket[] = [];
    for (let i = 0; i < 3; i += 1) {
      const s = new MockSocket();
      presence.handle(s as unknown as WebSocket, makeRequest(undefined, '10.1.1.1'));
      extra.push(s);
    }
    const fifth = new MockSocket();
    presence.handle(fifth as unknown as WebSocket, makeRequest(undefined, '10.1.1.1'));
    assert.equal(fifth.closed, true);
    assert.equal(fifth.messages()[0].code, 'GUEST_LIMIT');

    presence.close();
  });

  it('登录居民聊天/表情/装扮实时广播给所有人（含观光游客）并复用状态快照', () => {
    const presence = new TownPresence(noopLogger);
    const alice = createActiveUserSession('Alice', 'town-alice@example.com');
    const wsAlice = new MockSocket();
    const wsGuest = new MockSocket();

    presence.handle(wsGuest as unknown as WebSocket, makeRequest(undefined, '10.2.2.2'));
    presence.handle(wsAlice as unknown as WebSocket, makeRequest(alice.token, '10.2.2.3'));
    wsGuest.sent.length = 0;
    wsAlice.sent.length = 0;

    // 聊天广播
    wsAlice.receive({ type: 'chat', text: '大家好！' });
    const guestChat = wsGuest.messages().find((m) => m.type === 'chat');
    assert.equal(guestChat?.text, '大家好！');
    assert.equal(guestChat?.nickname, 'Alice');

    // 装扮同步广播
    wsGuest.sent.length = 0;
    presence.syncUserCosmetics(alice.id, {
      avatarColor: '#38bdf8',
      hat: 'hat_crown',
      title: 'title_curator',
      aura: 'aura_gold',
      outfit: 'outfit_tuxedo',
    });
    const updated = wsGuest.messages().find((m) => m.type === 'avatar_updated') as
      | { player: { hat: string; aura: string } }
      | undefined;
    assert.equal(updated?.player.hat, 'hat_crown');
    assert.equal(updated?.player.aura, 'aura_gold');

    // 单次 JSON.stringify 快照复用
    wsGuest.sent.length = 0;
    wsAlice.sent.length = 0;
    wsAlice.receive({ type: 'state', x: 1320, y: 1030, dir: 'right', moving: true });

    const origStringify = JSON.stringify;
    let calls = 0;
    JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
      calls += 1;
      return origStringify(...args);
    }) as typeof JSON.stringify;
    try {
      (presence as any).broadcastStates();
    } finally {
      JSON.stringify = origStringify;
    }
    assert.equal(calls, 1);
    assert.equal(wsGuest.sent[0], wsAlice.sent[0]);

    presence.close();
  });

  it('同账号重连替换旧连接时，旧连接触发 close 不会误踢新连接', () => {
    const presence = new TownPresence(noopLogger);
    const bob = createActiveUserSession('Bob', 'town-bob@example.com');
    const oldSocket = new MockSocket();
    const newSocket = new MockSocket();

    presence.handle(oldSocket as unknown as WebSocket, makeRequest(bob.token));
    presence.handle(newSocket as unknown as WebSocket, makeRequest(bob.token));

    assert.equal(oldSocket.closed, true);
    assert.equal(newSocket.closed, false);
    assert.equal(presence.getOnlineCount(), 1);

    // 模拟延迟到达的旧连接 close/error 事件
    oldSocket.emit('close');
    oldSocket.emit('error');
    assert.equal(presence.getOnlineCount(), 1);

    // 新连接仍能正常收发 ping/pong
    newSocket.sent.length = 0;
    newSocket.receive({ type: 'ping' });
    assert.equal(newSocket.messages()[0].type, 'pong');
    assert.equal(typeof newSocket.messages()[0].now, 'number');

    presence.close();
  });

  it('兼容 Buffer[] 与 ArrayBuffer 分片消息解码', () => {
    const chunks = [Buffer.from('{"type":'), Buffer.from('"ping"}')];
    assert.deepEqual(decodeWsMessage(chunks), { type: 'ping' });

    const ab = new TextEncoder().encode('{"type":"emote","key":"star"}').buffer;
    assert.deepEqual(decodeWsMessage(ab), { type: 'emote', key: 'star' });
  });

  it('管理员调账通过 notifyWalletUpdated 仅向目标在线居民单播 wallet_updated', () => {
    const presence = new TownPresence(noopLogger);
    const target = createActiveUserSession('TargetUser', 'wallet-target@example.com');
    const bystander = createActiveUserSession('BystanderUser', 'wallet-bystander@example.com');
    const wsTarget = new MockSocket();
    const wsBystander = new MockSocket();
    const wsGuest = new MockSocket();

    presence.handle(wsTarget as unknown as WebSocket, makeRequest(target.token, '10.3.3.1'));
    presence.handle(wsBystander as unknown as WebSocket, makeRequest(bystander.token, '10.3.3.2'));
    presence.handle(wsGuest as unknown as WebSocket, makeRequest(undefined, '10.3.3.3'));
    wsTarget.sent.length = 0;
    wsBystander.sent.length = 0;
    wsGuest.sent.length = 0;

    presence.notifyWalletUpdated(target.id, 600, 500, '活动奖励');

    assert.equal(wsTarget.messages().length, 1);
    assert.deepEqual(wsTarget.messages()[0], {
      type: 'wallet_updated',
      coins: 600,
      delta: 500,
      note: '活动奖励',
    });
    assert.equal(wsBystander.messages().length, 0);
    assert.equal(wsGuest.messages().length, 0);

    // 离线用户调用不报错
    presence.notifyWalletUpdated(999999, 100, 50, '');
    presence.close();
  });

  it('游客与登录用户全员互相可见、同步移动位置，且游客 chat/emote 仍被严格拦截不广播', () => {
    const presence = new TownPresence(noopLogger);
    const resident = createActiveUserSession('ResidentVis', 'vis-res@example.com');
    const wsRes = new MockSocket();
    const wsGuest1 = new MockSocket();
    const wsGuest2 = new MockSocket();

    presence.handle(wsRes as unknown as WebSocket, makeRequest(resident.token, '10.4.4.1'));
    presence.handle(wsGuest1 as unknown as WebSocket, makeRequest(undefined, '10.4.4.2'));
    presence.handle(wsGuest2 as unknown as WebSocket, makeRequest(undefined, '10.4.4.3'));

    // 游客 2 的 joined 快照必须同时包含登录居民与游客 1
    const g2Joined = wsGuest2.messages()[0] as {
      players: Array<{ id: string; isGuest: boolean; nickname: string }>;
      onlineCount: number;
    };
    assert.equal(g2Joined.onlineCount, 3);
    assert.equal(g2Joined.players.length, 2);
    assert.ok(g2Joined.players.some((p) => !p.isGuest && p.nickname === 'ResidentVis'));
    assert.ok(g2Joined.players.some((p) => p.isGuest && /^游客 #\d{4}$/.test(p.nickname)));

    // 登录居民收到两位游客的 join 广播
    const resJoins = wsRes.messages().filter((m) => m.type === 'join') as Array<{
      player: { isGuest: boolean };
    }>;
    assert.equal(resJoins.length, 2);
    assert.ok(resJoins.every((j) => j.player.isGuest === true));

    // 游客 1 发送移动 state，居民与游客 2 都能收到其最新位置
    wsRes.sent.length = 0;
    wsGuest1.sent.length = 0;
    wsGuest2.sent.length = 0;
    wsGuest1.receive({ type: 'state', x: 1360, y: 1040, dir: 'right', moving: true });
    (presence as any).broadcastStates();

    const resStates = wsRes.messages().find((m) => m.type === 'states') as
      | { players: Array<{ id: string; x: number; y: number; isGuest: boolean }> }
      | undefined;
    assert.ok(resStates);
    assert.equal(resStates.players.length, 3);
    assert.ok(resStates.players.some((p) => p.isGuest && p.x === 1360 && p.y === 1040));

    // 游客 1 尝试发 chat / emote：服务端只向该游客返回 AUTH_REQUIRED，绝不向居民或游客 2 广播
    wsRes.sent.length = 0;
    wsGuest1.sent.length = 0;
    wsGuest2.sent.length = 0;
    wsGuest1.receive({ type: 'chat', text: '游客禁止发言' });
    wsGuest1.receive({ type: 'emote', key: 'wave' });
    assert.equal(wsGuest1.messages().filter((m) => m.code === 'AUTH_REQUIRED').length, 2);
    assert.equal(wsRes.messages().length, 0);
    assert.equal(wsGuest2.messages().length, 0);

    // 游客 1 离线，居民与游客 2 收到 leave 广播
    wsGuest1.close();
    assert.ok(wsRes.messages().some((m) => m.type === 'leave'));
    assert.ok(wsGuest2.messages().some((m) => m.type === 'leave'));
    assert.equal(presence.getOnlineCount(), 2);

    presence.close();
  });

  it('骑乘高速载具同步给全街区并按载具移速倍率放宽服务端位移速度校验', () => {
    const presence = new TownPresence(noopLogger);
    const rider = createActiveUserSession('RiderPro', 'rider-pro@example.com');
    const viewer = new MockSocket();
    const wsRider = new MockSocket();

    presence.handle(wsRider as unknown as WebSocket, makeRequest(rider.token, '10.5.5.1'));
    presence.handle(viewer as unknown as WebSocket, makeRequest(undefined, '10.5.5.2'));

    // 同步装备钓获限定服饰 + 星露魔法扫帚（2.25×）
    viewer.sent.length = 0;
    presence.syncUserCosmetics(rider.id, {
      avatarColor: '#8b5cf6',
      hat: null,
      title: null,
      aura: null,
      outfit: null,
      fishingApparel: 'apparel_silk_shawl',
      vehicle: 'vehicle_broom',
    });

    const avatarUpd = viewer.messages().find((m) => m.type === 'avatar_updated') as
      | { player: { fishingApparel: string | null; vehicle: string | null } }
      | undefined;
    assert.equal(avatarUpd?.player.fishingApparel, 'apparel_silk_shawl');
    assert.equal(avatarUpd?.player.vehicle, 'vehicle_broom');

    // 先建立一次状态基线，模拟 50ms 间隔高速位移 180px（步行上限 96px 会被拉回，2.25× 扫帚上限 216px 放行）
    wsRider.receive({ type: 'state', x: 1000, y: 900, dir: 'right', moving: true, teleport: true });
    const clientObj = (presence as any).userClients.get(rider.id);
    clientObj.lastStateAt = Date.now() - 80;
    wsRider.receive({ type: 'state', x: 1180, y: 900, dir: 'right', moving: true });
    assert.equal(clientObj.player.x, 1180);

    // 下车后（vehicle: null）同等瞬移 180px 会被基础速度上限裁剪
    presence.syncUserCosmetics(rider.id, {
      avatarColor: '#8b5cf6',
      hat: null,
      title: null,
      aura: null,
      outfit: null,
      fishingApparel: 'apparel_silk_shawl',
      vehicle: null,
    });
    clientObj.lastStateAt = Date.now() - 80;
    wsRider.receive({ type: 'state', x: 1360, y: 900, dir: 'right', moving: true });
    assert.ok(clientObj.player.x < 1360, `步行不应允许 80ms 位移 180px，实际 x=${clientObj.player.x}`);

    presence.close();
  });
});
