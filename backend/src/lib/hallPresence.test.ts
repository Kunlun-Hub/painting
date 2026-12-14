import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'and888-presence-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.NODE_ENV = 'test';

type HallPresenceCtor = typeof import('./hallPresence.js').HallPresence;
type CreateSessionFn = typeof import('./session.js').createSession;
type GetDbFn = typeof import('../db.js').getDb;
type CloseDbFn = typeof import('../db.js').closeDb;

let HallPresence: HallPresenceCtor;
let createSession: CreateSessionFn;
let getDb: GetDbFn;
let closeDb: CloseDbFn;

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

function makeRequest(token: string): FastifyRequest {
  return {
    headers: {},
    cookies: { sid: token },
  } as unknown as FastifyRequest;
}

before(async () => {
  ({ getDb, closeDb } = await import('../db.js'));
  ({ createSession } = await import('./session.js'));
  ({ HallPresence } = await import('./hallPresence.js'));
  applyMigrations();
});

after(() => {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('HallPresence 广播优化与心跳', () => {
  it('单人在厅时不广播 states，且静止不空转', () => {
    const presence = new HallPresence(noopLogger);
    const alice = createActiveUserSession('Alice', 'alice-p1@example.com');
    const ws = new MockSocket();

    presence.handle(ws as unknown as WebSocket, makeRequest(alice.token));
    ws.receive({ type: 'hello', hall: 'public' });
    ws.receive({ type: 'state', x: 1, y: 0, z: 2, yaw: 0.5, moving: true, airborne: false });

    (presence as any).broadcastStates();
    const statesMsgs = ws.messages().filter((m) => m.type === 'states');
    assert.equal(statesMsgs.length, 0);

    presence.close();
  });

  it('多人同场仅在状态变化时广播一次且复用同一序列化快照，静止后不再重复广播', () => {
    const presence = new HallPresence(noopLogger);
    const u1 = createActiveUserSession('P1', 'p1@example.com');
    const u2 = createActiveUserSession('P2', 'p2@example.com');
    const s1 = new MockSocket();
    const s2 = new MockSocket();

    presence.handle(s1 as unknown as WebSocket, makeRequest(u1.token));
    s1.receive({ type: 'hello', hall: 'public' });
    presence.handle(s2 as unknown as WebSocket, makeRequest(u2.token));
    s2.receive({ type: 'hello', hall: 'public' });

    // 进场后有一次 dirty 同步
    (presence as any).broadcastStates();
    assert.equal(
      s1.messages().filter((m) => m.type === 'states').length,
      1,
    );
    assert.equal(
      s2.messages().filter((m) => m.type === 'states').length,
      1,
    );

    // 无人移动再次 tick 不再广播
    s1.sent.length = 0;
    s2.sent.length = 0;
    (presence as any).broadcastStates();
    assert.equal(s1.sent.length, 0);
    assert.equal(s2.sent.length, 0);

    // 上报相同坐标仍视为未变化，不触发广播
    s1.receive({ type: 'state', x: 0, y: 0, z: 0, yaw: 0, moving: false, airborne: false });
    (presence as any).broadcastStates();
    assert.equal(s1.sent.length, 0);
    assert.equal(s2.sent.length, 0);

    // 玩家 1 移动后触发一次广播，且 s1 / s2 收到完全一致的序列化快照字符串
    const clients = (presence as any).clients as Map<string, { lastStateAt: number }>;
    for (const c of clients.values()) c.lastStateAt = 0;
    s1.receive({ type: 'state', x: 3.5, y: 0, z: -2, yaw: 1.2, moving: true, airborne: false });

    const origStringify = JSON.stringify;
    let stringifyCalls = 0;
    JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
      stringifyCalls += 1;
      return origStringify(...args);
    }) as typeof JSON.stringify;
    try {
      (presence as any).broadcastStates();
    } finally {
      JSON.stringify = origStringify;
    }

    assert.equal(stringifyCalls, 1);
    assert.equal(s1.sent.length, 1);
    assert.equal(s2.sent.length, 1);
    assert.equal(s1.sent[0], s2.sent[0]);

    const parsed = JSON.parse(s2.sent[0]) as { type: string; players: Array<{ nickname: string; x: number }> };
    assert.equal(parsed.type, 'states');
    assert.equal(parsed.players.length, 2);
    assert.equal(parsed.players.find((p) => p.nickname === 'P1')?.x, 3.5);

    // 下一 tick 无新变动则清零不再发
    s1.sent.length = 0;
    s2.sent.length = 0;
    (presence as any).broadcastStates();
    assert.equal(s1.sent.length, 0);
    assert.equal(s2.sent.length, 0);

    presence.close();
  });

  it('响应 ping 并返回 pong 与时间戳', () => {
    const presence = new HallPresence(noopLogger);
    const u = createActiveUserSession('PingUser', 'ping@example.com');
    const ws = new MockSocket();

    presence.handle(ws as unknown as WebSocket, makeRequest(u.token));
    ws.receive({ type: 'hello', hall: 'public' });
    ws.sent.length = 0;

    ws.receive({ type: 'ping' });
    const msgs = ws.messages();
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].type, 'pong');
    assert.equal(typeof msgs[0].now, 'number');

    presence.close();
  });
});
