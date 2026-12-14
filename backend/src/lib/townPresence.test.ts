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
});
