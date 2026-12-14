// 2D 像素艺术街区社区全栈路由：公开观光、钱包/打卡/打工/装扮/广告牌申请/公告/点歌、管理后台审核直投
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { IMAGE_MAX_BYTES, UPLOADS_DIR } from '../config.js';
import { getDb, type Db } from '../db.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf } from '../lib/csrf.js';
import { ApiError, Errors } from '../lib/errors.js';
import { consume } from '../lib/rateLimit.js';
import { currentUser, requireActive, requireAdmin } from '../lib/session.js';
import { days, hours, minutes, now } from '../lib/time.js';
import {
  beijingDayKey,
  ensureTownSlots,
  TOWN_AVATAR_COLORS,
  TOWN_COSMETIC_MAP,
  TOWN_COSMETICS,
  TOWN_DAILY_WORK_LIMIT,
  TOWN_INITIAL_COINS,
  TOWN_JOB_MAP,
  TOWN_JOBS,
  TOWN_NOTICE_COLORS,
  TOWN_TRACK_MAP,
  TOWN_TRACKS,
  TOWN_WORLD,
} from '../lib/townCatalog.js';
import { TownPresence } from '../lib/townPresence.js';

const TOWN_SHARP_OPTIONS = {
  limitInputPixels: 16_777_216,
  sequentialRead: true,
} as const;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

interface SlotRow {
  id: string;
  name: string;
  zone: string;
  tier: string;
  x: number;
  y: number;
  w: number;
  h: number;
  price_coins: number;
  duration_days: number;
  sort_order: number;
}

interface OrderRow {
  id: number;
  slot_id: string;
  user_id: number | null;
  source: 'admin_direct' | 'user_apply';
  content_type: 'custom' | 'artwork';
  artwork_id: number | null;
  title: string;
  subtitle: string;
  badge: string;
  bg_color: string;
  accent_color: string;
  image_path: string | null;
  link_url: string | null;
  cost_coins: number;
  status: 'pending' | 'active' | 'rejected' | 'expired' | 'removed';
  review_note: string | null;
  starts_at: number | null;
  ends_at: number | null;
  impressions: number;
  clicks: number;
  created_at: number;
  updated_at: number;
  owner_nickname?: string | null;
  slot_name?: string | null;
}

interface WalletRow {
  user_id: number;
  coins: number;
  total_earned: number;
  checkin_streak: number;
  last_checkin_day: string | null;
  equipped_hat: string | null;
  equipped_title: string | null;
  equipped_aura: string | null;
  equipped_outfit: string | null;
  avatar_color: string;
  updated_at: number;
}

interface NoticeRow {
  id: number;
  user_id: number;
  nickname: string;
  content: string;
  color: string;
  pinned: number;
  created_at: number;
}

interface JukeboxRow {
  id: number;
  user_id: number;
  nickname: string;
  track_id: string;
  track_title: string;
  message: string;
  cost_coins: number;
  starts_at: number;
  ends_at: number;
  created_at: number;
}

interface AdminWalletJoinRow {
  user_id: number;
  nickname: string;
  email: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'rejected' | 'banned';
  wallet_user_id: number | null;
  coins: number | null;
  total_earned: number | null;
  checkin_streak: number | null;
  updated_at: number | null;
}

interface TownLedgerRow {
  id: number;
  delta: number;
  balance_after: number;
  reason: string;
  ref_id: string | null;
  created_at: number;
}

const ADMIN_WALLET_DELTA_LIMIT = 1_000_000;
const ADMIN_WALLET_PAGE_MAX = 50;
const ADMIN_LEDGER_LIMIT_MAX = 100;

function serializeAdminWallet(row: AdminWalletJoinRow) {
  const initialized = row.wallet_user_id != null;
  return {
    user_id: row.user_id,
    nickname: row.nickname,
    email: row.email,
    role: row.role,
    status: row.status,
    coins: initialized ? (row.coins ?? TOWN_INITIAL_COINS) : TOWN_INITIAL_COINS,
    total_earned: initialized ? (row.total_earned ?? TOWN_INITIAL_COINS) : TOWN_INITIAL_COINS,
    checkin_streak: row.checkin_streak ?? 0,
    updated_at: row.updated_at ?? null,
    wallet_initialized: initialized,
  };
}

function parsePositiveInt(value: unknown, label = 'ID'): number {
  const num = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(num) || num <= 0) {
    throw Errors.badRequest(`无效的${label}`, 'INVALID_ID');
  }
  return num;
}

function hasControlOrSpace(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 32 || code === 127) return true;
  }
  return false;
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  let normalized = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    normalized += code < 32 || code === 127 ? ' ' : raw[i];
  }
  const stripped = normalized.replace(/\s+/g, ' ').trim();
  return Array.from(stripped).slice(0, maxLen).join('');
}

function parseHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim();
  }
  return fallback;
}

/** 严格校验外链：仅允许空、站内单斜杠路径 `/` 或合法 `http://`/`https://` */
export function validateTownLinkUrl(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw Errors.badRequest('链接格式不正确', 'INVALID_LINK_URL');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 300) {
    throw Errors.badRequest('链接长度不能超过 300 字符', 'INVALID_LINK_URL');
  }
  if (hasControlOrSpace(trimmed)) {
    throw Errors.badRequest('链接包含非法字符', 'INVALID_LINK_URL');
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) {
      throw Errors.badRequest('站内链接不能以 // 开头', 'INVALID_LINK_URL');
    }
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw Errors.badRequest('仅支持 http://、https:// 或站内 / 路径', 'INVALID_LINK_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Errors.badRequest('仅支持 http://、https:// 或站内 / 路径', 'INVALID_LINK_URL');
  }
  return parsed.toString();
}

function resolveSafeUploadPath(relPath: string): string | null {
  const root = path.resolve(UPLOADS_DIR);
  const full = path.resolve(root, relPath);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

function contentTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return 'image/webp';
}

async function saveBillboardImage(imageBase64: string): Promise<string> {
  const trimmed = imageBase64.trim();
  const comma = trimmed.indexOf(',');
  const raw = trimmed.startsWith('data:') ? trimmed.slice(comma + 1) : trimmed;

  let inputBuffer: Buffer;
  try {
    inputBuffer = Buffer.from(raw, 'base64');
  } catch {
    throw Errors.badRequest('图片数据不合法', 'INVALID_IMAGE');
  }
  if (inputBuffer.length === 0) {
    throw Errors.badRequest('图片内容为空', 'INVALID_IMAGE');
  }
  if (inputBuffer.length > IMAGE_MAX_BYTES) {
    throw Errors.badRequest('图片体积不能超过 5MB', 'IMAGE_TOO_LARGE');
  }

  let webpBuffer: Buffer;
  try {
    webpBuffer = await sharp(inputBuffer, TOWN_SHARP_OPTIONS)
      .rotate()
      .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();
  } catch {
    throw Errors.badRequest('无法解析图片，请上传 PNG/JPG/WebP 格式且像素不超过 1600 万', 'INVALID_IMAGE');
  }

  const dir = path.join(UPLOADS_DIR, 'town');
  await fs.promises.mkdir(dir, { recursive: true });
  const filename = `${crypto.randomUUID()}.webp`;
  const relPath = path.join('town', filename);
  await fs.promises.writeFile(path.join(UPLOADS_DIR, relPath), webpBuffer);
  return relPath;
}

async function sendAsyncCachedFile(
  request: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  cacheControl: string,
): Promise<FastifyReply> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    throw Errors.notFound('广告图片不存在');
  }
  if (!stat.isFile()) {
    throw Errors.notFound('广告图片不存在');
  }

  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  reply.header('Cache-Control', cacheControl);
  reply.header('Content-Type', contentTypeForPath(filePath));
  reply.header('ETag', etag);

  const ifNoneMatch = request.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string') {
    const matched = ifNoneMatch
      .split(',')
      .some((item) => item.trim() === etag || item.trim() === '*');
    if (matched) return reply.status(304).send();
  }

  return reply.send(fs.createReadStream(filePath));
}

function expireBillboards(db: Db, ts = now()): void {
  db.prepare(
    `UPDATE town_billboard_orders
        SET status = 'expired', updated_at = ?
      WHERE status = 'active'
        AND ends_at IS NOT NULL
        AND ends_at <= ?`,
  ).run(ts, ts);
}

function ensureWallet(db: Db, userId: number, ts = now()): WalletRow {
  const existing = db
    .prepare('SELECT * FROM town_wallets WHERE user_id = ?')
    .get(userId) as WalletRow | undefined;
  if (existing) return existing;

  const insertRes = db
    .prepare(
      `INSERT OR IGNORE INTO town_wallets
         (user_id, coins, total_earned, checkin_streak, last_checkin_day, avatar_color, updated_at)
       VALUES (?, ?, ?, 0, NULL, ?, ?)`,
    )
    .run(
      userId,
      TOWN_INITIAL_COINS,
      TOWN_INITIAL_COINS,
      TOWN_AVATAR_COLORS[userId % TOWN_AVATAR_COLORS.length],
      ts,
    );

  if (insertRes.changes > 0) {
    db.prepare(
      `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
       VALUES (?, ?, ?, 'welcome_bonus', NULL, ?)`,
    ).run(userId, TOWN_INITIAL_COINS, TOWN_INITIAL_COINS, ts);
  }

  return db.prepare('SELECT * FROM town_wallets WHERE user_id = ?').get(userId) as WalletRow;
}

function serializeOrder(order: OrderRow) {
  const hasImage = Boolean(order.image_path) || order.content_type === 'artwork';
  return {
    id: order.id,
    slot_id: order.slot_id,
    slot_name: order.slot_name ?? undefined,
    user_id: order.user_id,
    owner_nickname: order.owner_nickname ?? null,
    source: order.source,
    content_type: order.content_type,
    artwork_id: order.artwork_id,
    title: order.title,
    subtitle: order.subtitle,
    badge: order.badge,
    bg_color: order.bg_color,
    accent_color: order.accent_color,
    image_url: hasImage
      ? `/api/town/billboards/orders/${order.id}/image?v=${order.updated_at}`
      : null,
    link_url: order.link_url,
    cost_coins: order.cost_coins,
    status: order.status,
    review_note: order.review_note,
    starts_at: order.starts_at,
    ends_at: order.ends_at,
    impressions: order.impressions,
    clicks: order.clicks,
    created_at: order.created_at,
    updated_at: order.updated_at,
  };
}

function loadSlotsWithActiveOrders(db: Db) {
  const slots = db
    .prepare('SELECT * FROM town_billboard_slots ORDER BY sort_order ASC')
    .all() as SlotRow[];

  const activeOrders = db
    .prepare(
      `SELECT o.*, u.nickname AS owner_nickname
         FROM town_billboard_orders o
         LEFT JOIN users u ON u.id = o.user_id
        WHERE o.status = 'active'
        ORDER BY o.updated_at DESC, o.id DESC`,
    )
    .all() as OrderRow[];

  const bySlot = new Map<string, OrderRow>();
  for (const order of activeOrders) {
    if (!bySlot.has(order.slot_id)) bySlot.set(order.slot_id, order);
  }

  return slots.map((slot) => {
    const active = bySlot.get(slot.id);
    return {
      ...slot,
      order: active ? serializeOrder(active) : null,
    };
  });
}

export async function registerTownRoutes(app: FastifyInstance): Promise<void> {
  const presence = new TownPresence(app.log);
  app.addHook('onClose', async () => {
    presence.close();
  });

  // 启动时确保 18 块广告位存在（若数据库尚未完成迁移则跳过，首次请求再初始化）
  try {
    ensureTownSlots(getDb());
  } catch {
    // 测试环境或首次启动前尚未建表时忽略
  }

  // ---------- WebSocket 实时同场 ----------
  app.get('/api/town/ws', { websocket: true }, (socket, request) => {
    presence.handle(socket, request);
  });

  // ---------- 公开接口：街区初始化快照（游客免登录可用） ----------
  app.get('/api/town/bootstrap', async (_request, reply) => {
    const db = getDb();
    const ts = now();
    ensureTownSlots(db);
    expireBillboards(db, ts);

    const slots = loadSlotsWithActiveOrders(db);

    const jukeboxRows = db
      .prepare(
        `SELECT * FROM town_jukebox
          WHERE ends_at > ?
          ORDER BY starts_at ASC, id ASC
          LIMIT 10`,
      )
      .all(ts) as JukeboxRow[];

    const currentTrack =
      jukeboxRows.find((r) => r.starts_at <= ts && r.ends_at > ts) ?? jukeboxRows[0] ?? null;
    const queue = jukeboxRows.filter((r) => !currentTrack || r.id !== currentTrack.id);

    const notices = db
      .prepare(
        `SELECT id, user_id, nickname, content, color, pinned, created_at
           FROM town_notices
          ORDER BY pinned DESC, created_at DESC, id DESC
          LIMIT 30`,
      )
      .all() as NoticeRow[];

    return reply.send({
      ok: true,
      serverTime: ts,
      world: TOWN_WORLD,
      onlineCount: presence.getOnlineCount(),
      slots,
      jukebox: {
        current: currentTrack,
        queue,
      },
      notices,
      jobs: TOWN_JOBS,
      cosmetics: TOWN_COSMETICS,
      tracks: TOWN_TRACKS,
      avatarColors: TOWN_AVATAR_COLORS,
      dailyWorkLimit: TOWN_DAILY_WORK_LIMIT,
    });
  });

  // ---------- 公开接口：安全输出生效中广告订单图片 ----------
  app.get('/api/town/billboards/orders/:id/image', async (request, reply) => {
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '订单ID');
    const db = getDb();
    const ts = now();

    const order = db
      .prepare(
        `SELECT id, content_type, artwork_id, image_path, status, ends_at
           FROM town_billboard_orders
          WHERE id = ?`,
      )
      .get(id) as
      | {
          id: number;
          content_type: 'custom' | 'artwork';
          artwork_id: number | null;
          image_path: string | null;
          status: string;
          ends_at: number | null;
        }
      | undefined;

    if (!order) throw Errors.notFound('广告订单不存在');

    const user = currentUser(request);
    const isAdmin = user?.role === 'admin' && user.status === 'active';
    const isActiveOrder =
      order.status === 'active' && (order.ends_at == null || order.ends_at > ts);

    if (!isActiveOrder && !isAdmin) {
      throw Errors.notFound('广告未上架或已过期');
    }

    let filePath: string | null = null;
    if (order.content_type === 'artwork') {
      if (!order.artwork_id) throw Errors.notFound('关联作品不存在');
      const artwork = db
        .prepare(
          `SELECT a.image_path, a.thumb_path, a.status AS artwork_status, u.status AS user_status
             FROM artworks a
             JOIN users u ON u.id = a.user_id
            WHERE a.id = ?`,
        )
        .get(order.artwork_id) as
        | {
            image_path: string | null;
            thumb_path: string | null;
            artwork_status: string;
            user_status: string;
          }
        | undefined;
      if (
        !artwork ||
        artwork.artwork_status !== 'published' ||
        artwork.user_status !== 'active' ||
        (!artwork.thumb_path && !artwork.image_path)
      ) {
        throw Errors.notFound('关联作品不可访问');
      }
      const chosen = artwork.thumb_path || artwork.image_path;
      if (chosen) filePath = resolveSafeUploadPath(chosen);
    } else if (order.image_path) {
      filePath = resolveSafeUploadPath(order.image_path);
    }

    if (!filePath) throw Errors.notFound('该广告未配置图片');

    const cacheControl = isActiveOrder ? 'public, max-age=300' : 'private, no-store';
    return sendAsyncCachedFile(request, reply, filePath, cacheControl);
  });

  // ---------- 公开接口：广告牌曝光上报（IP+点位限流防刷） ----------
  app.post('/api/town/billboards/:slotId/impression', async (request, reply) => {
    const slotId = String((request.params as Record<string, unknown>).slotId ?? '').trim();
    const db = getDb();
    ensureTownSlots(db);

    const slot = db.prepare('SELECT id FROM town_billboard_slots WHERE id = ?').get(slotId);
    if (!slot) throw Errors.notFound('广告位不存在');

    const ip = request.ip || 'unknown';
    if (!consume(`town:imp:${ip}:${slotId}`, 1, minutes(5))) {
      return reply.send({ ok: true, counted: false });
    }

    const ts = now();
    const res = db
      .prepare(
        `UPDATE town_billboard_orders
            SET impressions = impressions + 1
          WHERE slot_id = ?
            AND status = 'active'
            AND (ends_at IS NULL OR ends_at > ?)`,
      )
      .run(slotId, ts);

    return reply.send({ ok: true, counted: res.changes > 0 });
  });

  // ---------- 公开接口：广告牌点击上报（IP+点位限流防刷） ----------
  app.post('/api/town/billboards/:slotId/click', async (request, reply) => {
    const slotId = String((request.params as Record<string, unknown>).slotId ?? '').trim();
    const db = getDb();
    ensureTownSlots(db);

    const slot = db.prepare('SELECT id FROM town_billboard_slots WHERE id = ?').get(slotId);
    if (!slot) throw Errors.notFound('广告位不存在');

    const ip = request.ip || 'unknown';
    if (!consume(`town:clk:${ip}:${slotId}`, 3, minutes(5))) {
      return reply.send({ ok: true, counted: false });
    }

    const ts = now();
    const res = db
      .prepare(
        `UPDATE town_billboard_orders
            SET clicks = clicks + 1
          WHERE slot_id = ?
            AND status = 'active'
            AND (ends_at IS NULL OR ends_at > ?)`,
      )
      .run(slotId, ts);

    return reply.send({ ok: true, counted: res.changes > 0 });
  });

  // ---------- 已登录接口：个人街区资产与状态 ----------
  app.get('/api/town/me', async (request, reply) => {
    const user = requireActive(request);
    const db = getDb();
    const ts = now();
    ensureTownSlots(db);
    expireBillboards(db, ts);

    const wallet = ensureWallet(db, user.id, ts);
    const today = beijingDayKey(ts);
    const yesterday = beijingDayKey(ts, -1);
    const checkedInToday = wallet.last_checkin_day === today;
    const previewStreak =
      wallet.last_checkin_day === today
        ? wallet.checkin_streak
        : wallet.last_checkin_day === yesterday
          ? wallet.checkin_streak + 1
          : 1;
    const nextCheckinReward = Math.min(120, 50 + previewStreak * 10);

    const workCountRow = db
      .prepare('SELECT COUNT(*) AS c FROM town_work_logs WHERE user_id = ? AND day_key = ?')
      .get(user.id, today) as { c: number };

    const jobLastRows = db
      .prepare(
        `SELECT job_key, MAX(created_at) AS last_at
           FROM town_work_logs
          WHERE user_id = ?
          GROUP BY job_key`,
      )
      .all(user.id) as Array<{ job_key: string; last_at: number }>;

    const lastMap = new Map(jobLastRows.map((r) => [r.job_key, r.last_at]));
    const jobCooldowns: Record<string, number> = {};
    for (const job of TOWN_JOBS) {
      const last = lastMap.get(job.key);
      if (last) {
        const remainMs = job.cooldownSec * 1000 - (ts - last);
        jobCooldowns[job.key] = remainMs > 0 ? Math.ceil(remainMs / 1000) : 0;
      } else {
        jobCooldowns[job.key] = 0;
      }
    }

    const ownedRows = db
      .prepare('SELECT item_key FROM town_user_cosmetics WHERE user_id = ?')
      .all(user.id) as Array<{ item_key: string }>;

    const myOrderRows = db
      .prepare(
        `SELECT o.*, s.name AS slot_name
           FROM town_billboard_orders o
           JOIN town_billboard_slots s ON s.id = o.slot_id
          WHERE o.user_id = ?
          ORDER BY o.created_at DESC, o.id DESC
          LIMIT 20`,
      )
      .all(user.id) as OrderRow[];

    const myArtworks = db
      .prepare(
        `SELECT id, title, updated_at
           FROM artworks
          WHERE user_id = ?
            AND status = 'published'
            AND image_path IS NOT NULL
          ORDER BY updated_at DESC, id DESC
          LIMIT 50`,
      )
      .all(user.id) as Array<{ id: number; title: string; updated_at: number }>;

    return reply.send({
      ok: true,
      wallet: {
        coins: wallet.coins,
        total_earned: wallet.total_earned,
        checkin_streak: wallet.checkin_streak,
        last_checkin_day: wallet.last_checkin_day,
        equipped_hat: wallet.equipped_hat,
        equipped_title: wallet.equipped_title,
        equipped_aura: wallet.equipped_aura,
        equipped_outfit: wallet.equipped_outfit,
        avatar_color: wallet.avatar_color,
      },
      checkedInToday,
      nextCheckinReward,
      workTodayCount: workCountRow.c,
      workRemaining: Math.max(0, TOWN_DAILY_WORK_LIMIT - workCountRow.c),
      dailyWorkLimit: TOWN_DAILY_WORK_LIMIT,
      jobCooldowns,
      ownedCosmetics: ownedRows.map((r) => r.item_key),
      myOrders: myOrderRows.map(serializeOrder),
      myPublishedArtworks: myArtworks,
    });
  });

  // ---------- 已登录接口：每日连签打卡 ----------
  app.post('/api/town/checkin', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const db = getDb();

    const result = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);
      const today = beijingDayKey(ts);
      const yesterday = beijingDayKey(ts, -1);

      if (wallet.last_checkin_day === today) {
        throw Errors.conflict('今天已经打卡过了，明天再来吧', 'ALREADY_CHECKED_IN');
      }

      const nextStreak = wallet.last_checkin_day === yesterday ? wallet.checkin_streak + 1 : 1;
      const reward = Math.min(120, 50 + nextStreak * 10);
      const nextCoins = wallet.coins + reward;
      const nextTotal = wallet.total_earned + reward;

      db.prepare(
        `UPDATE town_wallets
            SET coins = ?, total_earned = ?, checkin_streak = ?, last_checkin_day = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextCoins, nextTotal, nextStreak, today, ts, user.id);

      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'checkin', ?, ?)`,
      ).run(user.id, reward, nextCoins, today, ts);

      return { reward, streak: nextStreak, coins: nextCoins, total_earned: nextTotal, day: today };
    })();

    return reply.send({ ok: true, ...result });
  });

  // ---------- 已登录接口：街边打工赚币 ----------
  app.post('/api/town/work', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const jobKey = typeof body.job_key === 'string' ? body.job_key : '';
    const job = TOWN_JOB_MAP.get(jobKey);
    if (!job) {
      throw Errors.badRequest('未知的打工岗位', 'INVALID_JOB');
    }

    const db = getDb();
    const result = db.transaction(() => {
      const ts = now();
      const today = beijingDayKey(ts);
      const wallet = ensureWallet(db, user.id, ts);

      const countRow = db
        .prepare('SELECT COUNT(*) AS c FROM town_work_logs WHERE user_id = ? AND day_key = ?')
        .get(user.id, today) as { c: number };

      if (countRow.c >= TOWN_DAILY_WORK_LIMIT) {
        throw Errors.conflict(
          `今日打工已达上限（${TOWN_DAILY_WORK_LIMIT} 次），明天再来吧`,
          'DAILY_WORK_LIMIT',
        );
      }

      const lastRow = db
        .prepare(
          'SELECT MAX(created_at) AS last_at FROM town_work_logs WHERE user_id = ? AND job_key = ?',
        )
        .get(user.id, job.key) as { last_at: number | null };

      if (lastRow.last_at != null) {
        const remainMs = job.cooldownSec * 1000 - (ts - lastRow.last_at);
        if (remainMs > 0) {
          const remainSec = Math.ceil(remainMs / 1000);
          throw new ApiError(429, 'JOB_COOLDOWN', `${job.name}冷却中，还需 ${remainSec} 秒`, {
            retry_after: remainSec,
          });
        }
      }

      const nextCoins = wallet.coins + job.rewardCoins;
      const nextTotal = wallet.total_earned + job.rewardCoins;

      db.prepare(
        `INSERT INTO town_work_logs (user_id, job_key, day_key, reward_coins, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(user.id, job.key, today, job.rewardCoins, ts);

      db.prepare(
        `UPDATE town_wallets
            SET coins = ?, total_earned = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextCoins, nextTotal, ts, user.id);

      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(user.id, job.rewardCoins, nextCoins, `work:${job.key}`, today, ts);

      return {
        jobKey: job.key,
        jobName: job.name,
        reward: job.rewardCoins,
        coins: nextCoins,
        total_earned: nextTotal,
        workRemaining: Math.max(0, TOWN_DAILY_WORK_LIMIT - (countRow.c + 1)),
        cooldownSec: job.cooldownSec,
      };
    })();

    return reply.send({ ok: true, ...result });
  });

  // ---------- 已登录接口：购买装扮/称号/光环/服饰 ----------
  app.post('/api/town/shop/buy', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const itemKey = typeof body.item_key === 'string' ? body.item_key : '';
    const item = TOWN_COSMETIC_MAP.get(itemKey);
    if (!item) {
      throw Errors.badRequest('商品不存在', 'INVALID_COSMETIC');
    }

    const db = getDb();
    const result = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);

      const owned = db
        .prepare('SELECT 1 AS x FROM town_user_cosmetics WHERE user_id = ? AND item_key = ?')
        .get(user.id, item.key);
      if (owned) {
        throw Errors.conflict('你已经拥有这件装扮了', 'ALREADY_OWNED');
      }

      if (wallet.coins < item.price) {
        throw Errors.badRequest('虚拟币不足，去街区打卡或打工赚币吧', 'INSUFFICIENT_COINS');
      }

      const nextCoins = wallet.coins - item.price;
      db.prepare('UPDATE town_wallets SET coins = ?, updated_at = ? WHERE user_id = ?').run(
        nextCoins,
        ts,
        user.id,
      );
      db.prepare(
        'INSERT INTO town_user_cosmetics (user_id, item_key, purchased_at) VALUES (?, ?, ?)',
      ).run(user.id, item.key, ts);
      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'shop_buy', ?, ?)`,
      ).run(user.id, -item.price, nextCoins, item.key, ts);

      return { itemKey: item.key, coins: nextCoins };
    })();

    return reply.send({ ok: true, ...result });
  });

  // ---------- 已登录接口：穿戴装扮与角色配色 ----------
  app.post('/api/town/avatar/equip', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const db = getDb();

    const updated = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);

      const resolveSlot = (
        field: 'hat' | 'title' | 'aura' | 'outfit',
        currentVal: string | null,
      ): string | null => {
        if (!(field in body)) return currentVal;
        const raw = body[field];
        if (raw === null || raw === '') return null;
        if (typeof raw !== 'string') {
          throw Errors.badRequest('装扮参数无效', 'INVALID_COSMETIC');
        }
        const def = TOWN_COSMETIC_MAP.get(raw);
        if (!def || def.category !== field) {
          throw Errors.badRequest('装扮分类不匹配', 'INVALID_COSMETIC');
        }
        const owned = db
          .prepare('SELECT 1 AS x FROM town_user_cosmetics WHERE user_id = ? AND item_key = ?')
          .get(user.id, raw);
        if (!owned) {
          throw Errors.forbidden('尚未购买该装扮');
        }
        return raw;
      };

      const nextHat = resolveSlot('hat', wallet.equipped_hat);
      const nextTitle = resolveSlot('title', wallet.equipped_title);
      const nextAura = resolveSlot('aura', wallet.equipped_aura);
      const nextOutfit = resolveSlot('outfit', wallet.equipped_outfit);

      let nextColor = wallet.avatar_color;
      if ('avatar_color' in body && body.avatar_color !== undefined) {
        if (typeof body.avatar_color !== 'string' || !HEX_COLOR_RE.test(body.avatar_color.trim())) {
          throw Errors.badRequest('角色配色格式应为 #RRGGBB', 'INVALID_COLOR');
        }
        nextColor = body.avatar_color.trim();
      }

      db.prepare(
        `UPDATE town_wallets
            SET equipped_hat = ?, equipped_title = ?, equipped_aura = ?, equipped_outfit = ?,
                avatar_color = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextHat, nextTitle, nextAura, nextOutfit, nextColor, ts, user.id);

      return {
        avatarColor: nextColor,
        hat: nextHat,
        title: nextTitle,
        aura: nextAura,
        outfit: nextOutfit,
      };
    })();

    presence.syncUserCosmetics(user.id, updated);
    return reply.send({ ok: true, equipped: updated });
  });

  // ---------- 已登录接口：用户自助申请/认领广告位 ----------
  app.post('/api/town/billboards/:slotId/apply', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    if (!consume(`town:apply:user:${user.id}`, 10, hours(1))) {
      throw Errors.tooMany('提交广告申请过于频繁，请稍后再试');
    }

    const slotId = String((request.params as Record<string, unknown>).slotId ?? '').trim();
    const db = getDb();
    ensureTownSlots(db);

    const slot = db
      .prepare('SELECT * FROM town_billboard_slots WHERE id = ?')
      .get(slotId) as SlotRow | undefined;
    if (!slot) throw Errors.notFound('广告位不存在');

    const body = (request.body ?? {}) as Record<string, unknown>;
    const contentType = body.content_type === 'artwork' ? 'artwork' : 'custom';
    const title = cleanText(body.title, 36);
    if (!title) throw Errors.badRequest('请填写广告标题（最多 36 字）', 'INVALID_TITLE');

    const subtitle = cleanText(body.subtitle, 64);
    const badge = cleanText(body.badge, 12);
    const bgColor = parseHexColor(body.bg_color, '#1a1b2e');
    const accentColor = parseHexColor(body.accent_color, '#e8734a');
    let linkUrl = validateTownLinkUrl(body.link_url);

    let artworkId: number | null = null;
    let imagePath: string | null = null;

    if (contentType === 'artwork') {
      artworkId = parsePositiveInt(body.artwork_id, '作品ID');
      const artwork = db
        .prepare(
          `SELECT id FROM artworks
            WHERE id = ? AND user_id = ? AND status = 'published' AND image_path IS NOT NULL`,
        )
        .get(artworkId, user.id);
      if (!artwork) {
        throw Errors.badRequest('只能绑定你自己已发布且包含画面的作品', 'INVALID_ARTWORK');
      }
      if (!linkUrl) linkUrl = `/artwork/${artworkId}`;
    } else if (typeof body.image_base64 === 'string' && body.image_base64.trim()) {
      imagePath = await saveBillboardImage(body.image_base64);
    }

    try {
      const result = db.transaction(() => {
        const ts = now();
        const wallet = ensureWallet(db, user.id, ts);
        if (wallet.coins < slot.price_coins) {
          throw Errors.badRequest(
            `虚拟币不足，该广告位需要 ${slot.price_coins} 币`,
            'INSUFFICIENT_COINS',
          );
        }

        const nextCoins = wallet.coins - slot.price_coins;
        db.prepare('UPDATE town_wallets SET coins = ?, updated_at = ? WHERE user_id = ?').run(
          nextCoins,
          ts,
          user.id,
        );

        const ins = db
          .prepare(
            `INSERT INTO town_billboard_orders
               (slot_id, user_id, source, content_type, artwork_id, title, subtitle, badge,
                bg_color, accent_color, image_path, link_url, cost_coins, status, created_at, updated_at)
             VALUES (?, ?, 'user_apply', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          )
          .run(
            slot.id,
            user.id,
            contentType,
            artworkId,
            title,
            subtitle,
            badge,
            bgColor,
            accentColor,
            imagePath,
            linkUrl,
            slot.price_coins,
            ts,
            ts,
          );

        const orderId = Number(ins.lastInsertRowid);
        db.prepare(
          `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
           VALUES (?, ?, ?, 'billboard_apply', ?, ?)`,
        ).run(user.id, -slot.price_coins, nextCoins, String(orderId), ts);

        const order = db
          .prepare('SELECT * FROM town_billboard_orders WHERE id = ?')
          .get(orderId) as OrderRow;

        return { order: serializeOrder(order), coins: nextCoins };
      })();

      return reply.send({ ok: true, ...result });
    } catch (error) {
      if (imagePath) {
        const full = resolveSafeUploadPath(imagePath);
        if (full) {
          fs.promises.unlink(full).catch(() => {});
        }
      }
      throw error;
    }
  });

  // ---------- 已登录接口：发布社区便利贴 ----------
  app.post('/api/town/notices', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    if (!consume(`town:notice:user:${user.id}`, 5, minutes(10))) {
      throw Errors.tooMany('张贴便利贴过于频繁，稍后再试');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const content = cleanText(body.content, 100);
    if (!content) {
      throw Errors.badRequest('便利贴内容不能为空（最多 100 字）', 'INVALID_NOTICE');
    }

    const rawColor = typeof body.color === 'string' ? body.color.trim() : '#fef3c7';
    const color = TOWN_NOTICE_COLORS.has(rawColor) ? rawColor : '#fef3c7';

    const db = getDb();
    const ts = now();
    const ins = db
      .prepare(
        `INSERT INTO town_notices (user_id, nickname, content, color, pinned, created_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .run(user.id, user.nickname, content, color, ts);

    const notice = db
      .prepare('SELECT * FROM town_notices WHERE id = ?')
      .get(Number(ins.lastInsertRowid)) as NoticeRow;

    presence.broadcastNoticeAdded(notice as unknown as Record<string, unknown>);
    return reply.send({ ok: true, notice });
  });

  // ---------- 已登录接口：街角点歌台点播 ----------
  app.post('/api/town/jukebox/request', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    if (!consume(`town:jukebox:user:${user.id}`, 6, minutes(10))) {
      throw Errors.tooMany('点歌过于频繁，稍后再试');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const trackId = typeof body.track_id === 'string' ? body.track_id : '';
    const track = TOWN_TRACK_MAP.get(trackId);
    if (!track) {
      throw Errors.badRequest('未知的曲目', 'INVALID_TRACK');
    }

    const message = cleanText(body.message, 30);
    const db = getDb();

    const result = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);
      if (wallet.coins < track.costCoins) {
        throw Errors.badRequest(`虚拟币不足，点歌需要 ${track.costCoins} 币`, 'INSUFFICIENT_COINS');
      }

      const tail = db
        .prepare('SELECT MAX(ends_at) AS last_end FROM town_jukebox WHERE ends_at > ?')
        .get(ts) as { last_end: number | null };

      const startsAt = Math.max(ts, tail.last_end ?? ts);
      const endsAt = startsAt + track.durationSec * 1000;
      const nextCoins = wallet.coins - track.costCoins;

      db.prepare('UPDATE town_wallets SET coins = ?, updated_at = ? WHERE user_id = ?').run(
        nextCoins,
        ts,
        user.id,
      );

      const ins = db
        .prepare(
          `INSERT INTO town_jukebox
             (user_id, nickname, track_id, track_title, message, cost_coins, starts_at, ends_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          user.id,
          user.nickname,
          track.id,
          track.title,
          message,
          track.costCoins,
          startsAt,
          endsAt,
          ts,
        );

      const entryId = Number(ins.lastInsertRowid);
      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'jukebox', ?, ?)`,
      ).run(user.id, -track.costCoins, nextCoins, String(entryId), ts);

      const entry = db.prepare('SELECT * FROM town_jukebox WHERE id = ?').get(entryId) as JukeboxRow;
      return { entry, coins: nextCoins };
    })();

    presence.broadcastJukebox(result.entry as unknown as Record<string, unknown>);
    return reply.send({ ok: true, ...result });
  });

  // =========================================================================
  // 管理后台接口（requireAdmin + assertCsrf）
  // =========================================================================

  app.get('/api/admin/town/overview', async (request, reply) => {
    requireAdmin(request);
    const db = getDb();
    const ts = now();
    ensureTownSlots(db);
    expireBillboards(db, ts);

    const slots = loadSlotsWithActiveOrders(db);

    const pendingOrders = db
      .prepare(
        `SELECT o.*, u.nickname AS owner_nickname, s.name AS slot_name
           FROM town_billboard_orders o
           LEFT JOIN users u ON u.id = o.user_id
           JOIN town_billboard_slots s ON s.id = o.slot_id
          WHERE o.status = 'pending'
          ORDER BY o.created_at ASC, o.id ASC`,
      )
      .all() as OrderRow[];

    const recentOrders = db
      .prepare(
        `SELECT o.*, u.nickname AS owner_nickname, s.name AS slot_name
           FROM town_billboard_orders o
           LEFT JOIN users u ON u.id = o.user_id
           JOIN town_billboard_slots s ON s.id = o.slot_id
          ORDER BY o.updated_at DESC, o.id DESC
          LIMIT 40`,
      )
      .all() as OrderRow[];

    const agg = db
      .prepare(
        `SELECT COALESCE(SUM(impressions), 0) AS total_impressions,
                COALESCE(SUM(clicks), 0) AS total_clicks
           FROM town_billboard_orders`,
      )
      .get() as { total_impressions: number; total_clicks: number };

    const activeCount = slots.filter((s) => s.order !== null).length;
    const ctr =
      agg.total_impressions > 0
        ? Math.round((agg.total_clicks / agg.total_impressions) * 10000) / 100
        : 0;

    const notices = db
      .prepare(
        `SELECT id, user_id, nickname, content, color, pinned, created_at
           FROM town_notices
          ORDER BY created_at DESC, id DESC
          LIMIT 50`,
      )
      .all() as NoticeRow[];

    return reply.send({
      ok: true,
      stats: {
        totalSlots: slots.length,
        activeSlots: activeCount,
        pendingOrders: pendingOrders.length,
        totalImpressions: agg.total_impressions,
        totalClicks: agg.total_clicks,
        ctr,
      },
      slots,
      pendingOrders: pendingOrders.map(serializeOrder),
      recentOrders: recentOrders.map(serializeOrder),
      notices,
    });
  });

  // ---------- 管理员直投商业/官方广告 ----------
  app.post('/api/admin/town/billboards/:slotId/direct', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const slotId = String((request.params as Record<string, unknown>).slotId ?? '').trim();
    const db = getDb();
    ensureTownSlots(db);

    const slot = db
      .prepare('SELECT * FROM town_billboard_slots WHERE id = ?')
      .get(slotId) as SlotRow | undefined;
    if (!slot) throw Errors.notFound('广告位不存在');

    const body = (request.body ?? {}) as Record<string, unknown>;
    const contentType = body.content_type === 'artwork' ? 'artwork' : 'custom';
    const title = cleanText(body.title, 36);
    if (!title) throw Errors.badRequest('请填写广告标题', 'INVALID_TITLE');

    const subtitle = cleanText(body.subtitle, 64);
    const badge = cleanText(body.badge, 12) || '官方推荐';
    const bgColor = parseHexColor(body.bg_color, '#1a1b2e');
    const accentColor = parseHexColor(body.accent_color, '#e8734a');
    let linkUrl = validateTownLinkUrl(body.link_url);

    const rawDays = Number.parseInt(String(body.duration_days ?? slot.duration_days), 10);
    const durationDays = Number.isFinite(rawDays)
      ? Math.min(365, Math.max(1, rawDays))
      : slot.duration_days;

    let artworkId: number | null = null;
    let imagePath: string | null = null;

    if (contentType === 'artwork') {
      artworkId = parsePositiveInt(body.artwork_id, '作品ID');
      const artwork = db
        .prepare(
          `SELECT a.id FROM artworks a
             JOIN users u ON u.id = a.user_id
            WHERE a.id = ? AND a.status = 'published' AND u.status = 'active' AND a.image_path IS NOT NULL`,
        )
        .get(artworkId);
      if (!artwork) {
        throw Errors.badRequest('指定的已发布作品不存在或不可展示', 'INVALID_ARTWORK');
      }
      if (!linkUrl) linkUrl = `/artwork/${artworkId}`;
    } else if (typeof body.image_base64 === 'string' && body.image_base64.trim()) {
      imagePath = await saveBillboardImage(body.image_base64);
    }

    const order = db.transaction(() => {
      const ts = now();
      db.prepare(
        `UPDATE town_billboard_orders
            SET status = 'removed', updated_at = ?
          WHERE slot_id = ? AND status = 'active'`,
      ).run(ts, slot.id);

      const ins = db
        .prepare(
          `INSERT INTO town_billboard_orders
             (slot_id, user_id, source, content_type, artwork_id, title, subtitle, badge,
              bg_color, accent_color, image_path, link_url, cost_coins, status,
              starts_at, ends_at, created_at, updated_at)
           VALUES (?, ?, 'admin_direct', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?, ?)`,
        )
        .run(
          slot.id,
          admin.id,
          contentType,
          artworkId,
          title,
          subtitle,
          badge,
          bgColor,
          accentColor,
          imagePath,
          linkUrl,
          ts,
          ts + days(durationDays),
          ts,
          ts,
        );

      return db
        .prepare('SELECT * FROM town_billboard_orders WHERE id = ?')
        .get(Number(ins.lastInsertRowid)) as OrderRow;
    })();

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.billboard.direct',
      targetType: 'town_billboard',
      targetId: slot.id,
      detail: { orderId: order.id, title, durationDays },
      ip: request.ip,
    });
    presence.broadcastBillboardUpdated(slot.id);

    return reply.send({ ok: true, order: serializeOrder(order) });
  });

  // ---------- 管理员下架广告位当前投放 ----------
  app.post('/api/admin/town/billboards/:slotId/clear', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const slotId = String((request.params as Record<string, unknown>).slotId ?? '').trim();
    const db = getDb();
    ensureTownSlots(db);

    const slot = db.prepare('SELECT id FROM town_billboard_slots WHERE id = ?').get(slotId);
    if (!slot) throw Errors.notFound('广告位不存在');

    const res = db
      .prepare(
        `UPDATE town_billboard_orders
            SET status = 'removed', updated_at = ?
          WHERE slot_id = ? AND status = 'active'`,
      )
      .run(now(), slotId);

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.billboard.clear',
      targetType: 'town_billboard',
      targetId: slotId,
      detail: { cleared: res.changes },
      ip: request.ip,
    });
    presence.broadcastBillboardUpdated(slotId);

    return reply.send({ ok: true, cleared: res.changes });
  });

  // ---------- 管理员审核通过用户广告申请 ----------
  app.post('/api/admin/town/orders/:id/approve', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '订单ID');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const note = cleanText(body.note, 200) || null;
    const db = getDb();

    const updated = db.transaction(() => {
      const ts = now();
      const order = db
        .prepare('SELECT * FROM town_billboard_orders WHERE id = ?')
        .get(id) as OrderRow | undefined;
      if (!order) throw Errors.notFound('广告申请不存在');
      if (order.status !== 'pending') {
        throw Errors.conflict('该申请已被处理，无法重复通过', 'ORDER_NOT_PENDING');
      }

      const slot = db
        .prepare('SELECT duration_days FROM town_billboard_slots WHERE id = ?')
        .get(order.slot_id) as { duration_days: number } | undefined;
      const durationDays = slot?.duration_days ?? 5;

      db.prepare(
        `UPDATE town_billboard_orders
            SET status = 'removed', updated_at = ?
          WHERE slot_id = ? AND status = 'active'`,
      ).run(ts, order.slot_id);

      db.prepare(
        `UPDATE town_billboard_orders
            SET status = 'active', review_note = ?, starts_at = ?, ends_at = ?, updated_at = ?
          WHERE id = ?`,
      ).run(note, ts, ts + days(durationDays), ts, order.id);

      return db.prepare('SELECT * FROM town_billboard_orders WHERE id = ?').get(order.id) as OrderRow;
    })();

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.order.approve',
      targetType: 'town_billboard_order',
      targetId: updated.id,
      detail: { slotId: updated.slot_id, note },
      ip: request.ip,
    });
    presence.broadcastBillboardUpdated(updated.slot_id);

    return reply.send({ ok: true, order: serializeOrder(updated) });
  });

  // ---------- 管理员驳回用户广告申请（全额自动退币） ----------
  app.post('/api/admin/town/orders/:id/reject', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '订单ID');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const note = cleanText(body.note, 200) || '内容未通过审核，已全额退回虚拟币';
    const db = getDb();

    const result = db.transaction(() => {
      const ts = now();
      const order = db
        .prepare('SELECT * FROM town_billboard_orders WHERE id = ?')
        .get(id) as OrderRow | undefined;
      if (!order) throw Errors.notFound('广告申请不存在');
      if (order.status !== 'pending') {
        throw Errors.conflict('该申请已被处理，无法重复驳回', 'ORDER_NOT_PENDING');
      }

      db.prepare(
        `UPDATE town_billboard_orders
            SET status = 'rejected', review_note = ?, updated_at = ?
          WHERE id = ?`,
      ).run(note, ts, order.id);

      let refunded = 0;
      if (order.user_id != null && order.cost_coins > 0) {
        const wallet = ensureWallet(db, order.user_id, ts);
        const nextCoins = wallet.coins + order.cost_coins;
        db.prepare('UPDATE town_wallets SET coins = ?, updated_at = ? WHERE user_id = ?').run(
          nextCoins,
          ts,
          order.user_id,
        );
        db.prepare(
          `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
           VALUES (?, ?, ?, 'billboard_refund', ?, ?)`,
        ).run(order.user_id, order.cost_coins, nextCoins, String(order.id), ts);
        refunded = order.cost_coins;
      }

      const updated = db
        .prepare('SELECT * FROM town_billboard_orders WHERE id = ?')
        .get(order.id) as OrderRow;

      return { order: updated, refunded };
    })();

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.order.reject',
      targetType: 'town_billboard_order',
      targetId: result.order.id,
      detail: { slotId: result.order.slot_id, refunded: result.refunded, note },
      ip: request.ip,
    });

    return reply.send({
      ok: true,
      order: serializeOrder(result.order),
      refunded: result.refunded,
    });
  });

  // ---------- 管理员清理便利贴 ----------
  app.delete('/api/admin/town/notices/:id', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '便利贴ID');
    const db = getDb();

    const res = db.prepare('DELETE FROM town_notices WHERE id = ?').run(id);
    if (res.changes === 0) throw Errors.notFound('便利贴不存在');

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.notice.delete',
      targetType: 'town_notice',
      targetId: id,
      ip: request.ip,
    });

    return reply.send({ ok: true, id });
  });

  // ---------- 管理员钱包管理：列表与搜索 ----------
  app.get('/api/admin/town/wallets', async (request, reply) => {
    requireAdmin(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const keyword = typeof query.q === 'string' ? query.q.trim() : '';

    const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
    const rawSize = Number.parseInt(String(query.size ?? '20'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const size =
      Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, ADMIN_WALLET_PAGE_MAX) : 20;
    const offset = (page - 1) * size;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (keyword) {
      const numericId = /^\d+$/.test(keyword) ? Number.parseInt(keyword, 10) : null;
      if (numericId !== null && Number.isSafeInteger(numericId) && numericId > 0) {
        conditions.push('(u.id = ? OR u.nickname LIKE ? OR u.email LIKE ?)');
        params.push(numericId, `%${keyword}%`, `%${keyword}%`);
      } else {
        conditions.push('(u.nickname LIKE ? OR u.email LIKE ?)');
        params.push(`%${keyword}%`, `%${keyword}%`);
      }
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const db = getDb();

    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM users u ${where}`).get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT u.id AS user_id, u.nickname, u.email, u.role, u.status,
                w.user_id AS wallet_user_id, w.coins, w.total_earned, w.checkin_streak, w.updated_at
           FROM users u
           LEFT JOIN town_wallets w ON w.user_id = u.id
           ${where}
          ORDER BY COALESCE(w.coins, ?) DESC, COALESCE(w.updated_at, 0) DESC, u.id ASC
          LIMIT ? OFFSET ?`,
      )
      .all(...params, TOWN_INITIAL_COINS, size, offset) as AdminWalletJoinRow[];

    return reply.send({
      ok: true,
      page,
      size,
      total,
      items: rows.map(serializeAdminWallet),
    });
  });

  // ---------- 管理员钱包管理：查询用户收支流水 ----------
  app.get('/api/admin/town/wallets/:userId/ledger', async (request, reply) => {
    requireAdmin(request);
    const userId = parsePositiveInt((request.params as Record<string, unknown>).userId, '用户ID');
    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawLimit = Number.parseInt(String(query.limit ?? '30'), 10);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, ADMIN_LEDGER_LIMIT_MAX) : 30;

    const db = getDb();
    const userRow = db
      .prepare(
        `SELECT u.id AS user_id, u.nickname, u.email, u.role, u.status,
                w.user_id AS wallet_user_id, w.coins, w.total_earned, w.checkin_streak, w.updated_at
           FROM users u
           LEFT JOIN town_wallets w ON w.user_id = u.id
          WHERE u.id = ?`,
      )
      .get(userId) as AdminWalletJoinRow | undefined;

    if (!userRow) throw Errors.notFound('用户不存在');

    const items = db
      .prepare(
        `SELECT id, delta, balance_after, reason, ref_id, created_at
           FROM town_ledger
          WHERE user_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?`,
      )
      .all(userId, limit) as TownLedgerRow[];

    return reply.send({
      ok: true,
      wallet: serializeAdminWallet(userRow),
      items,
    });
  });

  // ---------- 管理员钱包管理：加币 / 扣币调账 ----------
  app.post('/api/admin/town/wallets/:userId/adjust', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const userId = parsePositiveInt((request.params as Record<string, unknown>).userId, '用户ID');
    const body = (request.body ?? {}) as Record<string, unknown>;

    const rawDelta = body.delta;
    if (
      typeof rawDelta !== 'number' ||
      !Number.isSafeInteger(rawDelta) ||
      rawDelta === 0 ||
      rawDelta < -ADMIN_WALLET_DELTA_LIMIT ||
      rawDelta > ADMIN_WALLET_DELTA_LIMIT
    ) {
      throw Errors.badRequest(
        `变动金额必须为非零整数，且范围在 -${ADMIN_WALLET_DELTA_LIMIT.toLocaleString('en-US')} 至 ${ADMIN_WALLET_DELTA_LIMIT.toLocaleString('en-US')} 之间`,
        'INVALID_DELTA',
      );
    }
    const delta = rawDelta;

    if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') {
      throw Errors.badRequest('备注格式不正确', 'INVALID_NOTE');
    }
    const note = cleanText(body.note, 120);
    const refId = note ? `admin:${admin.id} | ${note}` : `admin:${admin.id}`;

    const db = getDb();
    const result = db.transaction(() => {
      const target = db
        .prepare('SELECT id, nickname, email, role, status FROM users WHERE id = ?')
        .get(userId) as
        | {
            id: number;
            nickname: string;
            email: string;
            role: 'user' | 'admin';
            status: 'pending' | 'active' | 'rejected' | 'banned';
          }
        | undefined;
      if (!target) throw Errors.notFound('目标用户不存在');

      const ts = now();
      const wallet = ensureWallet(db, userId, ts);
      const beforeCoins = wallet.coins;
      const nextCoins = beforeCoins + delta;

      if (nextCoins < 0) {
        throw Errors.badRequest(
          `余额不足，当前余额 ${beforeCoins} 币，不能扣为负数`,
          'INSUFFICIENT_COINS',
        );
      }

      const nextTotalEarned = delta > 0 ? wallet.total_earned + delta : wallet.total_earned;

      db.prepare(
        `UPDATE town_wallets
            SET coins = ?, total_earned = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextCoins, nextTotalEarned, ts, userId);

      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'admin_adjust', ?, ?)`,
      ).run(userId, delta, nextCoins, refId, ts);

      return {
        target,
        beforeCoins,
        coins: nextCoins,
        total_earned: nextTotalEarned,
        checkin_streak: wallet.checkin_streak,
        updated_at: ts,
      };
    })();

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.wallet.adjust',
      targetType: 'town_wallet',
      targetId: userId,
      detail: {
        targetNickname: result.target.nickname,
        beforeCoins: result.beforeCoins,
        afterCoins: result.coins,
        delta,
        note: note || null,
      },
      ip: request.ip,
    });

    presence.notifyWalletUpdated(userId, result.coins, delta, note);

    return reply.send({
      ok: true,
      wallet: {
        user_id: result.target.id,
        nickname: result.target.nickname,
        email: result.target.email,
        role: result.target.role,
        status: result.target.status,
        coins: result.coins,
        total_earned: result.total_earned,
        checkin_streak: result.checkin_streak,
        updated_at: result.updated_at,
        wallet_initialized: true,
      },
      before_coins: result.beforeCoins,
      coins: result.coins,
      delta,
      note: note || null,
    });
  });
}
