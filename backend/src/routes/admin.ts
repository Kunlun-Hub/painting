// 管理员路由：用户审核、状态流转、统计
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getDb } from '../db.js';
import { ApiError, Errors } from '../lib/errors.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf } from '../lib/csrf.js';
import type { Mailer } from '../lib/mailer.js';
import { requireAdmin } from '../lib/session.js';
import { destroyUserSessions } from '../lib/session.js';
import { now, startOfUtcDay } from '../lib/time.js';

type UserStatus = 'pending' | 'active' | 'rejected' | 'banned';

interface UserRow {
  id: number;
  email: string;
  nickname: string;
  role: 'user' | 'admin';
  status: UserStatus;
  review_note: string | null;
  reviewed_by: number | null;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
}

const PAGE_SIZE_MAX = 100;

function parsePage(query: Record<string, unknown>): { page: number; size: number; offset: number } {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawSize = Number.parseInt(String(query.size ?? '20'), 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, PAGE_SIZE_MAX) : 20;
  return { page, size, offset: (page - 1) * size };
}

function parseId(raw: unknown): number {
  const id = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(id) || id <= 0) throw Errors.badRequest('ID 不合法');
  return id;
}

function ipOf(request: FastifyRequest): string {
  return request.ip;
}

/** 读取目标用户并做存在性检查 */
function loadUser(id: number): UserRow {
  const row = getDb()
    .prepare(
      `SELECT id, email, nickname, role, status, review_note, reviewed_by, reviewed_at, created_at, updated_at
         FROM users WHERE id = ?`,
    )
    .get(id) as UserRow | undefined;
  if (!row) throw Errors.notFound('用户不存在');
  return row;
}

/** 状态机：只有允许的来源状态才能流转 */
const TRANSITIONS: Record<string, { from: UserStatus[]; to: UserStatus }> = {
  approve: { from: ['pending'], to: 'active' },
  reject: { from: ['pending'], to: 'rejected' },
  ban: { from: ['active'], to: 'banned' },
  unban: { from: ['banned'], to: 'active' },
};

export async function registerAdminRoutes(app: FastifyInstance, mailer: Mailer): Promise<void> {
  // ---------- 待审核/用户列表 ----------
  app.get('/api/admin/users', async (request, reply) => {
    requireAdmin(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const status = typeof query.status === 'string' ? query.status : undefined;
    const keyword = typeof query.q === 'string' ? query.q.trim() : '';
    const { page, size, offset } = parsePage(query);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (status) {
      if (!['pending', 'active', 'rejected', 'banned'].includes(status)) {
        throw Errors.badRequest('状态不合法');
      }
      conditions.push('status = ?');
      params.push(status);
    }
    if (keyword) {
      conditions.push('(email LIKE ? OR nickname LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    // 待审核按申请时间正序（先进先审），其余按最新
    const order = status === 'pending' ? 'ORDER BY created_at ASC, id ASC' : 'ORDER BY created_at DESC, id DESC';

    const db = getDb();
    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM users ${where}`).get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT id, email, nickname, role, status, review_note, reviewed_by, reviewed_at, created_at, updated_at
           FROM users ${where} ${order} LIMIT ? OFFSET ?`,
      )
      .all(...params, size, offset) as UserRow[];

    return reply.send({
      ok: true,
      page,
      size,
      total,
      items: rows.map((row) => ({
        ...row,
        created_at: row.created_at,
        reviewed_at: row.reviewed_at,
      })),
    });
  });

  // ---------- 审核通过 ----------
  app.post('/api/admin/users/:id/approve', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null;

    const target = loadUser(id);
    if (target.id === admin.id) throw Errors.conflict('不能审核自己', 'INVALID_TRANSITION');
    if (target.role === 'admin') throw Errors.conflict('不能审核管理员账号', 'INVALID_TRANSITION');

    const rule = TRANSITIONS.approve;
    if (!rule.from.includes(target.status)) {
      writeAudit({
        actorId: admin.id,
        action: 'admin.user.approve.invalid',
        targetType: 'user',
        targetId: id,
        detail: { from: target.status },
        ip: ipOf(request),
      });
      throw Errors.conflict(`当前状态为 ${target.status}，不能通过审核`, 'INVALID_TRANSITION');
    }

    const ts = now();
    getDb()
      .prepare(
        `UPDATE users
            SET status = 'active', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(note, admin.id, ts, ts, id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.user.approve',
      targetType: 'user',
      targetId: id,
      detail: { note },
      ip: ipOf(request),
    });

    // 审核通过通知（失败不影响主流程）
    try {
      await mailer.send({
        to: target.email,
        subject: '【渲 · AND888】账号审核已通过',
        text: `${target.nickname} 你好：\n\n你的账号已通过审核，现在可以登录并浏览作品墙。\n登录地址：https://and888.cn/login`,
      });
    } catch (error) {
      request.log.warn({ err: error }, '审核通过通知邮件发送失败');
    }

    return reply.send({ ok: true, status: 'active' });
  });

  // ---------- 拒绝 ----------
  app.post('/api/admin/users/:id/reject', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const note = typeof body.note === 'string' ? body.note.trim() : '';

    if (note.length < 5 || note.length > 200) {
      throw Errors.badRequest('拒绝原因需 5-200 个字符');
    }

    const target = loadUser(id);
    if (target.id === admin.id) throw Errors.conflict('不能审核自己', 'INVALID_TRANSITION');

    const rule = TRANSITIONS.reject;
    if (!rule.from.includes(target.status)) {
      writeAudit({
        actorId: admin.id,
        action: 'admin.user.reject.invalid',
        targetType: 'user',
        targetId: id,
        detail: { from: target.status },
        ip: ipOf(request),
      });
      throw Errors.conflict(`当前状态为 ${target.status}，不能拒绝`, 'INVALID_TRANSITION');
    }

    const ts = now();
    getDb()
      .prepare(
        `UPDATE users
            SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(note, admin.id, ts, ts, id);

    // 审核拒绝立即踢下线，避免 pending 期间建立的会话继续创作/上传
    destroyUserSessions(id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.user.reject',
      targetType: 'user',
      targetId: id,
      detail: { note },
      ip: ipOf(request),
    });

    return reply.send({ ok: true, status: 'rejected' });
  });

  // ---------- 封禁 ----------
  app.post('/api/admin/users/:id/ban', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const note = typeof body.note === 'string' ? body.note.trim() : '';

    if (note.length < 5 || note.length > 200) {
      throw Errors.badRequest('封禁原因需 5-200 个字符');
    }

    const target = loadUser(id);
    if (target.id === admin.id) throw Errors.conflict('不能封禁自己', 'INVALID_TRANSITION');

    // 保护最后一个管理员，防止后台锁死
    if (target.role === 'admin') {
      const adminCount = (
        getDb().prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active'").get() as {
          c: number;
        }
      ).c;
      if (adminCount <= 1) throw Errors.conflict('不能封禁最后一个管理员', 'INVALID_TRANSITION');
    }

    const rule = TRANSITIONS.ban;
    if (!rule.from.includes(target.status)) {
      writeAudit({
        actorId: admin.id,
        action: 'admin.user.ban.invalid',
        targetType: 'user',
        targetId: id,
        detail: { from: target.status },
        ip: ipOf(request),
      });
      throw Errors.conflict(`当前状态为 ${target.status}，不能封禁`, 'INVALID_TRANSITION');
    }

    const ts = now();
    getDb()
      .prepare(
        `UPDATE users
            SET status = 'banned', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(note, admin.id, ts, ts, id);

    // 封禁立即踢下线
    destroyUserSessions(id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.user.ban',
      targetType: 'user',
      targetId: id,
      detail: { note },
      ip: ipOf(request),
    });

    return reply.send({ ok: true, status: 'banned' });
  });

  // ---------- 解封 ----------
  app.post('/api/admin/users/:id/unban', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);

    const target = loadUser(id);
    const rule = TRANSITIONS.unban;
    if (!rule.from.includes(target.status)) {
      writeAudit({
        actorId: admin.id,
        action: 'admin.user.unban.invalid',
        targetType: 'user',
        targetId: id,
        detail: { from: target.status },
        ip: ipOf(request),
      });
      throw Errors.conflict(`当前状态为 ${target.status}，不能解封`, 'INVALID_TRANSITION');
    }

    const ts = now();
    getDb()
      .prepare("UPDATE users SET status = 'active', review_note = NULL, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
      .run(admin.id, ts, ts, id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.user.unban',
      targetType: 'user',
      targetId: id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, status: 'active' });
  });

  // ---------- 统计 ----------
  app.get('/api/admin/stats', async (request, reply) => {
    requireAdmin(request);
    const db = getDb();
    const dayStart = startOfUtcDay();

    const pending = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE status = 'pending'").get() as { c: number }).c;
    const users = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    const artworks = (
      db.prepare("SELECT COUNT(*) AS c FROM artworks WHERE status != 'removed'").get() as { c: number }
    ).c;
    const today = (
      db.prepare('SELECT COUNT(*) AS c FROM users WHERE created_at >= ?').get(dayStart) as { c: number }
    ).c;

    return reply.send({ ok: true, pending, users, artworks, today });
  });

  // ---------- 作品管理：列表 ----------
  app.get('/api/admin/artworks', async (request, reply) => {
    requireAdmin(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const { page, size, offset } = parsePage(query);
    const status = typeof query.status === 'string' ? query.status : '';
    const keyword = typeof query.q === 'string' ? query.q.trim() : '';

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status) {
      if (!['draft', 'published', 'removed'].includes(status)) {
        throw Errors.badRequest('状态不合法');
      }
      conditions.push('a.status = ?');
      params.push(status);
    }
    if (keyword) {
      conditions.push('a.title LIKE ?');
      params.push(`%${keyword}%`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const db = getDb();
    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM artworks a ${where}`).get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT a.id, a.title, a.status, a.user_id, a.created_at, a.updated_at,
                COALESCE(a.in_zoo, 1) AS in_zoo,
                COALESCE(a.zoo_blocked, 0) AS zoo_blocked,
                u.nickname AS author, u.email AS author_email
           FROM artworks a LEFT JOIN users u ON u.id = a.user_id
           ${where}
          ORDER BY a.updated_at DESC, a.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(...params, size, offset);

    return reply.send({ ok: true, page, size, total, items: rows });
  });

  // ---------- 作品管理：下架 ----------
  app.post('/api/admin/artworks/:id/remove', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null;

    const artwork = getDb()
      .prepare('SELECT id, status, user_id, removed_by_admin FROM artworks WHERE id = ?')
      .get(id) as
      | {
          id: number;
          status: 'draft' | 'published' | 'removed';
          user_id: number;
          removed_by_admin: number;
        }
      | undefined;
    if (!artwork) throw Errors.notFound('作品不存在');
    // 已由管理员下架：幂等返回；作者先自行下架的，管理员仍可补打标记
    if (artwork.status === 'removed' && artwork.removed_by_admin === 1) {
      return reply.send({ ok: true, status: 'removed' });
    }

    getDb()
      .prepare("UPDATE artworks SET status = 'removed', removed_by_admin = 1, updated_at = ? WHERE id = ?")
      .run(now(), id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.artwork.remove',
      targetType: 'artwork',
      targetId: id,
      detail: { note, author_id: artwork.user_id, from: artwork.status },
      ip: ipOf(request),
    });

    return reply.send({ ok: true, status: 'removed' });
  });

  // ---------- 作品管理：恢复 ----------
  app.post('/api/admin/artworks/:id/restore', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);

    const artwork = getDb()
      .prepare('SELECT id, status, image_path FROM artworks WHERE id = ?')
      .get(id) as { id: number; status: 'draft' | 'published' | 'removed'; image_path: string | null } | undefined;
    if (!artwork) throw Errors.notFound('作品不存在');
    if (artwork.status !== 'removed') {
      throw Errors.conflict('只有已下架作品可以恢复', 'INVALID_TRANSITION');
    }
    if (!artwork.image_path) {
      throw Errors.badRequest('作品没有图片，无法恢复发布', 'NO_IMAGE');
    }

    getDb()
      .prepare("UPDATE artworks SET status = 'published', removed_by_admin = 0, updated_at = ? WHERE id = ?")
      .run(now(), id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.artwork.restore',
      targetType: 'artwork',
      targetId: id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, status: 'published' });
  });

  // ---------- 作品管理：补生成动物园图 ----------
  // 用于迁移后为历史作品补图。只写 zoo_image_path，不动其他字段。
  app.post('/api/admin/artworks/:id/zoo-image', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parseId((request.params as Record<string, unknown>).id);

    const body = (request.body ?? {}) as Record<string, unknown>;
    const raw = typeof body.image_base64 === 'string' ? body.image_base64 : '';
    if (!raw) throw Errors.badRequest('缺少图片数据');

    const row = getDb().prepare('SELECT id, image_path FROM artworks WHERE id = ?').get(id) as
      | { id: number; image_path: string | null }
      | undefined;
    if (!row) throw Errors.notFound('作品不存在');
    if (!row.image_path) throw Errors.badRequest('作品没有原图，无法生成动物园图');

    const comma = raw.indexOf(',');
    const b64 = raw.startsWith('data:') ? raw.slice(comma + 1) : raw;
    let buffer: Buffer;
    try {
      buffer = Buffer.from(b64, 'base64');
    } catch {
      throw Errors.badRequest('图片数据不合法');
    }
    if (buffer.length === 0) throw Errors.badRequest('图片为空');

    const zooPath = row.image_path.replace(/\.png$/, '-zoo.webp');
    try {
      const sharpMod = (await import('sharp')).default;
      await sharpMod(buffer)
        .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82, alphaQuality: 90 })
        .toFile(zooPath);
    } catch (error) {
      request.log.warn({ err: error }, '生成动物园图失败');
      throw Errors.badRequest('图片处理失败');
    }

    getDb().prepare('UPDATE artworks SET zoo_image_path = ?, updated_at = ? WHERE id = ?').run(zooPath, now(), id);

    writeAudit({
      actorId: admin.id,
      action: 'admin.artwork.zoo_image',
      targetType: 'artwork',
      targetId: id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, id });
  });

  // ---------- 审计日志 ----------
  app.get('/api/admin/logs', async (request, reply) => {
    requireAdmin(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const { page, size, offset } = parsePage(query);
    const action = typeof query.action === 'string' ? query.action.trim() : '';
    const actorId = Number.parseInt(String(query.actor_id ?? ''), 10);

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (action) {
      conditions.push('a.action LIKE ?');
      params.push(`%${action}%`);
    }
    if (Number.isFinite(actorId) && actorId > 0) {
      conditions.push('a.actor_id = ?');
      params.push(actorId);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const db = getDb();
    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM audit_logs a ${where}`).get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT a.id, a.actor_id, u.nickname AS actor_nickname, a.action, a.target_type, a.target_id,
                a.detail, a.ip, a.created_at
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_id
           ${where}
          ORDER BY a.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(...params, size, offset);

    return reply.send({ ok: true, page, size, total, items: rows });
  });
}

// 未使用的导入守卫（保持显式导出便于后续扩展）
export type { UserRow };
export { ApiError };
