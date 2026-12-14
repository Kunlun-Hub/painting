// 统一 API 客户端：同源请求，cookie 自动携带；写操作自动带上 csrf 头
export interface ApiError {
  status: number;
  code: string;
  message: string;
}

export class HttpError extends Error implements ApiError {
  status: number;
  code: string;
  payload: Record<string, unknown>;

  constructor(status: number, code: string, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();

  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body != null) {
    headers.set('Content-Type', 'application/json');
  }
  // 写操作带上双提交 csrf token
  if (!SAFE_METHODS.has(method)) {
    const csrf = readCookie('csrf');
    if (csrf) headers.set('x-csrf-token', csrf);
  }

  const response = await fetch(path, {
    ...init,
    // 必须放在 init 之后：调用方若传了 credentials 也不允许覆盖成 omit
    credentials: 'same-origin',
    headers,
  });

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const data = (body ?? {}) as Record<string, unknown>;
    throw new HttpError(
      response.status,
      typeof data.code === 'string' ? data.code : 'REQUEST_FAILED',
      typeof data.message === 'string' ? data.message : `请求失败（${response.status}）`,
      data,
    );
  }

  return body as T;
}

export interface HealthResponse {
  ok: boolean;
  db: 'up' | 'down';
  version: string;
}

export interface PublicUser {
  id: number;
  email: string;
  nickname: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'rejected' | 'banned';
}

export interface ZooStroke {
  tool: 'brush' | 'eraser';
  color: string;
  width: number;
  opacity: number;
  points: number[];
  style?: string;
  widths?: number[];
}

export interface ZooItem {
  id: number;
  title: string;
  author: string;
  /** 累计点赞数，用于选出「涂鸦之王」 */
  like_count: number;
  /** 累计点踩数，用于选出「乌云倒霉蛋」 */
  dislike_count: number;
  /** 「王的祝福」到期时间（毫秒）；null 表示没有圣盾 */
  blessed_until: number | null;
  /** 「王的跟班」到期时间（毫秒）；null 表示不是跟班 */
  follower_until: number | null;
  /** 服务端生成的透明底 webp 地址，直接用于 <img> */
  image_url: string;
}

/** 赞 / 踩接口的统一返回：当前状态 + 今日剩余次数 */
export interface VoteState {
  ok: true;
  liked: boolean;
  disliked: boolean;
  like_count: number;
  dislike_count: number;
  like_remaining: number;
  dislike_remaining: number;
  daily_limit: number;
}

/** 王的祝福 / 驱散：今日剩余次数 */
export interface BlessingQuota {
  ok: true;
  bless_remaining: number;
  dispel_remaining: number;
  daily_limit: number;
}

/** 祝福接口返回 */
export interface BlessingResult extends BlessingQuota {
  artwork_id: number;
  blessed_until: number | null;
}

/** 驱散接口返回：圣盾和跟班效果会一起被清掉 */
export interface DispelResult extends BlessingQuota {
  artwork_id: number;
  blessed_until: null;
  follower_until: null;
  cleared_blessing: boolean;
  cleared_follower: boolean;
}

/** 王的跟班：今日剩余次数 */
export interface FollowerQuota {
  ok: true;
  follow_remaining: number;
  daily_limit: number;
}

export interface HallInviteResult {
  ok: true;
  token: string;
  expires_at: number;
  /** 前端路由路径，token 放在 hash 里 */
  path: string;
}

export interface HallInviteView {
  ok: true;
  owner: { id: number; nickname: string };
  expires_at: number;
  artworks: Array<{ id: number; title: string; status: 'draft' | 'published' | 'removed' }>;
}

/** 公开的私人展厅（无需邀请链接） */
export interface HallPublicView {
  ok: true;
  owner: { id: number; nickname: string };
  artworks: Array<{ id: number; title: string; status: 'draft' | 'published' | 'removed' }>;
}

export interface HallGameStats {
  game: 'graffiti' | 'lts';
  plays: number;
  wins: number;
  win_rate: number;
  xp: number;
  level: number;
  level_ups: number;
  best_rank: number | null;
}

export interface HallLeaderboardEntry {
  rank: number;
  nickname: string;
  plays: number;
  wins: number;
  win_rate: number;
  level: number;
}

export interface HallGameRoomPlayer {
  user_id: number;
  nickname: string;
  color: string;
  connected: boolean;
}

export interface HallGameRoom {
  id: string;
  game: 'graffiti' | 'lts';
  host_id: number;
  host_nickname: string;
  max_players: number;
  duration: number;
  layers: number;
  phase: 'waiting' | 'countdown' | 'playing' | 'results';
  players: HallGameRoomPlayer[];
}

/** 设置跟班接口返回 */
export interface FollowerResult extends FollowerQuota {
  artwork_id: number;
  follower_until: number;
}

export interface CommentItem {
  id: number;
  body: string;
  created_at: number;
  author: string;
  author_role: 'user' | 'admin';
  is_mine: boolean;
}

export interface GalleryItem {
  id: number;
  title: string;
  author: string;
  /** 作者用户 ID，用于从公共展厅进入其私人展厅（公共作品列表提供） */
  user_id?: number;
  /** 作者的私人展厅是否公开（0 / 1，公共作品列表提供） */
  hall_public?: number;
  created_at: number;
  like_count: number;
  favorite_count: number;
  liked: boolean;
  favorited: boolean;
}

export interface ArtworkDetail {
  id: number;
  title: string;
  author: string;
  status: 'draft' | 'published' | 'removed';
  is_owner: boolean;
  canvas_json: unknown;
  like_count: number;
  dislike_count: number;
  favorite_count: number;
  liked: boolean;
  disliked: boolean;
  favorited: boolean;
  like_remaining: number;
  dislike_remaining: number;
  daily_limit: number;
  created_at: number;
  updated_at: number;
}

export interface AdminArtworkItem {
  id: number;
  title: string;
  status: 'draft' | 'published' | 'removed';
  user_id: number;
  created_at: number;
  updated_at: number;
  author: string | null;
  author_email: string | null;
  in_zoo: number;
  zoo_blocked: number;
}

export interface AdminUser {
  id: number;
  email: string;
  nickname: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'rejected' | 'banned';
  review_note: string | null;
  reviewed_by: number | null;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface AdminStats {
  ok: true;
  pending: number;
  users: number;
  artworks: number;
  today: number;
}

export interface AuditLogItem {
  id: number;
  actor_id: number | null;
  actor_nickname: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: string | null;
  ip: string | null;
  created_at: number;
}

export interface TownBillboardOrder {
  id: number;
  slot_id: string;
  slot_name?: string;
  user_id: number | null;
  owner_nickname: string | null;
  source: 'admin_direct' | 'user_apply';
  content_type: 'custom' | 'artwork';
  artwork_id: number | null;
  title: string;
  subtitle: string;
  badge: string;
  bg_color: string;
  accent_color: string;
  image_url: string | null;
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
}

export interface TownBillboardSlot {
  id: string;
  name: string;
  zone: 'plaza' | 'avenue' | 'gallery' | 'arcade' | 'park';
  tier: 'mega' | 'large' | 'standard' | 'poster';
  x: number;
  y: number;
  w: number;
  h: number;
  price_coins: number;
  duration_days: number;
  sort_order: number;
  order: TownBillboardOrder | null;
}

export interface TownJobDef {
  key: 'gallery_guide' | 'flyer_runner' | 'neon_fixer' | 'pixel_barista';
  name: string;
  description: string;
  actionLabel: string;
  rewardCoins: number;
  cooldownSec: number;
  x: number;
  y: number;
  color: string;
}

export interface TownCosmeticDef {
  key: string;
  category: 'hat' | 'title' | 'aura' | 'outfit' | 'vehicle';
  name: string;
  description: string;
  price: number;
  previewColor: string;
  badgeText?: string;
  speedMultiplier?: number;
  hasHeadlight?: boolean;
  trailKind?: 'dust' | 'sparkle';
}

export interface TownTrackDef {
  id: string;
  title: string;
  mood: string;
  bpm: number;
  costCoins: number;
  durationSec: number;
}

export interface TownNotice {
  id: number;
  user_id: number;
  nickname: string;
  content: string;
  color: string;
  pinned: number;
  created_at: number;
}

export interface TownJukeboxEntry {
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

export type TownWeatherKind = 'sunny' | 'breezy' | 'cloudy' | 'rain' | 'storm' | 'fog';
export type TownTimePeriod = 'dawn' | 'day' | 'dusk' | 'night';

export interface TownWeatherState {
  kind: TownWeatherKind;
  label: string;
  icon: string;
  startedAt: number;
  endsAt: number;
  durationMs: number;
  fishingBonusText: string;
}

export interface TownWeatherMeta {
  kind: TownWeatherKind;
  label: string;
  icon: string;
  minMinutes: number;
  maxMinutes: number;
  weight: number;
  fishingBonusText: string;
}

export type TownFishingCategory = 'fish' | 'apparel' | 'antique' | 'curio';
export type TownFishingRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type TownFishingGrade = 'normal' | 'good' | 'perfect';

export interface TownInventoryItem {
  id: number;
  item_key: string;
  category: TownFishingCategory;
  rarity: TownFishingRarity;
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

export interface TownFishingCatalogEntry {
  key: string;
  category: TownFishingCategory;
  rarity: TownFishingRarity;
  name: string;
  icon: string;
  description: string;
  minCm: number | null;
  maxCm: number | null;
  basePrice: number;
  unlocked: boolean;
  caughtCount: number;
  bestSizeCm: number | null;
}

export interface TownFishingCastResponse {
  ok: true;
  item: TownInventoryItem;
  isNewCatalog: boolean;
  isNewRecord: boolean;
  previousBestCm: number | null;
  grade: TownFishingGrade;
  weather: TownWeatherState;
  period: TownTimePeriod;
  fishingTodayCount: number;
  fishingRemaining: number;
  dailyLimit: number;
  cooldownSec: number;
  nextCastAt: number;
}

export interface TownInventoryResponse {
  ok: true;
  items: TownInventoryItem[];
  catalog: TownFishingCatalogEntry[];
  unlockedCount: number;
  totalCount: number;
  fishingTodayCount: number;
  fishingRemaining: number;
  dailyLimit: number;
  cooldownSec: number;
  nextCastAt: number | null;
  cooldownRemainingSec: number;
}

export interface TownMarketListing {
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
  item: {
    id: number;
    item_key: string;
    category: TownFishingCategory;
    rarity: TownFishingRarity;
    name: string;
    icon: string;
    description: string;
    size_cm: number | null;
    recycle_price: number;
    caught_weather: string | null;
    caught_period: string | null;
  };
}

export interface TownMarketListResponse {
  ok: true;
  page: number;
  size: number;
  total: number;
  items: TownMarketListing[];
  recentSold: TownMarketListing[];
}

export interface TownBootstrapResponse {
  ok: true;
  serverTime: number;
  world: { width: number; height: number; spawnX: number; spawnY: number };
  onlineCount: number;
  weather: TownWeatherState;
  fishingCatalogCount: number;
  fishingDailyLimit: number;
  fishingCooldownSec: number;
  slots: TownBillboardSlot[];
  jukebox: {
    current: TownJukeboxEntry | null;
    queue: TownJukeboxEntry[];
  };
  notices: TownNotice[];
  jobs: TownJobDef[];
  cosmetics: TownCosmeticDef[];
  tracks: TownTrackDef[];
  avatarColors: string[];
  dailyWorkLimit: number;
}

export interface TownFishingTopCatch {
  rank: number;
  userId: number;
  nickname: string;
  itemKey: string;
  name: string;
  icon: string;
  rarity: TownFishingRarity;
  sizeCm: number;
  caughtWeather: string | null;
  caughtPeriod: string | null;
  caughtAt: number;
}

export interface TownFishingSpeciesRecord {
  itemKey: string;
  name: string;
  icon: string;
  rarity: TownFishingRarity;
  minCm: number | null;
  maxCm: number | null;
  recordSizeCm: number | null;
  holderUserId: number | null;
  holderNickname: string | null;
  caughtAt: number | null;
}

export interface TownFishingCollectorEntry {
  rank: number;
  userId: number;
  nickname: string;
  unlockedCount: number;
  totalCatalog: number;
  totalCatches: number;
  bestFishCm: number | null;
}

export interface TownFishingLeaderboardResponse {
  ok: true;
  topCatches: TownFishingTopCatch[];
  speciesRecords: TownFishingSpeciesRecord[];
  collectors: TownFishingCollectorEntry[];
  myStats: {
    bestFishCm: number | null;
    bestFishName: string | null;
    bestFishIcon: string | null;
    unlockedCount: number;
    totalCatalog: number;
    totalCatches: number;
    topCatchRank: number | null;
  } | null;
}

export interface TownWallet {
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
  riding_vehicle: boolean;
  avatar_color: string;
}

export interface TownMeResponse {
  ok: true;
  wallet: TownWallet;
  checkedInToday: boolean;
  nextCheckinReward: number;
  workTodayCount: number;
  workRemaining: number;
  dailyWorkLimit: number;
  jobCooldowns: Record<string, number>;
  ownedCosmetics: string[];
  myOrders: TownBillboardOrder[];
  myPublishedArtworks: Array<{ id: number; title: string; updated_at: number }>;
}

export interface AdminTownOverviewResponse {
  ok: true;
  stats: {
    totalSlots: number;
    activeSlots: number;
    pendingOrders: number;
    totalImpressions: number;
    totalClicks: number;
    ctr: number;
  };
  weather: TownWeatherState;
  weatherCatalog: TownWeatherMeta[];
  slots: TownBillboardSlot[];
  pendingOrders: TownBillboardOrder[];
  recentOrders: TownBillboardOrder[];
  notices: TownNotice[];
}

export interface AdminTownWalletItem {
  user_id: number;
  nickname: string;
  email: string;
  role: 'user' | 'admin';
  status: 'pending' | 'active' | 'rejected' | 'banned';
  coins: number;
  total_earned: number;
  checkin_streak: number;
  updated_at: number | null;
  wallet_initialized: boolean;
}

export interface AdminTownLedgerItem {
  id: number;
  delta: number;
  balance_after: number;
  reason: string;
  ref_id: string | null;
  created_at: number;
}

function adminUserAction(id: number, action: 'approve' | 'reject' | 'ban' | 'unban', note?: string) {
  return request<{ ok: true; status: string }>(`/api/admin/users/${id}/${action}`, {
    method: 'POST',
    body: JSON.stringify(note ? { note } : {}),
  });
}

export const api = {
  health: () => request<HealthResponse>('/api/health'),

  register: (input: { email: string; nickname: string; password: string }) =>
    request<{ ok: true; message: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  login: (input: { email: string; password: string; remember?: boolean }) =>
    request<{ ok: true; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),

  me: () => request<{ ok: true; user: PublicUser }>('/api/auth/me'),

  forgot: (email: string) =>
    request<{ ok: true; message: string }>('/api/auth/forgot', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  reset: (input: { email: string; code: string; password: string }) =>
    request<{ ok: true; message: string }>('/api/auth/reset', {
      method: 'POST',
      body: JSON.stringify({ email: input.email, code: input.code, password: input.password }),
    }),

  gallery: (input: { page?: number; size?: number; sort?: 'latest' | 'hot' } = {}) =>
    request<{
      ok: true;
      page: number;
      size: number;
      total: number;
      items: GalleryItem[];
    }>(
      `/api/artworks?page=${input.page ?? 1}&size=${input.size ?? 24}` +
        (input.sort ? `&sort=${input.sort}` : ''),
    ),

  artworkDetail: (id: number) => request<{ ok: true; artwork: ArtworkDetail }>(`/api/artworks/${id}`),

  like: (id: number) =>
    request<VoteState>(`/api/artworks/${id}/like`, {
      method: 'POST',
      body: '{}',
    }),

  dislike: (id: number) =>
    request<VoteState>(`/api/artworks/${id}/dislike`, {
      method: 'POST',
      body: '{}',
    }),

  /** 今日剩余的祝福 / 驱散次数 */
  blessingQuota: () => request<BlessingQuota>('/api/blessings/quota'),

  /** 对动物园里的涂鸦施加「王的祝福」（20 小时） */
  bless: (id: number) =>
    request<BlessingResult>(`/api/artworks/${id}/bless`, {
      method: 'POST',
      body: '{}',
    }),

  /** 驱散涂鸦身上的「王的祝福」和「王的跟班」 */
  dispel: (id: number) =>
    request<DispelResult>(`/api/artworks/${id}/dispel`, {
      method: 'POST',
      body: '{}',
    }),

  /** 今日剩余的「王的跟班」次数 */
  followerQuota: () => request<FollowerQuota>('/api/followers/quota'),

  /** 把动物园里的涂鸦设为「王的跟班」（20 小时） */
  follow: (id: number) =>
    request<FollowerResult>(`/api/artworks/${id}/follow`, {
      method: 'POST',
      body: '{}',
    }),

  favorite: (id: number) =>
    request<{ ok: true; favorited: boolean; favorite_count: number }>(`/api/artworks/${id}/favorite`, {
      method: 'POST',
      body: '{}',
    }),

  uploadAsset: (imageBase64: string) =>
    request<{
      ok: true;
      asset: { id: string; url: string; width: number; height: number; bytes: number };
    }>('/api/assets', {
      method: 'POST',
      body: JSON.stringify({ image_base64: imageBase64 }),
    }),

  favorites: (input: { page?: number; size?: number } = {}) =>
    request<{
      ok: true;
      page: number;
      size: number;
      total: number;
      items: GalleryItem[];
    }>(`/api/artworks/favorites?page=${input.page ?? 1}&size=${input.size ?? 24}`),

  comments: (artworkId: number, input: { page?: number; size?: number } = {}) =>
    request<{
      ok: true;
      page: number;
      size: number;
      total: number;
      items: CommentItem[];
    }>(`/api/artworks/${artworkId}/comments?page=${input.page ?? 1}&size=${input.size ?? 20}`),

  addComment: (artworkId: number, body: string) =>
    request<{ ok: true; comment: CommentItem }>(`/api/artworks/${artworkId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),

  deleteComment: (commentId: number) =>
    request<{ ok: true }>(`/api/comments/${commentId}`, { method: 'DELETE' }),

  resetLinkCheck: (token: string) =>
    request<{ ok: true; email: string; nickname: string; expires_at: number }>(
      `/api/auth/reset-link?token=${encodeURIComponent(token)}`,
    ),

  resetLinkSubmit: (token: string, password: string) =>
    request<{ ok: true; message: string }>('/api/auth/reset-link', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),

  createArtwork: (input: {
    title: string;
    canvas_json: string;
    image_base64: string;
    zoo_image_base64?: string;
  }) =>
    request<{ ok: true; id: number; status: string }>('/api/artworks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateArtwork: (
    id: number,
    input: {
      title?: string;
      canvas_json?: string;
      image_base64?: string;
      zoo_image_base64?: string;
    },
  ) =>
    request<{ ok: true; id: number; status: string }>(`/api/artworks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  publishArtwork: (id: number) =>
    request<{ ok: true; id: number; status: string }>(`/api/artworks/${id}/publish`, {
      method: 'POST',
      body: '{}',
    }),

  /** 下架（软删除，可恢复） */
  unpublishArtwork: (id: number) =>
    request<{ ok: true; id: number; status: string }>(`/api/artworks/${id}`, {
      method: 'DELETE',
    }),

  /** 重新上架 */
  restoreArtwork: (id: number) =>
    request<{ ok: true; id: number; status: string }>(`/api/artworks/${id}/restore`, {
      method: 'POST',
      body: '{}',
    }),

  /** 彻底删除：必须先下架，且标题要完全匹配 */
  purgeArtwork: (id: number, confirmTitle: string) =>
    request<{ ok: true; id: number }>(`/api/artworks/${id}/permanent`, {
      method: 'DELETE',
      body: JSON.stringify({ confirm_title: confirmTitle }),
    }),

  /** 抽象动物园（公开，无需登录） */
  zoo: (limit = 20) => request<{ ok: true; items: ZooItem[] }>(`/api/zoo?limit=${limit}`),

  /** 用户开关：是否加入动物园 */
  setZooMembership: (id: number, enabled: boolean) =>
    request<{ ok: true; id: number; in_zoo: boolean }>(`/api/artworks/${id}/zoo`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),

  /** 管理员踢出动物园 */
  adminKickZoo: (id: number) =>
    request<{ ok: true; id: number }>(`/api/admin/artworks/${id}/zoo-kick`, {
      method: 'POST',
      body: '{}',
    }),

  /** 管理员恢复进动物园 */
  adminRestoreZoo: (id: number) =>
    request<{ ok: true; id: number }>(`/api/admin/artworks/${id}/zoo-restore`, {
      method: 'POST',
      body: '{}',
    }),

  /** 用户主页 */
  profile: (nickname: string, input: { page?: number; size?: number } = {}) =>
    request<{
      ok: true;
      profile: {
        nickname: string;
        is_self: boolean;
        artwork_count: number;
        like_count: number;
        favorite_count: number;
      };
      page: number;
      size: number;
      total: number;
      items: GalleryItem[];
    }>(
      `/api/users/${encodeURIComponent(nickname)}/profile?page=${input.page ?? 1}&size=${input.size ?? 24}`,
    ),

  myArtworks: () =>
    request<{
      ok: true;
      items: Array<{
        id: number;
        title: string;
        status: 'draft' | 'published' | 'removed';
        has_image: boolean;
        in_zoo: boolean;
        zoo_blocked: boolean;
        created_at: number;
        updated_at: number;
      }>;
    }>('/api/artworks/mine'),

  /** 生成私密展厅邀请链接 */
  createHallInvite: () =>
    request<HallInviteResult>('/api/hall/invites', {
      method: 'POST',
      body: '{}',
    }),

  /** 解析邀请，拿到房主展厅作品（token 走请求体，不进 URL） */
  resolveHallInvite: (token: string) =>
    request<HallInviteView>('/api/hall/invites/resolve', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  /** 进入已公开的私人展厅 */
  resolvePublicHall: (userId: number) =>
    request<HallPublicView>(`/api/hall/public/${userId}`),

  /** 私人展厅公开开关 */
  hallSettings: () => request<{ ok: true; hall_public: boolean }>('/api/hall/settings'),

  updateHallSettings: (hallPublic: boolean) =>
    request<{ ok: true; hall_public: boolean }>('/api/hall/settings', {
      method: 'PUT',
      body: JSON.stringify({ hall_public: hallPublic }),
    }),

  /** 我的小游戏战绩 + 排行榜 */
  hallStats: () =>
    request<{
      ok: true;
      games: Record<'graffiti' | 'lts', HallGameStats>;
      leaderboards: Record<'graffiti' | 'lts', HallLeaderboardEntry[]>;
    }>('/api/hall/stats'),

  createGameRoom: (input: {
    game: 'graffiti' | 'lts';
    max_players?: number;
    duration?: number;
    layers?: number;
  }) =>
    request<{ ok: true; room: HallGameRoom }>('/api/hall/game/rooms', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listGameRooms: (game: 'graffiti' | 'lts') =>
    request<{ ok: true; rooms: HallGameRoom[] }>(`/api/hall/game/rooms?game=${game}`),

  joinGameRoom: (id: string) =>
    request<{ ok: true; room: HallGameRoom }>(
      `/api/hall/game/rooms/${encodeURIComponent(id)}/join`,
      { method: 'POST', body: '{}' },
    ),

  gameRoom: (id: string) =>
    request<{ ok: true; room: HallGameRoom }>(
      `/api/hall/game/rooms/${encodeURIComponent(id)}`,
    ),

  town: {
    bootstrap: () => request<TownBootstrapResponse>('/api/town/bootstrap'),

    me: () => request<TownMeResponse>('/api/town/me'),

    checkin: () =>
      request<{
        ok: true;
        reward: number;
        streak: number;
        coins: number;
        total_earned: number;
        day: string;
      }>('/api/town/checkin', { method: 'POST', body: '{}' }),

    work: (jobKey: string) =>
      request<{
        ok: true;
        jobKey: string;
        jobName: string;
        reward: number;
        coins: number;
        total_earned: number;
        workRemaining: number;
        cooldownSec: number;
      }>('/api/town/work', { method: 'POST', body: JSON.stringify({ job_key: jobKey }) }),

    buyCosmetic: (itemKey: string) =>
      request<{ ok: true; itemKey: string; coins: number }>('/api/town/shop/buy', {
        method: 'POST',
        body: JSON.stringify({ item_key: itemKey }),
      }),

    equipAvatar: (input: {
      hat?: string | null;
      title?: string | null;
      aura?: string | null;
      outfit?: string | null;
      fishing_apparel?: string | null;
      vehicle?: string | null;
      riding?: boolean;
      avatar_color?: string;
    }) =>
      request<{
        ok: true;
        equipped: {
          avatarColor: string;
          hat: string | null;
          title: string | null;
          aura: string | null;
          outfit: string | null;
          fishingApparel: string | null;
          vehicle: string | null;
          equippedVehicle: string | null;
          ridingVehicle: boolean;
        };
      }>('/api/town/avatar/equip', {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    toggleVehicle: (riding?: boolean) =>
      request<{
        ok: true;
        vehicle: string | null;
        riding: boolean;
        equipped: {
          avatarColor: string;
          hat: string | null;
          title: string | null;
          aura: string | null;
          outfit: string | null;
          fishingApparel: string | null;
          vehicle: string | null;
          equippedVehicle: string | null;
          ridingVehicle: boolean;
        };
      }>('/api/town/vehicle/toggle', {
        method: 'POST',
        body: JSON.stringify(riding === undefined ? {} : { riding }),
      }),

    applyBillboard: (
      slotId: string,
      input: {
        content_type: 'custom' | 'artwork';
        artwork_id?: number;
        title: string;
        subtitle?: string;
        badge?: string;
        bg_color?: string;
        accent_color?: string;
        link_url?: string;
        image_base64?: string;
      },
    ) =>
      request<{ ok: true; order: TownBillboardOrder; coins: number }>(
        `/api/town/billboards/${encodeURIComponent(slotId)}/apply`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),

    addNotice: (content: string, color: string) =>
      request<{ ok: true; notice: TownNotice }>('/api/town/notices', {
        method: 'POST',
        body: JSON.stringify({ content, color }),
      }),

    requestJukebox: (trackId: string, message: string) =>
      request<{ ok: true; entry: TownJukeboxEntry; coins: number }>('/api/town/jukebox/request', {
        method: 'POST',
        body: JSON.stringify({ track_id: trackId, message }),
      }),

    reportImpression: (slotId: string) =>
      request<{ ok: true; counted: boolean }>(
        `/api/town/billboards/${encodeURIComponent(slotId)}/impression`,
        { method: 'POST', body: '{}' },
      ),

    reportClick: (slotId: string) =>
      request<{ ok: true; counted: boolean }>(
        `/api/town/billboards/${encodeURIComponent(slotId)}/click`,
        { method: 'POST', body: '{}' },
      ),

    fishingCast: (grade: TownFishingGrade = 'normal') =>
      request<TownFishingCastResponse>('/api/town/fishing/cast', {
        method: 'POST',
        body: JSON.stringify({ grade }),
      }),

    fishingLeaderboard: () =>
      request<TownFishingLeaderboardResponse>('/api/town/fishing/leaderboard'),

    inventory: () => request<TownInventoryResponse>('/api/town/inventory'),

    equipInventoryItem: (id: number, equip = true) =>
      request<{
        ok: true;
        itemId: number;
        itemKey: string;
        itemName: string;
        equipped: {
          avatarColor: string;
          hat: string | null;
          title: string | null;
          aura: string | null;
          outfit: string | null;
          fishingApparel: string | null;
          vehicle: string | null;
        };
      }>(`/api/town/inventory/${id}/equip`, {
        method: 'POST',
        body: JSON.stringify({ equip }),
      }),

    recycleItem: (id: number) =>
      request<{
        ok: true;
        itemId: number;
        itemName: string;
        earned: number;
        coins: number;
        total_earned: number;
        unequippedFishingApparel?: boolean;
      }>(`/api/town/inventory/${id}/recycle`, { method: 'POST', body: '{}' }),

    recycleBatch: (input: { ids?: number[]; rarity?: TownFishingRarity }) =>
      request<{
        ok: true;
        recycledCount: number;
        recycledIds: number[];
        earned: number;
        coins: number;
        total_earned: number;
        unequippedFishingApparel?: boolean;
      }>('/api/town/inventory/recycle-batch', {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    market: (
      input: {
        category?: string;
        rarity?: string;
        sort?: string;
        q?: string;
        mine?: boolean;
        page?: number;
        size?: number;
      } = {},
    ) => {
      const params = new URLSearchParams();
      if (input.category) params.set('category', input.category);
      if (input.rarity) params.set('rarity', input.rarity);
      if (input.sort) params.set('sort', input.sort);
      if (input.q) params.set('q', input.q);
      if (input.mine) params.set('mine', '1');
      if (input.page) params.set('page', String(input.page));
      if (input.size) params.set('size', String(input.size));
      const qs = params.toString();
      return request<TownMarketListResponse>(`/api/town/market${qs ? `?${qs}` : ''}`);
    },

    createMarketListing: (input: { item_id: number; price_coins: number; note?: string }) =>
      request<{
        ok: true;
        listing: TownMarketListing;
        unequippedFishingApparel?: boolean;
      }>('/api/town/market/listings', {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    cancelMarketListing: (id: number) =>
      request<{ ok: true; listingId: number; itemId: number }>(
        `/api/town/market/listings/${id}/cancel`,
        { method: 'POST', body: '{}' },
      ),

    buyMarketListing: (id: number) =>
      request<{
        ok: true;
        listingId: number;
        itemId: number;
        itemName: string;
        itemIcon: string;
        priceCoins: number;
        coins: number;
      }>(`/api/town/market/listings/${id}/buy`, { method: 'POST', body: '{}' }),
  },

  admin: {
    users: (input: { status?: string; q?: string; page?: number; size?: number } = {}) => {
      const params = new URLSearchParams();
      if (input.status) params.set('status', input.status);
      if (input.q) params.set('q', input.q);
      params.set('page', String(input.page ?? 1));
      params.set('size', String(input.size ?? 20));
      return request<{
        ok: true;
        page: number;
        size: number;
        total: number;
        items: AdminUser[];
      }>(`/api/admin/users?${params.toString()}`);
    },

    approve: (id: number, note?: string) => adminUserAction(id, 'approve', note),
    reject: (id: number, note: string) => adminUserAction(id, 'reject', note),
    ban: (id: number, note: string) => adminUserAction(id, 'ban', note),
    unban: (id: number) => adminUserAction(id, 'unban'),

    stats: () => request<AdminStats>('/api/admin/stats'),

    resetLink: (userId: number) =>
      request<{ ok: true; url: string; expires_at: number }>(
        `/api/admin/users/${userId}/reset-link`,
        { method: 'POST', body: '{}' },
      ),

    artworks: (input: { status?: string; q?: string; page?: number; size?: number } = {}) => {
      const params = new URLSearchParams();
      if (input.status) params.set('status', input.status);
      if (input.q) params.set('q', input.q);
      params.set('page', String(input.page ?? 1));
      params.set('size', String(input.size ?? 20));
      return request<{
        ok: true;
        page: number;
        size: number;
        total: number;
        items: AdminArtworkItem[];
      }>(`/api/admin/artworks?${params.toString()}`);
    },

    removeArtwork: (id: number, note?: string) =>
      request<{ ok: true; status: string }>(`/api/admin/artworks/${id}/remove`, {
        method: 'POST',
        body: JSON.stringify(note ? { note } : {}),
      }),

    restoreArtwork: (id: number) =>
      request<{ ok: true; status: string }>(`/api/admin/artworks/${id}/restore`, {
        method: 'POST',
        body: '{}',
      }),

    logs: (input: { action?: string; page?: number; size?: number } = {}) => {
      const params = new URLSearchParams();
      if (input.action) params.set('action', input.action);
      params.set('page', String(input.page ?? 1));
      params.set('size', String(input.size ?? 30));
      return request<{
        ok: true;
        page: number;
        size: number;
        total: number;
        items: AuditLogItem[];
      }>(`/api/admin/logs?${params.toString()}`);
    },

    town: {
      overview: () => request<AdminTownOverviewResponse>('/api/admin/town/overview'),

      directBillboard: (
        slotId: string,
        input: {
          content_type: 'custom' | 'artwork';
          artwork_id?: number;
          title: string;
          subtitle?: string;
          badge?: string;
          bg_color?: string;
          accent_color?: string;
          link_url?: string;
          image_base64?: string;
          duration_days?: number;
        },
      ) =>
        request<{ ok: true; order: TownBillboardOrder }>(
          `/api/admin/town/billboards/${encodeURIComponent(slotId)}/direct`,
          { method: 'POST', body: JSON.stringify(input) },
        ),

      clearBillboard: (slotId: string) =>
        request<{ ok: true; cleared: number }>(
          `/api/admin/town/billboards/${encodeURIComponent(slotId)}/clear`,
          { method: 'POST', body: '{}' },
        ),

      approveOrder: (id: number, note?: string) =>
        request<{ ok: true; order: TownBillboardOrder }>(`/api/admin/town/orders/${id}/approve`, {
          method: 'POST',
          body: JSON.stringify(note ? { note } : {}),
        }),

      rejectOrder: (id: number, note?: string) =>
        request<{ ok: true; order: TownBillboardOrder; refunded: number }>(
          `/api/admin/town/orders/${id}/reject`,
          {
            method: 'POST',
            body: JSON.stringify(note ? { note } : {}),
          },
        ),

      deleteNotice: (id: number) =>
        request<{ ok: true; id: number }>(`/api/admin/town/notices/${id}`, {
          method: 'DELETE',
        }),

      wallets: (input: { q?: string; page?: number; size?: number } = {}) => {
        const params = new URLSearchParams();
        if (input.q) params.set('q', input.q);
        params.set('page', String(input.page ?? 1));
        params.set('size', String(input.size ?? 20));
        return request<{
          ok: true;
          page: number;
          size: number;
          total: number;
          items: AdminTownWalletItem[];
        }>(`/api/admin/town/wallets?${params.toString()}`);
      },

      walletLedger: (userId: number, limit = 30) =>
        request<{
          ok: true;
          wallet: AdminTownWalletItem;
          items: AdminTownLedgerItem[];
        }>(`/api/admin/town/wallets/${userId}/ledger?limit=${limit}`),

      adjustWallet: (userId: number, input: { delta: number; note?: string }) =>
        request<{
          ok: true;
          wallet: AdminTownWalletItem;
          before_coins: number;
          coins: number;
          delta: number;
          note: string | null;
        }>(`/api/admin/town/wallets/${userId}/adjust`, {
          method: 'POST',
          body: JSON.stringify(input),
        }),

      setWeather: (input: { kind: TownWeatherKind; duration_minutes: number }) =>
        request<{ ok: true; weather: TownWeatherState }>('/api/admin/town/weather', {
          method: 'POST',
          body: JSON.stringify(input),
        }),
    },
  },
};
