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
  },
};
