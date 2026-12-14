<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import type {
  HallGameRoom,
  HallGameStats,
  HallLeaderboardEntry,
} from '@/api/client';
import { authState } from '@/state/auth';
import { toast } from '@/ui/toast';
import { createHallScene, type HallEvent, type HallFocus, type HallScene } from '@/hall/engine/app';
import type { HallRingKind } from '@/hall/engine/rings';
import {
  detectHallQuality,
  HALL_QUALITY_LABELS,
  isHallQuality,
  loadFpsCap,
  loadHallQuality,
  saveFpsCap,
  saveHallQuality,
  type FpsCap,
  type HallQuality,
} from '@/hall/engine/quality';
import { createHallPresence, type HallPresenceClient, type HallPresenceStatus } from '@/hall/net/presence';
import { isHallPath, previousPath } from '@/hall/nav';
import { publicHallBlueprint } from '@/hall/halls/publicHall';
import { personalHallBlueprint } from '@/hall/halls/personalHall';
import type { HallArtwork } from '@/hall/types';

const PAGE_SIZE = 12;
const PERSONAL_LIMIT = 10;

const GAME_META: Record<
  HallRingKind,
  { title: string; kicker: string; desc: string; rule: string }
> = {
  graffiti: {
    title: '涂鸦大战',
    kicker: 'ARENA 01 · 竞速涂色',
    desc: '在场地里四处走动涂色，限时结束时占领面积最多的人获胜。',
    rule: '随机掉落奖励箱，Q 键使用道具。',
  },
  lts: {
    title: '站到最后',
    kicker: 'ARENA 02 · 蜂窝生存',
    desc: '踩过的蜂窝块会松动消失，掉下去即淘汰，最后留在场上的人获胜。',
    rule: '越高的层越晚塌陷，站在高处能看得更远。',
  },
};

const GAME_DURATIONS: Record<HallRingKind, number[]> = {
  graffiti: [60, 90, 120, 180, 240, 300],
  lts: [120, 180, 300, 420, 600],
};

const route = useRoute();
const router = useRouter();

type HallMode = 'public' | 'mine' | 'visit';
const mode = computed<HallMode>(() => {
  if (route.name === 'hall-mine') return 'mine';
  if (route.name === 'hall-visit' || route.name === 'hall-visit-user') return 'visit';
  return 'public';
});
const blueprint = computed(() =>
  mode.value === 'public' ? publicHallBlueprint() : personalHallBlueprint(),
);
/** 公开的私人展厅：路由里带房主 ID，不需要邀请码 */
const isPublicVisit = computed(() => route.name === 'hall-visit-user');
const visitUserId = computed<number | null>(() => {
  if (!isPublicVisit.value) return null;
  const id = Number.parseInt(String(route.params.userId ?? ''), 10);
  return Number.isFinite(id) && id > 0 ? id : null;
});
const inviteToken = computed(() =>
  route.name === 'hall-visit' ? route.hash.replace(/^#/, '') : '',
);

// ---------- 画质 ----------
const QUALITY_LEVELS: HallQuality[] = ['high', 'medium', 'low'];
const qualityLabels = HALL_QUALITY_LABELS;
function urlQuality(): HallQuality | null {
  const value = new URLSearchParams(window.location.search).get('quality');
  return isHallQuality(value) ? value : null;
}
const quality = ref<HallQuality>(urlQuality() ?? loadHallQuality() ?? detectHallQuality());
/** 没有手动选择过时，进入后提示一次自动匹配结果，并允许帧率过低时自动降档 */
const qualityAuto = ref(!urlQuality() && !loadHallQuality());
const qualityToastShown = ref(false);
const fpsCap = ref<FpsCap>(loadFpsCap());

const canvasRef = ref<HTMLCanvasElement | null>(null);
const canvasKey = ref(0);

const works = ref<HallArtwork[]>([]);
const total = ref(0);
const page = ref(1);
const sort = ref<'latest' | 'hot'>('latest');
const loading = ref(true);
const progress = ref(0);
const ready = ref(false);
const locked = ref(false);
const hasEntered = ref(false);
const focus = ref<HallFocus | null>(null);
const activeArtwork = ref<HallArtwork | null>(null);
const sceneError = ref('');
const accessError = ref('');
const dataError = ref('');

const inviteOwner = ref<{ id: number; nickname: string } | null>(null);
const presenceStatus = ref<HallPresenceStatus>('offline');
const presenceNote = ref('');
const remoteCount = ref(0);

const inviteOpen = ref(false);
const inviteLoading = ref(false);
const inviteError = ref('');
const invitePath = ref('');
const inviteExpiresAt = ref(0);

// ---------- 小游戏房间面板 ----------
const activeRing = ref<HallRingKind | null>(null);
const gameTab = ref<'create' | 'join'>('create');
const createPlayers = ref(4);
const createDuration = ref(120);
const createLayers = ref(5);
const createLoading = ref(false);
const joinLoading = ref(false);
const roomCode = ref('');
const gamePanelError = ref('');
const gameRooms = ref<HallGameRoom[]>([]);
const roomsLoading = ref(false);
const gameStats = ref<{
  games: Record<HallRingKind, HallGameStats>;
  leaderboards: Record<HallRingKind, HallLeaderboardEntry[]>;
} | null>(null);

let scene: HallScene | null = null;
let presence: HallPresenceClient | null = null;
let unsubscribe: (() => void) | null = null;
let initToken = 0;
let pageLoading = false;

const activeGameMeta = computed(() =>
  activeRing.value ? GAME_META[activeRing.value] : null,
);
const currentStats = computed(() =>
  activeRing.value ? (gameStats.value?.games[activeRing.value] ?? null) : null,
);
const currentLeaderboard = computed(() =>
  activeRing.value ? (gameStats.value?.leaderboards[activeRing.value] ?? []) : [],
);
const durationOptions = computed(() =>
  activeRing.value ? GAME_DURATIONS[activeRing.value] : GAME_DURATIONS.graffiti,
);

const pages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)));
const heading = computed(() => {
  if (mode.value === 'visit') {
    if (inviteOwner.value) return `${inviteOwner.value.nickname} 的展厅`;
    return isPublicVisit.value ? '私人展厅' : '私密展厅';
  }
  return blueprint.value.title;
});
const pageLabel = computed(() => {
  if (mode.value === 'visit') {
    return `${works.value.length} 件作品 · ${isPublicVisit.value ? '公开参观' : '受邀参观'}`;
  }
  if (mode.value === 'mine') {
    return `${works.value.length} 件作品 · 草稿同步陈列`;
  }
  if (total.value === 0) return '本厅暂无藏品';
  return `第 ${page.value} / ${pages.value} 页 · 共 ${total.value} 件藏品`;
});
const isEmptyHall = computed(() => {
  if (mode.value !== 'public') return !loading.value && !dataError.value && works.value.length === 0;
  return !loading.value && total.value === 0;
});

const presenceLabel = computed(() => {
  if (presenceStatus.value === 'online') return `同场 ${remoteCount.value + 1} 人`;
  if (presenceStatus.value === 'connecting') return '连接同场…';
  if (presenceStatus.value === 'error') return '同场不可用';
  return '同场离线';
});

const inviteUrl = computed(() => {
  if (!invitePath.value) return '';
  return new URL(invitePath.value, window.location.origin).href;
});
const inviteExpiryLabel = computed(() => {
  if (!inviteExpiresAt.value) return '';
  return new Date(inviteExpiresAt.value).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
});

const focusText = computed(() => {
  const item = focus.value;
  if (!item) return '';
  if (item.kind === 'artwork') return `查看《${item.artwork.title}》`;
  if (item.kind === 'ring') return `进入「${GAME_META[item.ring].title}」`;
  if (mode.value !== 'public') return '离开展厅';
  if (item.door.kind === 'next') {
    return page.value >= pages.value ? '已是最后一页' : '前往下一页';
  }
  return page.value <= 1 ? '已回到入口' : '返回上一页';
});

const statusLabel = computed(() => {
  const status = activeArtwork.value?.status;
  if (status === 'draft') return '草稿';
  if (status === 'published') return '已发布';
  if (status === 'removed') return '已下架';
  return '藏品';
});

/** 公共展厅里看别人的作品：作者开放了私人展厅才给入口 */
const canVisitAuthorHall = computed(() => {
  if (mode.value !== 'public') return false;
  const art = activeArtwork.value;
  if (!art?.authorId) return false;
  return art.authorId !== authState.user?.id;
});

function visitAuthorHall(): void {
  const art = activeArtwork.value;
  if (!art?.authorId) return;
  void router.push(`/hall/visit/${art.authorId}`);
}

function changeQuality(next: HallQuality): void {
  if (quality.value === next) return;
  quality.value = next;
  scene?.setQuality(next);
  qualityAuto.value = false;
  saveHallQuality(next);
  toast(`画质已切换为「${HALL_QUALITY_LABELS[next]}」`);
}

function toggleFpsCap(): void {
  const next: FpsCap = fpsCap.value === 30 ? 0 : 30;
  fpsCap.value = next;
  scene?.setFpsCap(next);
  saveFpsCap(next);
  toast(next === 30 ? '已开启 30fps 省电模式' : '已关闭 30fps 帧率限制');
}

async function fetchWorks(options?: { page?: number; sort?: 'latest' | 'hot' }): Promise<void> {
  if (mode.value === 'visit') {
    let owner: { id: number; nickname: string };
    let artworks: Array<{ id: number; title: string; status: 'draft' | 'published' | 'removed' }>;
    if (isPublicVisit.value) {
      const id = visitUserId.value;
      if (!id) throw new Error('展厅链接无效。');
      const res = await api.resolvePublicHall(id);
      owner = res.owner;
      artworks = res.artworks;
    } else {
      const token = inviteToken.value;
      if (!token) throw new Error('邀请链接缺少邀请码，请向房主重新索取。');
      const res = await api.resolveHallInvite(token);
      owner = res.owner;
      artworks = res.artworks;
    }
    inviteOwner.value = owner;
    works.value = artworks
      .filter((item) => item.status !== 'removed')
      .map((item) => ({
        id: item.id,
        title: item.title,
        author: owner.nickname,
        authorId: owner.id,
        hallPublic: isPublicVisit.value,
        status: item.status,
      }));
    total.value = works.value.length;
    page.value = 1;
    return;
  }

  if (mode.value === 'mine') {
    const res = await api.myArtworks();
    const author = authState.user?.nickname ?? '我';
    works.value = res.items
      .filter((item) => item.status !== 'removed' && item.has_image)
      .slice(0, PERSONAL_LIMIT)
      .map((item) => ({
        id: item.id,
        title: item.title,
        author,
        status: item.status,
        likeCount: undefined,
        updatedAt: item.updated_at,
      }));
    total.value = works.value.length;
    page.value = 1;
    return;
  }

  const targetPage = options?.page ?? page.value;
  const targetSort = options?.sort ?? sort.value;
  const res = await api.gallery({ page: targetPage, size: PAGE_SIZE, sort: targetSort });
  works.value = res.items.map((item) => ({
    id: item.id,
    title: item.title,
    author: item.author,
    authorId: item.user_id,
    hallPublic: item.hall_public === 1,
    likeCount: item.like_count,
    updatedAt: item.created_at,
  }));
  total.value = res.total;
}

function describeError(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.status === 401) return '登录状态已失效，请重新登录。';
    if (error.code === 'HALL_NOT_PUBLIC') return '该用户的私人展厅暂未开放。';
    if (error.status === 403) {
      if (mode.value === 'visit') return '参观私人展厅需要已通过审核的账号。';
      return '账号审核通过后才能进入公共展厅。';
    }
    if (error.status === 404 && mode.value === 'visit') {
      return isPublicVisit.value
        ? '这个私人展厅不存在或暂不可访问。'
        : '邀请链接无效或已过期，请向房主重新索取。';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : '未知错误';
}

function stopPresence(): void {
  presence?.stop();
  presence = null;
  remoteCount.value = 0;
  presenceStatus.value = 'offline';
  presenceNote.value = '';
}

function startPresence(): void {
  stopPresence();
  if (!scene || authState.user?.status !== 'active') return;
  const kind = mode.value;
  const token = inviteToken.value;
  const owner = isPublicVisit.value ? visitUserId.value : null;
  if (kind === 'visit' && !token && !owner) return;

  presence = createHallPresence({
    hall: kind,
    invite: kind === 'visit' && !isPublicVisit.value ? token : undefined,
    owner: kind === 'visit' && owner ? owner : undefined,
    getState: () => {
      const state = scene?.getState();
      if (!state) {
        return { position: [0, 0, 0], yaw: 0, moving: false, airborne: false };
      }
      return {
        position: state.position,
        yaw: state.yaw,
        moving: state.moving,
        airborne: state.airborne,
      };
    },
    onPlayers: (players) => {
      remoteCount.value = players.length;
      scene?.setRemotePlayers(players);
    },
    onStatus: (status, message) => {
      presenceStatus.value = status;
      presenceNote.value = message ?? '';
    },
  });
  presence.start();
}

function destroyScene(): void {
  stopPresence();
  unsubscribe?.();
  unsubscribe = null;
  scene?.destroy();
  scene = null;
}

async function boot(): Promise<void> {
  const token = ++initToken;
  pageLoading = false;
  destroyScene();
  loading.value = true;
  ready.value = false;
  progress.value = 0;
  hasEntered.value = false;
  locked.value = false;
  focus.value = null;
  activeArtwork.value = null;
  sceneError.value = '';
  accessError.value = '';
  dataError.value = '';
  works.value = [];
  total.value = 0;
  page.value = 1;
  sort.value = 'latest';
  inviteOwner.value = null;
  inviteOpen.value = false;
  inviteError.value = '';
  invitePath.value = '';
  inviteExpiresAt.value = 0;

  if (mode.value === 'visit' && !inviteToken.value && !visitUserId.value) {
    accessError.value = isPublicVisit.value
      ? '展厅链接无效，请从作品详情重新进入。'
      : '邀请链接缺少邀请码，请向房主重新索取。';
    loading.value = false;
    return;
  }

  if (mode.value !== 'mine' && authState.user?.status !== 'active') {
    accessError.value =
      mode.value === 'visit'
        ? '参观私人展厅需要已通过审核的账号。'
        : authState.user?.status === 'pending'
          ? '账号仍在审核中，通过后即可进入公共展厅。'
          : '公共展厅仅对已通过审核的用户开放。';
    loading.value = false;
    return;
  }

  // 私密展厅先解析邀请，无效就不再加载整个 3D 场景
  if (mode.value === 'visit') {
    try {
      await fetchWorks();
    } catch (error) {
      if (token === initToken) {
        accessError.value = describeError(error);
        loading.value = false;
      }
      return;
    }
    if (token !== initToken) return;
  }

  loading.value = true;
  await nextTick();
  canvasKey.value += 1;
  await nextTick();
  const canvas = canvasRef.value;
  if (!canvas) {
    sceneError.value = '画布初始化失败。';
    loading.value = false;
    return;
  }

  const currentBlueprint = blueprint.value;
  const dataTask =
    mode.value === 'visit'
      ? Promise.resolve()
      : fetchWorks().catch((error) => {
          dataError.value = describeError(error);
        });

  let created: HallScene | null = null;
  try {
    created = await createHallScene({
      canvas,
      blueprint: currentBlueprint,
      quality: quality.value,
      autoQuality: qualityAuto.value,
      fpsCap: fpsCap.value,
      signs:
        mode.value === 'mine'
          ? { prev: ['返回大厅', '公共展厅'] }
          : mode.value === 'visit'
            ? { prev: ['离开展厅', '回到公共展厅'] }
            : { next: ['下一页', '继续参观'], prev: ['上一页', '返回入口'] },
      onProgress: (value) => {
        if (token === initToken) progress.value = value;
      },
    });
    await dataTask;
    if (token !== initToken) {
      created.destroy();
      return;
    }
    scene = created;
    unsubscribe = created.on(onSceneEvent);
    created.setArtworks(works.value);
    // 加载期间用户可能已经手动切换了画质或帧率上限，仅在变化时同步，避免误关自动降档
    if (created.getQuality() !== quality.value) created.setQuality(quality.value);
    if (created.getFpsCap() !== fpsCap.value) created.setFpsCap(fpsCap.value);
    created.setOverlayOpen(Boolean(activeArtwork.value || inviteOpen.value || activeRing.value));
    ready.value = true;
    startPresence();
    if (qualityAuto.value && !qualityToastShown.value) {
      qualityToastShown.value = true;
      toast(`已按设备性能匹配「${qualityLabels[quality.value]}」画质`);
    }
  } catch (error) {
    created?.destroy();
    if (token === initToken) {
      sceneError.value =
        error instanceof Error ? error.message : '3D 场景初始化失败，可能是浏览器未开启 WebGL。';
    }
  } finally {
    if (token === initToken) loading.value = false;
  }
}

function onSceneEvent(event: HallEvent): void {
  if (event.type === 'focus') {
    focus.value = event.focus;
  } else if (event.type === 'pointerlock') {
    locked.value = event.locked;
    if (event.locked) hasEntered.value = true;
  } else if (event.type === 'quality') {
    quality.value = event.quality;
    if (event.auto) {
      toast(`帧率偏低，已自动切换为「${qualityLabels[event.quality]}」画质`);
    }
  } else if (event.type === 'activate') {
    if (event.focus.kind === 'artwork') {
      openArtwork(event.focus.artwork);
    } else if (event.focus.kind === 'ring') {
      openGameRing(event.focus.ring);
    } else {
      void handleDoor(event.focus.door.kind);
    }
  }
}

function requestLock(): void {
  const canvas = canvasRef.value;
  if (!canvas || sceneError.value || activeArtwork.value || inviteOpen.value || activeRing.value) {
    return;
  }
  if (document.pointerLockElement !== canvas) {
    void Promise.resolve(canvas.requestPointerLock()).catch(() => {});
  }
}

function openArtwork(artwork: HallArtwork): void {
  activeArtwork.value = artwork;
  focus.value = null;
  if (document.pointerLockElement) document.exitPointerLock();
}

function closeArtwork(): void {
  activeArtwork.value = null;
}

function openArtworkPage(): void {
  if (!activeArtwork.value) return;
  void router.push(`/artwork/${activeArtwork.value.id}`);
}

async function handleDoor(kind: 'prev' | 'next'): Promise<void> {
  if (!scene) return;
  if (mode.value !== 'public') {
    void router.push('/hall');
    return;
  }
  if (kind === 'next') {
    if (page.value >= pages.value) {
      toast('已经是最后一页了');
      return;
    }
    await goToPage(page.value + 1, 'next');
  } else {
    if (page.value <= 1) {
      toast('已经是第一页，可从左上角离开展厅');
      return;
    }
    await goToPage(page.value - 1, 'prev');
  }
}

async function goToPage(next: number, direction: 'prev' | 'next'): Promise<void> {
  if (pageLoading) return;
  const token = initToken;
  pageLoading = true;
  try {
    await fetchWorks({ page: next });
    if (token !== initToken) return;
    page.value = next;
    scene?.setArtworks(works.value);
    const depth = blueprint.value.size[2];
    if (direction === 'next') {
      scene?.teleport([0, 0, depth / 2 - 4], 180);
    } else {
      scene?.teleport([0, 0, -depth / 2 + 4], 0);
    }
  } catch (error) {
    if (token === initToken) toast(describeError(error));
  } finally {
    if (token === initToken) pageLoading = false;
  }
}

async function changeSort(value: 'latest' | 'hot'): Promise<void> {
  if (sort.value === value || mode.value === 'mine' || pageLoading) return;
  const token = initToken;
  pageLoading = true;
  try {
    await fetchWorks({ page: 1, sort: value });
    if (token !== initToken) return;
    sort.value = value;
    page.value = 1;
    scene?.setArtworks(works.value);
    toast(value === 'hot' ? '已按最受欢迎重新布展' : '已按最新入藏重新布展');
  } catch (error) {
    if (token === initToken) toast(describeError(error));
  } finally {
    if (token === initToken) pageLoading = false;
  }
}

function switchMode(next: 'public' | 'mine'): void {
  if (next === mode.value) return;
  void router.push(next === 'mine' ? '/hall/mine' : '/hall');
}

async function openInvite(): Promise<void> {
  inviteOpen.value = true;
  if (document.pointerLockElement) document.exitPointerLock();
  if (!invitePath.value && !inviteLoading.value) await createInvite();
}

async function createInvite(): Promise<void> {
  inviteLoading.value = true;
  inviteError.value = '';
  try {
    const res = await api.createHallInvite();
    invitePath.value = res.path;
    inviteExpiresAt.value = res.expires_at;
  } catch (error) {
    inviteError.value = describeError(error);
  } finally {
    inviteLoading.value = false;
  }
}

function selectInvite(event: FocusEvent): void {
  const target = event.target;
  if (target instanceof HTMLInputElement) target.select();
}

async function copyInvite(): Promise<void> {
  if (!inviteUrl.value) return;
  try {
    await navigator.clipboard.writeText(inviteUrl.value);
    toast('邀请链接已复制');
  } catch {
    toast('复制失败，请手动选中链接复制');
  }
}

// ---------- 小游戏 ----------
function openGameRing(kind: HallRingKind): void {
  activeRing.value = kind;
  gameTab.value = 'create';
  gamePanelError.value = '';
  roomCode.value = '';
  gameRooms.value = [];
  createDuration.value = kind === 'graffiti' ? 120 : 300;
  createLayers.value = 5;
  if (document.pointerLockElement) document.exitPointerLock();
  void loadGamePanel();
}

function closeGameRing(): void {
  activeRing.value = null;
  gamePanelError.value = '';
}

async function loadGamePanel(): Promise<void> {
  const kind = activeRing.value;
  if (!kind) return;
  roomsLoading.value = true;
  gamePanelError.value = '';
  try {
    const [rooms, stats] = await Promise.all([api.listGameRooms(kind), api.hallStats()]);
    if (activeRing.value !== kind) return;
    gameRooms.value = rooms.rooms;
    gameStats.value = stats;
  } catch (error) {
    if (activeRing.value === kind) gamePanelError.value = describeError(error);
  } finally {
    if (activeRing.value === kind) roomsLoading.value = false;
  }
}

async function createRoom(): Promise<void> {
  const kind = activeRing.value;
  if (!kind || createLoading.value) return;
  createLoading.value = true;
  gamePanelError.value = '';
  try {
    const res = await api.createGameRoom({
      game: kind,
      max_players: createPlayers.value,
      duration: createDuration.value,
      layers: kind === 'lts' ? createLayers.value : undefined,
    });
    await router.push({ name: 'hall-game', params: { roomId: res.room.id } });
  } catch (error) {
    gamePanelError.value = describeError(error);
  } finally {
    createLoading.value = false;
  }
}

async function joinRoom(id: string): Promise<void> {
  const code = id.trim().toUpperCase();
  if (!code || joinLoading.value) return;
  joinLoading.value = true;
  gamePanelError.value = '';
  try {
    const res = await api.joinGameRoom(code);
    await router.push({ name: 'hall-game', params: { roomId: res.room.id } });
  } catch (error) {
    gamePanelError.value = describeError(error);
  } finally {
    joinLoading.value = false;
  }
}

function joinByCode(): void {
  const code = roomCode.value.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) {
    gamePanelError.value = '请输入 4–8 位房间号。';
    return;
  }
  void joinRoom(code);
}

function durationLabel(seconds: number): string {
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`;
  return `${seconds} 秒`;
}

function roomSummary(room: HallGameRoom): string {
  const parts = [`${room.players.length}/${room.max_players} 人`, durationLabel(room.duration)];
  if (room.game === 'lts') parts.push(`${room.layers} 层`);
  return parts.join(' · ');
}

function retry(): void {
  void boot();
}

function leave(): void {
  const back = previousPath();
  // 上一条仍是展厅里的页面（游戏房间、另一个展厅）时，后退只会在展厅里来回跳，
  // 所以直接回首页；只有从站外页面走进来才后退到原来的页面。
  if (back && !isHallPath(back)) router.back();
  else void router.push('/');
}

watch(
  () => Boolean(activeArtwork.value || inviteOpen.value || activeRing.value),
  (open) => {
    scene?.setOverlayOpen(open);
  },
);

watch(
  () => [route.name, String(route.params.userId ?? ''), route.hash] as const,
  ([name]) => {
    if (
      name === 'hall' ||
      name === 'hall-mine' ||
      name === 'hall-visit' ||
      name === 'hall-visit-user'
    ) {
      void boot();
    }
  },
);

onMounted(() => {
  void boot();
});

onBeforeUnmount(() => {
  initToken += 1;
  destroyScene();
});
</script>

<template>
  <div class="hall-view" :data-quality="quality">
    <canvas
      :key="canvasKey"
      ref="canvasRef"
      class="hall-canvas"
      aria-label="3D 展厅画面，点击锁定鼠标后使用 WASD 移动"
      @click="requestLock"
    ></canvas>
    <div class="hall-vignette" aria-hidden="true"></div>

    <!-- 顶栏 -->
    <header class="hall-top">
      <button class="hall-back" type="button" @click="leave">← 离开展厅</button>
      <div class="hall-heading">
        <span class="hall-eyebrow">AND888 · 3D GALLERY</span>
        <h1>{{ heading }}</h1>
        <p>{{ pageLabel }}</p>
      </div>
      <div class="hall-tools">
        <span v-if="mode === 'visit'" class="hall-visit-badge">
          {{ isPublicVisit ? '公开参观' : '受邀参观' }}
        </span>
        <div v-else class="hall-seg" role="group" aria-label="展厅切换">
          <button
            type="button"
            :class="{ on: mode === 'public' }"
            :disabled="authState.user?.status !== 'active'"
            @click="switchMode('public')"
          >
            公共展厅
          </button>
          <button type="button" :class="{ on: mode === 'mine' }" @click="switchMode('mine')">
            我的展厅
          </button>
        </div>
        <div v-if="mode === 'public'" class="hall-seg hall-seg-mini" role="group" aria-label="布展顺序">
          <button type="button" :class="{ on: sort === 'latest' }" @click="changeSort('latest')">
            最新
          </button>
          <button type="button" :class="{ on: sort === 'hot' }" @click="changeSort('hot')">最热</button>
        </div>
        <div class="hall-seg hall-seg-mini hall-quality" role="group" aria-label="画质与节能">
          <span class="hall-quality-label">画质</span>
          <button
            v-for="level in QUALITY_LEVELS"
            :key="level"
            type="button"
            :class="{ on: quality === level }"
            :title="`切换到${qualityLabels[level]}画质`"
            @click="changeQuality(level)"
          >
            {{ qualityLabels[level] }}
          </button>
          <span class="hall-quality-sep" aria-hidden="true"></span>
          <button
            type="button"
            class="hall-fps-btn"
            :class="{ on: fpsCap === 30 }"
            :aria-pressed="fpsCap === 30"
            title="开启/关闭 30fps 省电模式，降低笔记本发热与风扇噪音"
            @click="toggleFpsCap"
          >
            30fps
          </button>
        </div>
        <button v-if="mode === 'mine'" class="hall-invite-btn" type="button" @click="openInvite">
          邀请参观
        </button>
        <div class="hall-net" :class="presenceStatus" :title="presenceNote || presenceLabel">
          <span class="hall-net-dot" aria-hidden="true"></span>{{ presenceLabel }}
        </div>
      </div>
    </header>

    <!-- 交互提示 -->
    <transition name="hall-fade">
      <div v-if="ready && locked && focus" class="hall-focus">
        <span class="hall-key">E</span>
        <span>{{ focusText }}</span>
      </div>
    </transition>

    <!-- 操作提示 -->
    <div v-if="ready && locked" class="hall-hint">
      WASD 移动 · Shift 疾走 · 空格跳跃 · 鼠标环视 · 滚轮缩放 · E 互动 · Esc 释放鼠标
    </div>

    <!-- 画作详情 -->
    <aside v-if="activeArtwork" class="hall-card" aria-label="作品详情">
      <button class="hall-card-close" type="button" aria-label="关闭" @click="closeArtwork">×</button>
      <div class="hall-card-image">
        <img :src="`/api/artworks/${activeArtwork.id}/image`" :alt="activeArtwork.title" />
      </div>
      <div class="hall-card-body">
        <span class="hall-card-kicker">{{ statusLabel }}</span>
        <h2>{{ activeArtwork.title }}</h2>
        <p class="hall-card-author">{{ activeArtwork.author }}</p>
        <p v-if="activeArtwork.likeCount" class="hall-card-likes">♥ {{ activeArtwork.likeCount }}</p>
        <div class="hall-card-actions">
          <button class="hall-btn hall-btn-primary" type="button" @click="openArtworkPage">
            进入作品页
          </button>
          <template v-if="canVisitAuthorHall">
            <button
              v-if="activeArtwork.hallPublic"
              class="hall-btn"
              type="button"
              @click="visitAuthorHall"
            >
              进入私人展厅
            </button>
            <span v-else class="hall-hall-closed">暂未开放私人展厅</span>
          </template>
          <button class="hall-btn" type="button" @click="closeArtwork">返回展厅</button>
        </div>
      </div>
    </aside>

    <!-- 邀请参观 -->
    <aside v-if="inviteOpen" class="hall-card hall-invite" aria-label="邀请参观">
      <button class="hall-card-close" type="button" aria-label="关闭" @click="inviteOpen = false">
        ×
      </button>
      <div class="hall-card-body">
        <span class="hall-card-kicker">私密展厅 · 邀请</span>
        <h2>邀请好友来看展</h2>
        <p class="hall-invite-text">
          链接 7 天内有效。好友登录后打开链接，就会进入你的展厅，和你一起在里面走动。
        </p>
        <div v-if="inviteLoading" class="hall-invite-status">正在生成邀请…</div>
        <template v-else-if="inviteUrl">
          <input
            class="hall-invite-input"
            readonly
            :value="inviteUrl"
            aria-label="邀请链接"
            @focus="selectInvite"
          />
          <div class="hall-card-actions">
            <button class="hall-btn hall-btn-primary" type="button" @click="copyInvite">
              复制链接
            </button>
            <button class="hall-btn" type="button" @click="createInvite">重新生成</button>
          </div>
          <p class="hall-invite-expiry">有效期至 {{ inviteExpiryLabel }}</p>
        </template>
        <template v-else>
          <p class="hall-invite-error">{{ inviteError || '邀请生成失败，请稍后重试。' }}</p>
          <div class="hall-card-actions">
            <button class="hall-btn" type="button" @click="createInvite">再试一次</button>
          </div>
        </template>
      </div>
    </aside>

    <!-- 小游戏房间 -->
    <aside v-if="activeRing && activeGameMeta" class="hall-card hall-game" aria-label="小游戏房间">
      <button class="hall-card-close" type="button" aria-label="关闭" @click="closeGameRing">
        ×
      </button>
      <div class="hall-card-body">
        <span class="hall-card-kicker">{{ activeGameMeta.kicker }}</span>
        <h2>{{ activeGameMeta.title }}</h2>
        <p class="hall-game-desc">{{ activeGameMeta.desc }}</p>
        <p class="hall-game-rule">{{ activeGameMeta.rule }}</p>

        <div class="hall-game-tabs" role="tablist" aria-label="房间操作">
          <button
            type="button"
            role="tab"
            :aria-selected="gameTab === 'create'"
            :class="{ on: gameTab === 'create' }"
            @click="gameTab = 'create'"
          >
            创建房间
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="gameTab === 'join'"
            :class="{ on: gameTab === 'join' }"
            @click="gameTab = 'join'; loadGamePanel()"
          >
            加入房间
          </button>
        </div>

        <template v-if="gameTab === 'create'">
          <div class="hall-game-fields">
            <label class="hall-game-field">
              <span>人数上限</span>
              <select v-model.number="createPlayers">
                <option v-for="count in [2, 3, 4, 5, 6, 7, 8]" :key="count" :value="count">
                  {{ count }} 人
                </option>
              </select>
            </label>
            <label class="hall-game-field">
              <span>游戏时长</span>
              <select v-model.number="createDuration">
                <option v-for="seconds in durationOptions" :key="seconds" :value="seconds">
                  {{ durationLabel(seconds) }}
                </option>
              </select>
            </label>
            <label v-if="activeRing === 'lts'" class="hall-game-field">
              <span>蜂窝层数</span>
              <select v-model.number="createLayers">
                <option v-for="count in [3, 4, 5]" :key="count" :value="count">
                  {{ count }} 层
                </option>
              </select>
            </label>
          </div>
          <div class="hall-card-actions">
            <button
              class="hall-btn hall-btn-primary"
              type="button"
              :disabled="createLoading"
              @click="createRoom"
            >
              {{ createLoading ? '正在创建…' : '创建并进入' }}
            </button>
            <button class="hall-btn" type="button" :disabled="roomsLoading" @click="loadGamePanel">
              刷新房间
            </button>
          </div>
        </template>

        <template v-else>
          <div class="hall-game-join">
            <input
              v-model="roomCode"
              class="hall-game-code"
              type="text"
              maxlength="8"
              placeholder="输入房间号"
              aria-label="房间号"
              autocomplete="off"
              spellcheck="false"
              @keydown.enter="joinByCode"
            />
            <button
              class="hall-btn hall-btn-primary"
              type="button"
              :disabled="joinLoading"
              @click="joinByCode"
            >
              {{ joinLoading ? '加入中…' : '加入' }}
            </button>
          </div>

          <p class="hall-game-sub">等待中的公开房间</p>
          <div v-if="roomsLoading" class="hall-game-empty">正在查找房间…</div>
          <div v-else-if="gameRooms.length === 0" class="hall-game-empty">
            还没有人开房，先去创建一个。
          </div>
          <div v-else class="hall-game-rooms">
            <button
              v-for="room in gameRooms"
              :key="room.id"
              type="button"
              class="hall-room"
              @click="joinRoom(room.id)"
            >
              <span class="hall-room-code">{{ room.id }}</span>
              <span class="hall-room-host">{{ room.host_nickname }} 的房间</span>
              <span class="hall-room-meta">{{ roomSummary(room) }}</span>
            </button>
          </div>
        </template>

        <p v-if="gamePanelError" class="hall-invite-error">{{ gamePanelError }}</p>

        <div class="hall-game-stats">
          <template v-if="currentStats">
            <span class="hall-game-sub">我的战绩</span>
            <div class="hall-stat-row">
              <span><b>{{ currentStats.plays }}</b>参加</span>
              <span><b>{{ currentStats.level_ups }}</b>升级</span>
              <span><b>{{ currentStats.win_rate }}%</b>胜率</span>
              <span><b>Lv.{{ currentStats.level }}</b>等级</span>
            </div>
          </template>
          <template v-if="currentLeaderboard.length">
            <span class="hall-game-sub">排行榜</span>
            <ol class="hall-rank">
              <li v-for="entry in currentLeaderboard.slice(0, 5)" :key="`${entry.rank}-${entry.nickname}`">
                <span class="hall-rank-no">{{ entry.rank }}</span>
                <span class="hall-rank-name">{{ entry.nickname }}</span>
                <span class="hall-rank-value">{{ entry.win_rate }}% · Lv.{{ entry.level }}</span>
              </li>
            </ol>
          </template>
          <p v-else-if="!roomsLoading && !gamePanelError" class="hall-game-empty">
            完成一局后，这里会记录你的战绩。
          </p>
        </div>
      </div>
    </aside>

    <!-- 进入 / 暂停 -->
    <div
      v-if="
        !loading &&
        !sceneError &&
        !accessError &&
        !locked &&
        !activeArtwork &&
        !activeRing &&
        !inviteOpen
      "
      class="hall-gate"
      @click.self="requestLock"
    >
      <div class="hall-gate-card">
        <span class="hall-eyebrow">{{
          mode === 'visit'
            ? isPublicVisit
              ? 'PRIVATE VIEW · OPEN'
              : 'PRIVATE VIEW · INVITATION'
            : 'AND888 · 3D GALLERY'
        }}</span>
        <h2>{{ hasEntered ? '继续参观' : '入殿观展' }}</h2>
        <p class="hall-gate-text">
          {{
            hasEntered
              ? '鼠标已释放。点击下方按钮重新锁定，继续在展厅里走动。'
              : mode === 'visit'
                ? isPublicVisit
                  ? `你来到${inviteOwner?.nickname ?? '好友'}公开的私人展厅。锁定鼠标后，和同场访客一起在展厅里自由走动。`
                  : `你受邀来到${inviteOwner?.nickname ?? '好友'}的私密展厅。锁定鼠标后，和同场访客一起在展厅里自由走动。`
                : '一束射灯、一段留白。锁定鼠标后，用第三人称视角在展厅里自由行走。'
          }}
        </p>
        <div class="hall-controls">
          <div><span class="hall-keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>移动</div>
          <div><span class="hall-keys"><kbd>Shift</kbd></span>疾走</div>
          <div><span class="hall-keys"><kbd>Space</kbd></span>跳跃</div>
          <div><span class="hall-keys"><kbd>鼠标</kbd></span>环视</div>
          <div><span class="hall-keys"><kbd>滚轮</kbd></span>拉近拉远</div>
          <div><span class="hall-keys"><kbd>E</kbd></span>互动 / 进入光圈</div>
        </div>
        <p v-if="isEmptyHall" class="hall-gate-empty">
          {{
            mode === 'mine'
              ? '展厅还空着，先画一幅挂上去。'
              : mode === 'visit'
                ? '房主还没有挂出作品。'
                : '公共展厅暂时还没有作品。'
          }}
        </p>
        <p v-if="presenceStatus === 'error' && presenceNote" class="hall-gate-empty">
          {{ presenceNote }}
        </p>
        <div class="hall-gate-actions">
          <button class="hall-btn hall-btn-primary" type="button" @click.stop="requestLock">
            {{ hasEntered ? '继续参观' : '进入展厅' }}
          </button>
          <button v-if="mode === 'mine'" class="hall-btn" type="button" @click.stop="router.push('/studio')">
            去创作
          </button>
          <button v-if="mode === 'visit'" class="hall-btn" type="button" @click.stop="router.push('/')">
            返回首页
          </button>
          <button class="hall-btn" type="button" @click.stop="leave">返回</button>
        </div>
        <p class="hall-gate-tip">按 Esc 可随时释放鼠标</p>
      </div>
    </div>

    <!-- 加载 -->
    <div v-if="loading && !accessError" class="hall-loading">
      <div class="hall-loading-inner">
        <span class="hall-eyebrow">AND888 · 3D GALLERY</span>
        <h2>正在布展</h2>
        <p>为画作调整射灯，给立柱抛光…</p>
        <div class="hall-progress">
          <span :style="{ width: `${Math.round(progress * 100)}%` }"></span>
        </div>
        <span class="hall-progress-num">{{ Math.round(progress * 100) }}%</span>
      </div>
    </div>

    <!-- 无权限 -->
    <div v-if="accessError" class="hall-block">
      <div class="hall-gate-card">
        <span class="hall-eyebrow">{{
          mode === 'visit'
            ? isPublicVisit
              ? 'PUBLIC VISIT'
              : 'INVITATION'
            : 'PRIVATE VIEW'
        }}</span>
        <h2>{{
          mode === 'visit'
            ? isPublicVisit
              ? '无法参观展厅'
              : '邀请无法使用'
            : '本厅暂未开放'
        }}</h2>
        <p class="hall-gate-text">{{ accessError }}</p>
        <div class="hall-gate-actions">
          <button class="hall-btn hall-btn-primary" type="button" @click="router.push('/')">返回首页</button>
          <button
            v-if="authState.user"
            class="hall-btn"
            type="button"
            @click="router.push('/mine')"
          >
            回到我的作品
          </button>
          <button v-else class="hall-btn" type="button" @click="router.push('/login')">去登录</button>
        </div>
      </div>
    </div>

    <!-- 初始化失败 -->
    <div v-if="sceneError" class="hall-block">
      <div class="hall-gate-card">
        <span class="hall-eyebrow">SCENE ERROR</span>
        <h2>展厅没能搭起来</h2>
        <p class="hall-gate-text">{{ sceneError }}</p>
        <p class="hall-gate-tip">3D 展厅需要浏览器开启 WebGL 与硬件加速（建议 Chrome / Edge 最新版）。</p>
        <div class="hall-gate-actions">
          <button class="hall-btn hall-btn-primary" type="button" @click="retry">再试一次</button>
          <button class="hall-btn" type="button" @click="router.push('/')">返回首页</button>
        </div>
      </div>
    </div>

    <!-- 数据错误（不阻断看展） -->
    <div v-if="ready && dataError && !sceneError" class="hall-data-error">
      {{ dataError }}
      <button type="button" class="hall-link" @click="retry">重新载入</button>
    </div>
  </div>
</template>

<style scoped src="./HallView.css"></style>
