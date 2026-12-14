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
import {
  FISHING_CATEGORIES,
  FISHING_RARITIES,
  parseFishingGrade,
  rollFishingCatch,
  TOWN_FISHING_CATALOG,
  TOWN_FISHING_CATALOG_MAP,
  TOWN_FISHING_COOLDOWN_SEC,
  TOWN_FISHING_DAILY_LIMIT,
  TOWN_MARKET_MAX_ACTIVE_LISTINGS,
  TOWN_MARKET_MAX_PRICE,
  TOWN_MARKET_MIN_PRICE,
  type FishingCategory,
  type FishingRarity,
} from '../lib/townFishingCatalog.js';
import { TownPresence, type TownCosmeticSnapshot } from '../lib/townPresence.js';
import {
  beijingTimePeriod,
  isTownWeatherKind,
  TOWN_WEATHER_CATALOG,
  TownWeatherEngine,
} from '../lib/townWeather.js';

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
  equipped_fishing_apparel: string | null;
  equipped_vehicle: string | null;
  riding_vehicle: number;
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

interface InventoryItemRow {
  id: number;
  user_id: number;
  item_key: string;
  category: FishingCategory;
  rarity: FishingRarity;
  name: string;
  icon: string;
  description: string;
  size_cm: number | null;
  recycle_price: number;
  status: 'owned' | 'listed' | 'sold' | 'recycled';
  caught_weather: string | null;
  caught_period: string | null;
  created_at: number;
  updated_at: number;
  listing_id?: number | null;
  listing_price?: number | null;
  listing_note?: string | null;
}

interface MarketListingJoinRow {
  id: number;
  item_id: number;
  seller_id: number;
  seller_nickname: string;
  price_coins: number;
  note: string;
  status: 'active' | 'sold' | 'cancelled';
  buyer_id: number | null;
  buyer_nickname: string | null;
  created_at: number;
  sold_at: number | null;
  updated_at: number;
  item_key: string;
  category: FishingCategory;
  rarity: FishingRarity;
  name: string;
  icon: string;
  description: string;
  size_cm: number | null;
  recycle_price: number;
  caught_weather: string | null;
  caught_period: string | null;
}

const VALID_FISHING_CATEGORY_SET = new Set<string>(FISHING_CATEGORIES);
const VALID_FISHING_RARITY_SET = new Set<string>(FISHING_RARITIES);
const MARKET_PAGE_MAX = 50;

function serializeInventoryItem(row: InventoryItemRow) {
  return {
    id: row.id,
    item_key: row.item_key,
    category: row.category,
    rarity: row.rarity,
    name: row.name,
    icon: row.icon,
    description: row.description,
    size_cm: row.size_cm,
    recycle_price: row.recycle_price,
    status: row.status,
    caught_weather: row.caught_weather,
    caught_period: row.caught_period,
    created_at: row.created_at,
    updated_at: row.updated_at,
    listing_id: row.listing_id ?? null,
    listing_price: row.listing_price ?? null,
    listing_note: row.listing_note ?? null,
  };
}

function serializeMarketListing(row: MarketListingJoinRow) {
  return {
    id: row.id,
    item_id: row.item_id,
    seller_id: row.seller_id,
    seller_nickname: row.seller_nickname,
    price_coins: row.price_coins,
    note: row.note,
    status: row.status,
    buyer_id: row.buyer_id,
    buyer_nickname: row.buyer_nickname,
    created_at: row.created_at,
    sold_at: row.sold_at,
    updated_at: row.updated_at,
    item: {
      id: row.item_id,
      item_key: row.item_key,
      category: row.category,
      rarity: row.rarity,
      name: row.name,
      icon: row.icon,
      description: row.description,
      size_cm: row.size_cm,
      recycle_price: row.recycle_price,
      caught_weather: row.caught_weather,
      caught_period: row.caught_period,
    },
  };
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

function walletToCosmeticSnapshot(wallet: WalletRow): Required<TownCosmeticSnapshot> {
  return {
    avatarColor: wallet.avatar_color,
    hat: wallet.equipped_hat ?? null,
    title: wallet.equipped_title ?? null,
    aura: wallet.equipped_aura ?? null,
    outfit: wallet.equipped_outfit ?? null,
    fishingApparel: wallet.equipped_fishing_apparel ?? null,
    vehicle: wallet.riding_vehicle && wallet.equipped_vehicle ? wallet.equipped_vehicle : null,
  };
}

/**
 * 防白嫖原子校验：在回收或上架集市同一事务内检查用户是否仍持有同款 owned 钓获服饰；
 * 若已无任何可穿戴副本则自动清空 equipped_fishing_apparel，并返回最新外观快照供 WS 实时同步脱下。
 */
function reconcileEquippedFishingApparel(
  db: Db,
  userId: number,
  ts: number,
): Required<TownCosmeticSnapshot> | null {
  const wallet = db
    .prepare('SELECT * FROM town_wallets WHERE user_id = ?')
    .get(userId) as WalletRow | undefined;
  if (!wallet?.equipped_fishing_apparel) return null;

  const stillOwned = db
    .prepare(
      `SELECT 1 AS x
         FROM town_inventory_items
        WHERE user_id = ? AND item_key = ? AND status = 'owned'
        LIMIT 1`,
    )
    .get(userId, wallet.equipped_fishing_apparel);

  if (stillOwned) return null;

  db.prepare(
    `UPDATE town_wallets
        SET equipped_fishing_apparel = NULL, updated_at = ?
      WHERE user_id = ?`,
  ).run(ts, userId);

  return walletToCosmeticSnapshot({ ...wallet, equipped_fishing_apparel: null });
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
  let presence: TownPresence | null = null;
  const weatherEngine = new TownWeatherEngine({
    onChange: (weather) => {
      presence?.broadcastWeather(weather);
    },
  });
  presence = new TownPresence(app.log, {
    getWeather: () => weatherEngine.getCurrent(),
  });
  const activePresence = presence;
  app.addHook('onClose', async () => {
    weatherEngine.stop();
    activePresence.close();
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
      weather: weatherEngine.getCurrent(ts),
      fishingCatalogCount: TOWN_FISHING_CATALOG.length,
      fishingDailyLimit: TOWN_FISHING_DAILY_LIMIT,
      fishingCooldownSec: TOWN_FISHING_COOLDOWN_SEC,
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
        equipped_fishing_apparel: wallet.equipped_fishing_apparel ?? null,
        equipped_vehicle: wallet.equipped_vehicle ?? null,
        riding_vehicle: Boolean(wallet.riding_vehicle && wallet.equipped_vehicle),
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

  // ---------- 已登录接口：穿戴装扮、钓获限定服饰、载具与角色配色 ----------
  app.post('/api/town/avatar/equip', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const db = getDb();

    const updated = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);

      const resolveSlot = (
        field: 'hat' | 'title' | 'aura' | 'outfit' | 'vehicle',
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
          throw Errors.forbidden(field === 'vehicle' ? '尚未购买该载具' : '尚未购买该装扮');
        }
        return raw;
      };

      const nextHat = resolveSlot('hat', wallet.equipped_hat);
      const nextTitle = resolveSlot('title', wallet.equipped_title);
      const nextAura = resolveSlot('aura', wallet.equipped_aura);
      const nextOutfit = resolveSlot('outfit', wallet.equipped_outfit);
      const nextVehicle = resolveSlot('vehicle', wallet.equipped_vehicle ?? null);

      let nextRiding = Boolean(wallet.riding_vehicle && nextVehicle);
      if ('vehicle' in body) {
        if (!nextVehicle) {
          nextRiding = false;
        } else if (!('riding' in body)) {
          // 刚装备载具时默认直接骑乘上路
          nextRiding = true;
        }
      }
      if ('riding' in body && body.riding !== undefined) {
        if (typeof body.riding !== 'boolean') {
          throw Errors.badRequest('riding 参数必须为布尔值', 'INVALID_RIDING');
        }
        if (body.riding && !nextVehicle) {
          throw Errors.badRequest('请先购买并装备一辆街区载具', 'NO_VEHICLE_EQUIPPED');
        }
        nextRiding = body.riding && Boolean(nextVehicle);
      }

      let nextFishingApparel = wallet.equipped_fishing_apparel ?? null;
      if ('fishing_apparel' in body) {
        const raw = body.fishing_apparel;
        if (raw === null || raw === '') {
          nextFishingApparel = null;
        } else if (typeof raw !== 'string') {
          throw Errors.badRequest('钓获服饰参数无效', 'INVALID_FISHING_APPAREL');
        } else {
          const def = TOWN_FISHING_CATALOG_MAP.get(raw);
          if (!def || def.category !== 'apparel') {
            throw Errors.badRequest('该物品不是可穿戴的钓获限定服饰', 'INVALID_FISHING_APPAREL');
          }
          const ownedInBag = db
            .prepare(
              `SELECT 1 AS x
                 FROM town_inventory_items
                WHERE user_id = ? AND item_key = ? AND status = 'owned'
                LIMIT 1`,
            )
            .get(user.id, raw);
          if (!ownedInBag) {
            throw Errors.forbidden('背包中未持有该钓获限定服饰');
          }
          nextFishingApparel = raw;
        }
      }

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
                equipped_fishing_apparel = ?, equipped_vehicle = ?, riding_vehicle = ?,
                avatar_color = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(
        nextHat,
        nextTitle,
        nextAura,
        nextOutfit,
        nextFishingApparel,
        nextVehicle,
        nextRiding ? 1 : 0,
        nextColor,
        ts,
        user.id,
      );

      return {
        snapshot: {
          avatarColor: nextColor,
          hat: nextHat,
          title: nextTitle,
          aura: nextAura,
          outfit: nextOutfit,
          fishingApparel: nextFishingApparel,
          vehicle: nextRiding ? nextVehicle : null,
        },
        equippedVehicle: nextVehicle,
        ridingVehicle: nextRiding,
      };
    })();

    presence.syncUserCosmetics(user.id, updated.snapshot);
    return reply.send({
      ok: true,
      equipped: {
        ...updated.snapshot,
        equippedVehicle: updated.equippedVehicle,
        ridingVehicle: updated.ridingVehicle,
      },
    });
  });

  // ---------- 已登录接口：快捷切换上车/下车 ----------
  app.post('/api/town/vehicle/toggle', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const db = getDb();

    const updated = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);
      let vehicleKey = wallet.equipped_vehicle ?? null;

      // 若尚未设置默认载具但已购买过载具，自动挑选移速最快的一辆
      if (!vehicleKey) {
        const ownedRows = db
          .prepare('SELECT item_key FROM town_user_cosmetics WHERE user_id = ?')
          .all(user.id) as Array<{ item_key: string }>;
        let bestSpeed = 0;
        for (const row of ownedRows) {
          const def = TOWN_COSMETIC_MAP.get(row.item_key);
          if (def?.category === 'vehicle' && (def.speedMultiplier ?? 1) > bestSpeed) {
            bestSpeed = def.speedMultiplier ?? 1;
            vehicleKey = def.key;
          }
        }
      }

      const wantRiding =
        typeof body.riding === 'boolean' ? body.riding : !(wallet.riding_vehicle && vehicleKey);

      if (wantRiding && !vehicleKey) {
        throw Errors.badRequest('还没有街区载具，去潮品店挑选一辆吧', 'NO_VEHICLE_OWNED');
      }

      const nextRiding = wantRiding && Boolean(vehicleKey);
      db.prepare(
        `UPDATE town_wallets
            SET equipped_vehicle = ?, riding_vehicle = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(vehicleKey, nextRiding ? 1 : 0, ts, user.id);

      const snapshot = walletToCosmeticSnapshot({
        ...wallet,
        equipped_vehicle: vehicleKey,
        riding_vehicle: nextRiding ? 1 : 0,
      });

      return {
        snapshot,
        equippedVehicle: vehicleKey,
        ridingVehicle: nextRiding,
      };
    })();

    presence.syncUserCosmetics(user.id, updated.snapshot);
    return reply.send({
      ok: true,
      vehicle: updated.equippedVehicle,
      riding: updated.ridingVehicle,
      equipped: {
        ...updated.snapshot,
        equippedVehicle: updated.equippedVehicle,
        ridingVehicle: updated.ridingVehicle,
      },
    });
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
  // 池塘钓鱼、街区背包与玩家跳蚤市场
  // =========================================================================

  // ---------- 已登录接口：池塘抛竿钓鱼（权威掉落） ----------
  app.post('/api/town/fishing/cast', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const grade = parseFishingGrade(body.grade);
    const db = getDb();

    const result = db.transaction(() => {
      const ts = now();
      const today = beijingDayKey(ts);
      const weather = weatherEngine.getCurrent(ts);
      const period = beijingTimePeriod(ts);

      const lastRow = db
        .prepare('SELECT MAX(created_at) AS last_at FROM town_fishing_logs WHERE user_id = ?')
        .get(user.id) as { last_at: number | null };

      if (lastRow.last_at != null) {
        const remainMs = TOWN_FISHING_COOLDOWN_SEC * 1000 - (ts - lastRow.last_at);
        if (remainMs > 0) {
          const remainSec = Math.ceil(remainMs / 1000);
          throw new ApiError(429, 'FISHING_COOLDOWN', `鱼漂还在回稳，请稍候 ${remainSec} 秒`, {
            retry_after: remainSec,
          });
        }
      }

      const countRow = db
        .prepare('SELECT COUNT(*) AS c FROM town_fishing_logs WHERE user_id = ? AND day_key = ?')
        .get(user.id, today) as { c: number };

      if (countRow.c >= TOWN_FISHING_DAILY_LIMIT) {
        throw Errors.conflict(
          `今日钓鱼已达上限（${TOWN_FISHING_DAILY_LIMIT} 竿），明天再来吧`,
          'DAILY_FISHING_LIMIT',
        );
      }

      const roll = rollFishingCatch({ weather: weather.kind, period, grade });

      const prevRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt, MAX(size_cm) AS best_cm
             FROM town_fishing_logs
            WHERE user_id = ? AND item_key = ?`,
        )
        .get(user.id, roll.def.key) as { cnt: number; best_cm: number | null };

      const isNewCatalog = prevRow.cnt === 0;
      const isNewRecord =
        roll.sizeCm != null && (prevRow.best_cm == null || roll.sizeCm > prevRow.best_cm);

      const ins = db
        .prepare(
          `INSERT INTO town_inventory_items
             (user_id, item_key, category, rarity, name, icon, description, size_cm, recycle_price,
              status, caught_weather, caught_period, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'owned', ?, ?, ?, ?)`,
        )
        .run(
          user.id,
          roll.def.key,
          roll.def.category,
          roll.def.rarity,
          roll.def.name,
          roll.def.icon,
          roll.def.description,
          roll.sizeCm,
          roll.recyclePrice,
          weather.kind,
          period,
          ts,
          ts,
        );

      db.prepare(
        `INSERT INTO town_fishing_logs
           (user_id, item_key, category, rarity, size_cm, day_key, caught_weather, caught_period, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        user.id,
        roll.def.key,
        roll.def.category,
        roll.def.rarity,
        roll.sizeCm,
        today,
        weather.kind,
        period,
        ts,
      );

      const item = db
        .prepare('SELECT * FROM town_inventory_items WHERE id = ?')
        .get(Number(ins.lastInsertRowid)) as InventoryItemRow;

      return {
        item: serializeInventoryItem(item),
        isNewCatalog,
        isNewRecord,
        previousBestCm: prevRow.best_cm,
        grade,
        weather,
        period,
        fishingTodayCount: countRow.c + 1,
        fishingRemaining: Math.max(0, TOWN_FISHING_DAILY_LIMIT - (countRow.c + 1)),
        dailyLimit: TOWN_FISHING_DAILY_LIMIT,
        cooldownSec: TOWN_FISHING_COOLDOWN_SEC,
        nextCastAt: ts + TOWN_FISHING_COOLDOWN_SEC * 1000,
      };
    })();

    return reply.send({ ok: true, ...result });
  });

  // ---------- 公开接口：全站鱼王排行榜（单尾鱼王 Top 15 + 12 鱼种纪录 + 钓鱼达人 Top 10） ----------
  app.get('/api/town/fishing/leaderboard', async (request, reply) => {
    const db = getDb();
    const viewer = currentUser(request);
    const activeViewer = viewer && viewer.status === 'active' ? viewer : null;

    const topCatchRows = db
      .prepare(
        `SELECT l.id, l.user_id, u.nickname, l.item_key, l.rarity, l.size_cm,
                l.caught_weather, l.caught_period, l.created_at
           FROM town_fishing_logs l
           JOIN users u ON u.id = l.user_id
          WHERE l.category = 'fish'
            AND l.size_cm IS NOT NULL
          ORDER BY l.size_cm DESC, l.created_at ASC, l.id ASC
          LIMIT 15`,
      )
      .all() as Array<{
      id: number;
      user_id: number;
      nickname: string;
      item_key: string;
      rarity: FishingRarity;
      size_cm: number;
      caught_weather: string | null;
      caught_period: string | null;
      created_at: number;
    }>;

    const topCatches = topCatchRows.map((row, idx) => {
      const def = TOWN_FISHING_CATALOG_MAP.get(row.item_key);
      return {
        rank: idx + 1,
        userId: row.user_id,
        nickname: row.nickname,
        itemKey: row.item_key,
        name: def?.name ?? row.item_key,
        icon: def?.icon ?? '🐟',
        rarity: def?.rarity ?? row.rarity,
        sizeCm: row.size_cm,
        caughtWeather: row.caught_weather ?? null,
        caughtPeriod: row.caught_period ?? null,
        caughtAt: row.created_at,
      };
    });

    // 12 种鱼类各自全站最大纪录保持者
    const bestSpeciesStmt = db.prepare(
      `SELECT l.user_id, u.nickname, l.size_cm, l.created_at
         FROM town_fishing_logs l
         JOIN users u ON u.id = l.user_id
        WHERE l.item_key = ?
          AND l.size_cm IS NOT NULL
        ORDER BY l.size_cm DESC, l.created_at ASC, l.id ASC
        LIMIT 1`,
    );

    const speciesRecords = TOWN_FISHING_CATALOG.filter((def) => def.category === 'fish').map(
      (def) => {
        const rec = bestSpeciesStmt.get(def.key) as
          | { user_id: number; nickname: string; size_cm: number; created_at: number }
          | undefined;
        return {
          itemKey: def.key,
          name: def.name,
          icon: def.icon,
          rarity: def.rarity,
          minCm: def.minCm ?? null,
          maxCm: def.maxCm ?? null,
          recordSizeCm: rec?.size_cm ?? null,
          holderUserId: rec?.user_id ?? null,
          holderNickname: rec?.nickname ?? null,
          caughtAt: rec?.created_at ?? null,
        };
      },
    );

    // 钓鱼达人 / 图鉴收集榜 Top 10
    const collectorRows = db
      .prepare(
        `SELECT l.user_id,
                u.nickname,
                COUNT(DISTINCT l.item_key) AS unlocked_count,
                COUNT(*) AS total_catches,
                MAX(CASE WHEN l.category = 'fish' THEN l.size_cm ELSE NULL END) AS best_fish_cm,
                MIN(l.created_at) AS first_caught_at
           FROM town_fishing_logs l
           JOIN users u ON u.id = l.user_id
          GROUP BY l.user_id
          ORDER BY unlocked_count DESC, total_catches DESC, first_caught_at ASC
          LIMIT 10`,
      )
      .all() as Array<{
      user_id: number;
      nickname: string;
      unlocked_count: number;
      total_catches: number;
      best_fish_cm: number | null;
      first_caught_at: number;
    }>;

    const collectors = collectorRows.map((row, idx) => ({
      rank: idx + 1,
      userId: row.user_id,
      nickname: row.nickname,
      unlockedCount: row.unlocked_count,
      totalCatalog: TOWN_FISHING_CATALOG.length,
      totalCatches: row.total_catches,
      bestFishCm: row.best_fish_cm ?? null,
    }));

    let myStats: {
      bestFishCm: number | null;
      bestFishName: string | null;
      bestFishIcon: string | null;
      unlockedCount: number;
      totalCatalog: number;
      totalCatches: number;
      topCatchRank: number | null;
    } | null = null;

    if (activeViewer) {
      const agg = db
        .prepare(
          `SELECT COUNT(DISTINCT item_key) AS unlocked_count,
                  COUNT(*) AS total_catches
             FROM town_fishing_logs
            WHERE user_id = ?`,
        )
        .get(activeViewer.id) as { unlocked_count: number; total_catches: number };

      const myBest = db
        .prepare(
          `SELECT id, item_key, size_cm, created_at
             FROM town_fishing_logs
            WHERE user_id = ? AND category = 'fish' AND size_cm IS NOT NULL
            ORDER BY size_cm DESC, created_at ASC, id ASC
            LIMIT 1`,
        )
        .get(activeViewer.id) as
        | { id: number; item_key: string; size_cm: number; created_at: number }
        | undefined;

      let topCatchRank: number | null = null;
      if (myBest) {
        const better = db
          .prepare(
            `SELECT COUNT(*) AS c
               FROM town_fishing_logs
              WHERE category = 'fish'
                AND size_cm IS NOT NULL
                AND (size_cm > ? OR (size_cm = ? AND (created_at < ? OR (created_at = ? AND id < ?))))`,
          )
          .get(myBest.size_cm, myBest.size_cm, myBest.created_at, myBest.created_at, myBest.id) as {
          c: number;
        };
        topCatchRank = better.c + 1;
      }

      const bestDef = myBest ? TOWN_FISHING_CATALOG_MAP.get(myBest.item_key) : undefined;
      myStats = {
        bestFishCm: myBest?.size_cm ?? null,
        bestFishName: bestDef?.name ?? null,
        bestFishIcon: bestDef?.icon ?? null,
        unlockedCount: agg.unlocked_count,
        totalCatalog: TOWN_FISHING_CATALOG.length,
        totalCatches: agg.total_catches,
        topCatchRank,
      };
    }

    return reply.send({
      ok: true,
      topCatches,
      speciesRecords,
      collectors,
      myStats,
    });
  });

  // ---------- 已登录接口：穿戴/卸下背包中的钓获限定服饰 ----------
  app.post('/api/town/inventory/:id/equip', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '物品ID');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const wantEquip = body.equip !== false;
    const db = getDb();

    const updated = db.transaction(() => {
      const ts = now();
      const wallet = ensureWallet(db, user.id, ts);
      const item = db
        .prepare('SELECT * FROM town_inventory_items WHERE id = ? AND user_id = ?')
        .get(id, user.id) as InventoryItemRow | undefined;

      if (!item) throw Errors.notFound('背包物品不存在');
      if (item.category !== 'apparel') {
        throw Errors.badRequest('只有钓获的限定服饰鞋帽可以穿戴上身', 'NOT_WEARABLE');
      }
      if (wantEquip && item.status !== 'owned') {
        throw Errors.conflict('该服饰已上架集市或已回收，无法穿戴', 'ITEM_NOT_AVAILABLE');
      }

      const nextApparel = wantEquip ? item.item_key : null;
      db.prepare(
        `UPDATE town_wallets
            SET equipped_fishing_apparel = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextApparel, ts, user.id);

      const snapshot = walletToCosmeticSnapshot({
        ...wallet,
        equipped_fishing_apparel: nextApparel,
      });

      return {
        itemId: item.id,
        itemKey: item.item_key,
        itemName: item.name,
        equipped: snapshot,
      };
    })();

    presence.syncUserCosmetics(user.id, updated.equipped);
    return reply.send({ ok: true, ...updated });
  });

  // ---------- 已登录接口：街区背包、图鉴与今日钓鱼状态 ----------
  app.get('/api/town/inventory', async (request, reply) => {
    const user = requireActive(request);
    const db = getDb();
    const ts = now();
    const today = beijingDayKey(ts);

    const rows = db
      .prepare(
        `SELECT i.*, l.id AS listing_id, l.price_coins AS listing_price, l.note AS listing_note
           FROM town_inventory_items i
           LEFT JOIN town_market_listings l
             ON l.item_id = i.id AND l.status = 'active'
          WHERE i.user_id = ?
            AND i.status IN ('owned', 'listed')
          ORDER BY i.created_at DESC, i.id DESC`,
      )
      .all(user.id) as InventoryItemRow[];

    const logStats = db
      .prepare(
        `SELECT item_key, COUNT(*) AS caught_count, MAX(size_cm) AS best_size_cm
           FROM town_fishing_logs
          WHERE user_id = ?
          GROUP BY item_key`,
      )
      .all(user.id) as Array<{
      item_key: string;
      caught_count: number;
      best_size_cm: number | null;
    }>;

    const statsMap = new Map(logStats.map((s) => [s.item_key, s]));
    const catalog = TOWN_FISHING_CATALOG.map((def) => {
      const st = statsMap.get(def.key);
      return {
        key: def.key,
        category: def.category,
        rarity: def.rarity,
        name: def.name,
        icon: def.icon,
        description: def.description,
        minCm: def.minCm ?? null,
        maxCm: def.maxCm ?? null,
        basePrice: def.basePrice,
        unlocked: Boolean(st && st.caught_count > 0),
        caughtCount: st?.caught_count ?? 0,
        bestSizeCm: st?.best_size_cm ?? null,
      };
    });

    const todayRow = db
      .prepare('SELECT COUNT(*) AS c FROM town_fishing_logs WHERE user_id = ? AND day_key = ?')
      .get(user.id, today) as { c: number };

    const lastRow = db
      .prepare('SELECT MAX(created_at) AS last_at FROM town_fishing_logs WHERE user_id = ?')
      .get(user.id) as { last_at: number | null };

    const nextCastAt =
      lastRow.last_at != null ? lastRow.last_at + TOWN_FISHING_COOLDOWN_SEC * 1000 : null;
    const cooldownRemainingSec =
      nextCastAt != null && nextCastAt > ts ? Math.ceil((nextCastAt - ts) / 1000) : 0;

    return reply.send({
      ok: true,
      items: rows.map(serializeInventoryItem),
      catalog,
      unlockedCount: catalog.filter((c) => c.unlocked).length,
      totalCount: catalog.length,
      fishingTodayCount: todayRow.c,
      fishingRemaining: Math.max(0, TOWN_FISHING_DAILY_LIMIT - todayRow.c),
      dailyLimit: TOWN_FISHING_DAILY_LIMIT,
      cooldownSec: TOWN_FISHING_COOLDOWN_SEC,
      nextCastAt: cooldownRemainingSec > 0 ? nextCastAt : null,
      cooldownRemainingSec,
    });
  });

  // ---------- 已登录接口：单件物品一键回收换币（严格防并发双卖） ----------
  app.post('/api/town/inventory/:id/recycle', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '物品ID');
    const db = getDb();

    const result = db.transaction(() => {
      const ts = now();
      const item = db
        .prepare('SELECT * FROM town_inventory_items WHERE id = ? AND user_id = ?')
        .get(id, user.id) as InventoryItemRow | undefined;
      if (!item) throw Errors.notFound('背包物品不存在');

      const upd = db
        .prepare(
          `UPDATE town_inventory_items
              SET status = 'recycled', updated_at = ?
            WHERE id = ? AND user_id = ? AND status = 'owned'`,
        )
        .run(ts, id, user.id);

      if (upd.changes !== 1) {
        throw Errors.conflict('该物品已回收、已上架集市或不可操作', 'ITEM_NOT_AVAILABLE');
      }

      const wallet = ensureWallet(db, user.id, ts);
      const nextCoins = wallet.coins + item.recycle_price;
      const nextTotal = wallet.total_earned + item.recycle_price;

      db.prepare(
        `UPDATE town_wallets
            SET coins = ?, total_earned = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextCoins, nextTotal, ts, user.id);

      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'recycle_item', ?, ?)`,
      ).run(user.id, item.recycle_price, nextCoins, String(item.id), ts);

      const unequippedSnapshot = reconcileEquippedFishingApparel(db, user.id, ts);

      return {
        itemId: item.id,
        itemName: item.name,
        earned: item.recycle_price,
        coins: nextCoins,
        total_earned: nextTotal,
        unequippedSnapshot,
      };
    })();

    if (result.unequippedSnapshot) {
      presence.syncUserCosmetics(user.id, result.unequippedSnapshot);
    }

    return reply.send({
      ok: true,
      itemId: result.itemId,
      itemName: result.itemName,
      earned: result.earned,
      coins: result.coins,
      total_earned: result.total_earned,
      unequippedFishingApparel: Boolean(result.unequippedSnapshot),
    });
  });

  // ---------- 已登录接口：批量回收背包物品（按 ids 或 rarity） ----------
  app.post('/api/town/inventory/recycle-batch', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;

    let filterIds: number[] | null = null;
    if (body.ids !== undefined) {
      if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 200) {
        throw Errors.badRequest('ids 必须为 1–200 个正整数 ID', 'INVALID_IDS');
      }
      const uniqueIds = new Set<number>();
      for (const rawId of body.ids) {
        if (typeof rawId !== 'number' || !Number.isSafeInteger(rawId) || rawId <= 0) {
          throw Errors.badRequest('ids 包含非法物品 ID', 'INVALID_IDS');
        }
        uniqueIds.add(rawId);
      }
      filterIds = [...uniqueIds];
    }

    let filterRarity: FishingRarity | null = null;
    if (body.rarity !== undefined && body.rarity !== null && body.rarity !== '') {
      if (typeof body.rarity !== 'string' || !VALID_FISHING_RARITY_SET.has(body.rarity)) {
        throw Errors.badRequest('无效的稀有度筛选', 'INVALID_RARITY');
      }
      filterRarity = body.rarity as FishingRarity;
    }

    if (!filterIds && !filterRarity) {
      throw Errors.badRequest('请提供 ids 或 rarity 参数', 'INVALID_BATCH_PARAMS');
    }

    const db = getDb();
    const result = db.transaction(() => {
      const ts = now();
      const conditions = ['user_id = ?', "status = 'owned'"];
      const params: unknown[] = [user.id];

      if (filterIds) {
        conditions.push(`id IN (${filterIds.map(() => '?').join(', ')})`);
        params.push(...filterIds);
      }
      if (filterRarity) {
        conditions.push('rarity = ?');
        params.push(filterRarity);
      }

      const targets = db
        .prepare(`SELECT id, recycle_price FROM town_inventory_items WHERE ${conditions.join(' AND ')}`)
        .all(...params) as Array<{ id: number; recycle_price: number }>;

      if (targets.length === 0) {
        throw Errors.badRequest('没有符合条件的可回收物品', 'NO_RECYCLABLE_ITEMS');
      }

      const targetIds = targets.map((t) => t.id);
      const upd = db
        .prepare(
          `UPDATE town_inventory_items
              SET status = 'recycled', updated_at = ?
            WHERE user_id = ?
              AND status = 'owned'
              AND id IN (${targetIds.map(() => '?').join(', ')})`,
        )
        .run(ts, user.id, ...targetIds);

      if (upd.changes !== targets.length) {
        throw Errors.conflict('部分物品状态已变化，请刷新后重试', 'ITEM_NOT_AVAILABLE');
      }

      const earned = targets.reduce((sum, t) => sum + t.recycle_price, 0);
      const wallet = ensureWallet(db, user.id, ts);
      const nextCoins = wallet.coins + earned;
      const nextTotal = wallet.total_earned + earned;

      db.prepare(
        `UPDATE town_wallets
            SET coins = ?, total_earned = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(nextCoins, nextTotal, ts, user.id);

      const refTag = filterRarity
        ? `batch:${filterRarity}:${targets.length}`
        : `batch:ids:${targets.length}`;
      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'recycle_item', ?, ?)`,
      ).run(user.id, earned, nextCoins, refTag, ts);

      const unequippedSnapshot = reconcileEquippedFishingApparel(db, user.id, ts);

      return {
        recycledCount: targets.length,
        recycledIds: targetIds,
        earned,
        coins: nextCoins,
        total_earned: nextTotal,
        unequippedSnapshot,
      };
    })();

    if (result.unequippedSnapshot) {
      presence.syncUserCosmetics(user.id, result.unequippedSnapshot);
    }

    return reply.send({
      ok: true,
      recycledCount: result.recycledCount,
      recycledIds: result.recycledIds,
      earned: result.earned,
      coins: result.coins,
      total_earned: result.total_earned,
      unequippedFishingApparel: Boolean(result.unequippedSnapshot),
    });
  });

  // ---------- 公开接口：浏览跳蚤市场在售挂单（游客免登录可用） ----------
  app.get('/api/town/market', async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const category =
      typeof query.category === 'string' && VALID_FISHING_CATEGORY_SET.has(query.category)
        ? query.category
        : '';
    const rarity =
      typeof query.rarity === 'string' && VALID_FISHING_RARITY_SET.has(query.rarity)
        ? query.rarity
        : '';
    const sortRaw = typeof query.sort === 'string' ? query.sort : 'newest';
    const keyword = typeof query.q === 'string' ? cleanText(query.q, 40) : '';
    const mine = query.mine === '1' || query.mine === 'true';

    const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
    const rawSize = Number.parseInt(String(query.size ?? '24'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const size =
      Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, MARKET_PAGE_MAX) : 24;
    const offset = (page - 1) * size;

    const viewer = currentUser(request);
    const activeViewer = viewer && viewer.status === 'active' ? viewer : null;

    if (mine && !activeViewer) {
      return reply.send({
        ok: true,
        page,
        size,
        total: 0,
        items: [],
        recentSold: [],
      });
    }

    const conditions = ["l.status = 'active'", "i.status = 'listed'"];
    const params: unknown[] = [];

    if (mine && activeViewer) {
      conditions.push('l.seller_id = ?');
      params.push(activeViewer.id);
    }
    if (category) {
      conditions.push('i.category = ?');
      params.push(category);
    }
    if (rarity) {
      conditions.push('i.rarity = ?');
      params.push(rarity);
    }
    if (keyword) {
      conditions.push('(i.name LIKE ? OR l.note LIKE ? OR l.seller_nickname LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }

    let orderSql = 'l.created_at DESC, l.id DESC';
    if (sortRaw === 'price_asc') {
      orderSql = 'l.price_coins ASC, l.id DESC';
    } else if (sortRaw === 'price_desc') {
      orderSql = 'l.price_coins DESC, l.id DESC';
    } else if (sortRaw === 'rarity') {
      orderSql = `CASE i.rarity
        WHEN 'legendary' THEN 5
        WHEN 'epic' THEN 4
        WHEN 'rare' THEN 3
        WHEN 'uncommon' THEN 2
        ELSE 1 END DESC, l.created_at DESC, l.id DESC`;
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const db = getDb();

    const total = (
      db
        .prepare(
          `SELECT COUNT(*) AS c
             FROM town_market_listings l
             JOIN town_inventory_items i ON i.id = l.item_id
             ${where}`,
        )
        .get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT l.*,
                i.item_key, i.category, i.rarity, i.name, i.icon, i.description,
                i.size_cm, i.recycle_price, i.caught_weather, i.caught_period
           FROM town_market_listings l
           JOIN town_inventory_items i ON i.id = l.item_id
           ${where}
          ORDER BY ${orderSql}
          LIMIT ? OFFSET ?`,
      )
      .all(...params, size, offset) as MarketListingJoinRow[];

    let recentSold: ReturnType<typeof serializeMarketListing>[] = [];
    if (mine && activeViewer) {
      const soldRows = db
        .prepare(
          `SELECT l.*,
                  i.item_key, i.category, i.rarity, i.name, i.icon, i.description,
                  i.size_cm, i.recycle_price, i.caught_weather, i.caught_period
             FROM town_market_listings l
             JOIN town_inventory_items i ON i.id = l.item_id
            WHERE l.seller_id = ? AND l.status = 'sold'
            ORDER BY l.sold_at DESC, l.id DESC
            LIMIT 20`,
        )
        .all(activeViewer.id) as MarketListingJoinRow[];
      recentSold = soldRows.map(serializeMarketListing);
    }

    return reply.send({
      ok: true,
      page,
      size,
      total,
      items: rows.map(serializeMarketListing),
      recentSold,
    });
  });

  // ---------- 已登录接口：上架背包物品到跳蚤市场 ----------
  app.post('/api/town/market/listings', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const body = (request.body ?? {}) as Record<string, unknown>;

    const itemId = parsePositiveInt(body.item_id, '物品ID');
    const rawPrice = body.price_coins;
    if (
      typeof rawPrice !== 'number' ||
      !Number.isSafeInteger(rawPrice) ||
      rawPrice < TOWN_MARKET_MIN_PRICE ||
      rawPrice > TOWN_MARKET_MAX_PRICE
    ) {
      throw Errors.badRequest(
        `售价必须是 ${TOWN_MARKET_MIN_PRICE} 至 ${TOWN_MARKET_MAX_PRICE} 之间的整数`,
        'INVALID_PRICE',
      );
    }
    const note = cleanText(body.note, 60);

    const db = getDb();
    const txResult = db.transaction(() => {
      const ts = now();
      const activeCount = (
        db
          .prepare(
            "SELECT COUNT(*) AS c FROM town_market_listings WHERE seller_id = ? AND status = 'active'",
          )
          .get(user.id) as { c: number }
      ).c;

      if (activeCount >= TOWN_MARKET_MAX_ACTIVE_LISTINGS) {
        throw Errors.conflict(
          `同时上架摊位最多 ${TOWN_MARKET_MAX_ACTIVE_LISTINGS} 件，请先下架或等待售出`,
          'MARKET_LISTING_LIMIT',
        );
      }

      const item = db
        .prepare('SELECT * FROM town_inventory_items WHERE id = ? AND user_id = ?')
        .get(itemId, user.id) as InventoryItemRow | undefined;
      if (!item) throw Errors.notFound('背包物品不存在');

      const upd = db
        .prepare(
          `UPDATE town_inventory_items
              SET status = 'listed', updated_at = ?
            WHERE id = ? AND user_id = ? AND status = 'owned'`,
        )
        .run(ts, itemId, user.id);

      if (upd.changes !== 1) {
        throw Errors.conflict('该物品已上架、已售出或已回收', 'ITEM_NOT_AVAILABLE');
      }

      const ins = db
        .prepare(
          `INSERT INTO town_market_listings
             (item_id, seller_id, seller_nickname, price_coins, note, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
        )
        .run(itemId, user.id, user.nickname, rawPrice, note, ts, ts);

      const row = db
        .prepare(
          `SELECT l.*,
                  i.item_key, i.category, i.rarity, i.name, i.icon, i.description,
                  i.size_cm, i.recycle_price, i.caught_weather, i.caught_period
             FROM town_market_listings l
             JOIN town_inventory_items i ON i.id = l.item_id
            WHERE l.id = ?`,
        )
        .get(Number(ins.lastInsertRowid)) as MarketListingJoinRow;

      const unequippedSnapshot = reconcileEquippedFishingApparel(db, user.id, ts);

      return {
        listing: serializeMarketListing(row),
        unequippedSnapshot,
      };
    })();

    if (txResult.unequippedSnapshot) {
      presence.syncUserCosmetics(user.id, txResult.unequippedSnapshot);
    }
    presence.broadcastMarketUpdated({ action: 'listed', listingId: txResult.listing.id });
    return reply.send({
      ok: true,
      listing: txResult.listing,
      unequippedFishingApparel: Boolean(txResult.unequippedSnapshot),
    });
  });

  // ---------- 已登录接口：卖家下架自己的在售挂单 ----------
  app.post('/api/town/market/listings/:id/cancel', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '挂单ID');
    const db = getDb();

    const result = db.transaction(() => {
      const ts = now();
      const listing = db
        .prepare('SELECT * FROM town_market_listings WHERE id = ?')
        .get(id) as
        | { id: number; item_id: number; seller_id: number; status: string }
        | undefined;

      if (!listing) throw Errors.notFound('集市挂单不存在');
      if (listing.seller_id !== user.id) {
        throw Errors.forbidden('只能下架自己发布的摊位物品');
      }

      const upd = db
        .prepare(
          `UPDATE town_market_listings
              SET status = 'cancelled', updated_at = ?
            WHERE id = ? AND seller_id = ? AND status = 'active'`,
        )
        .run(ts, id, user.id);

      if (upd.changes !== 1) {
        throw Errors.conflict('该挂单已售出或已下架', 'LISTING_NOT_ACTIVE');
      }

      db.prepare(
        `UPDATE town_inventory_items
            SET status = 'owned', updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'listed'`,
      ).run(ts, listing.item_id, user.id);

      return { listingId: id, itemId: listing.item_id };
    })();

    presence.broadcastMarketUpdated({ action: 'cancelled', listingId: result.listingId });
    return reply.send({ ok: true, ...result });
  });

  // ---------- 已登录接口：原子购买跳蚤市场挂单（杜绝自买与并发双买） ----------
  app.post('/api/town/market/listings/:id/buy', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parsePositiveInt((request.params as Record<string, unknown>).id, '挂单ID');
    const db = getDb();

    const txResult = db.transaction(() => {
      const ts = now();
      const listing = db
        .prepare(
          `SELECT l.*,
                  i.name AS item_name, i.icon AS item_icon
             FROM town_market_listings l
             JOIN town_inventory_items i ON i.id = l.item_id
            WHERE l.id = ?`,
        )
        .get(id) as
        | {
            id: number;
            item_id: number;
            seller_id: number;
            seller_nickname: string;
            price_coins: number;
            status: string;
            item_name: string;
            item_icon: string;
          }
        | undefined;

      if (!listing) throw Errors.notFound('集市挂单不存在');
      if (listing.seller_id === user.id) {
        throw Errors.badRequest('不能购买自己上架的物品', 'CANNOT_BUY_OWN_LISTING');
      }
      if (listing.status !== 'active') {
        throw Errors.conflict('该物品已售出或已下架', 'LISTING_NOT_ACTIVE');
      }

      const buyerWallet = ensureWallet(db, user.id, ts);
      if (buyerWallet.coins < listing.price_coins) {
        throw Errors.badRequest(
          `街区币不足，该物品售价 ${listing.price_coins} 币`,
          'INSUFFICIENT_COINS',
        );
      }

      // 关键条件更新：仅当 status='active' 时成交，彻底杜绝并发双买
      const soldUpd = db
        .prepare(
          `UPDATE town_market_listings
              SET status = 'sold', buyer_id = ?, buyer_nickname = ?, sold_at = ?, updated_at = ?
            WHERE id = ? AND status = 'active'`,
        )
        .run(user.id, user.nickname, ts, ts, id);

      if (soldUpd.changes !== 1) {
        throw Errors.conflict('手慢一步，该物品刚刚被其他居民买走了', 'LISTING_ALREADY_SOLD');
      }

      // 扣买家币（带余额防负条件）
      const buyerDeduct = db
        .prepare(
          `UPDATE town_wallets
              SET coins = coins - ?, updated_at = ?
            WHERE user_id = ? AND coins >= ?`,
        )
        .run(listing.price_coins, ts, user.id, listing.price_coins);

      if (buyerDeduct.changes !== 1) {
        throw Errors.badRequest('街区币不足', 'INSUFFICIENT_COINS');
      }

      const buyerNextCoins = buyerWallet.coins - listing.price_coins;
      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'market_buy', ?, ?)`,
      ).run(user.id, -listing.price_coins, buyerNextCoins, String(listing.id), ts);

      // 给卖家加币
      const sellerWallet = ensureWallet(db, listing.seller_id, ts);
      const sellerNextCoins = sellerWallet.coins + listing.price_coins;
      const sellerNextTotal = sellerWallet.total_earned + listing.price_coins;
      db.prepare(
        `UPDATE town_wallets
            SET coins = ?, total_earned = ?, updated_at = ?
          WHERE user_id = ?`,
      ).run(sellerNextCoins, sellerNextTotal, ts, listing.seller_id);

      db.prepare(
        `INSERT INTO town_ledger (user_id, delta, balance_after, reason, ref_id, created_at)
         VALUES (?, ?, ?, 'market_sell', ?, ?)`,
      ).run(listing.seller_id, listing.price_coins, sellerNextCoins, String(listing.id), ts);

      // 物品归属权原子转移给买家并恢复 owned
      const transfer = db
        .prepare(
          `UPDATE town_inventory_items
              SET user_id = ?, status = 'owned', updated_at = ?
            WHERE id = ? AND status = 'listed'`,
        )
        .run(user.id, ts, listing.item_id);

      if (transfer.changes !== 1) {
        throw Errors.conflict('物品状态异常，交易已取消', 'ITEM_NOT_AVAILABLE');
      }

      return {
        listingId: listing.id,
        itemId: listing.item_id,
        itemName: listing.item_name,
        itemIcon: listing.item_icon,
        priceCoins: listing.price_coins,
        sellerId: listing.seller_id,
        sellerNickname: listing.seller_nickname,
        sellerCoins: sellerNextCoins,
        coins: buyerNextCoins,
      };
    })();

    presence.notifyWalletUpdated(
      txResult.sellerId,
      txResult.sellerCoins,
      txResult.priceCoins,
      `集市售出「${txResult.itemName}」给 ${user.nickname}`,
      'market_sell',
    );
    presence.broadcastMarketUpdated({ action: 'sold', listingId: txResult.listingId });

    return reply.send({
      ok: true,
      listingId: txResult.listingId,
      itemId: txResult.itemId,
      itemName: txResult.itemName,
      itemIcon: txResult.itemIcon,
      priceCoins: txResult.priceCoins,
      coins: txResult.coins,
    });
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
      weather: weatherEngine.getCurrent(ts),
      weatherCatalog: TOWN_WEATHER_CATALOG,
      slots,
      pendingOrders: pendingOrders.map(serializeOrder),
      recentOrders: recentOrders.map(serializeOrder),
      notices,
    });
  });

  // ---------- 管理员手动切换全街区动态天气 ----------
  app.post('/api/admin/town/weather', async (request, reply) => {
    assertCsrf(request);
    const admin = requireAdmin(request);
    const body = (request.body ?? {}) as Record<string, unknown>;

    if (!isTownWeatherKind(body.kind)) {
      throw Errors.badRequest('不支持的天气类型', 'INVALID_WEATHER');
    }

    const rawDuration = body.duration_minutes ?? 10;
    const durationMin =
      typeof rawDuration === 'number'
        ? rawDuration
        : Number.parseInt(String(rawDuration), 10);
    if (!Number.isFinite(durationMin) || durationMin < 1 || durationMin > 60) {
      throw Errors.badRequest('持续分钟数需在 1 至 60 之间', 'INVALID_DURATION');
    }

    const weather = weatherEngine.setWeather(body.kind, Math.round(durationMin));

    writeAudit({
      actorId: admin.id,
      action: 'admin.town.weather.set',
      targetType: 'town_weather',
      targetId: weather.kind,
      detail: { label: weather.label, durationMinutes: Math.round(durationMin), endsAt: weather.endsAt },
      ip: request.ip,
    });

    return reply.send({ ok: true, weather });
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
