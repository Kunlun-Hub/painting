<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  api,
  HttpError,
  type TownBillboardOrder,
  type TownBillboardSlot,
  type TownCosmeticDef,
  type TownFishingCastResponse,
  type TownInventoryItem,
  type TownInventoryResponse,
  type TownJobDef,
  type TownJukeboxEntry,
  type TownMeResponse,
  type TownNotice,
  type TownTrackDef,
  type TownWeatherState,
} from '@/api/client';
import ThemeToggle from '@/components/ThemeToggle.vue';
import TownFishLeaderboardPanel from '@/components/town/TownFishLeaderboardPanel.vue';
import TownFishingModal, { type FishingUiPhase } from '@/components/town/TownFishingModal.vue';
import TownIcon from '@/components/town/TownIcon.vue';
import TownInventoryModal from '@/components/town/TownInventoryModal.vue';
import TownMarketModal from '@/components/town/TownMarketModal.vue';
import { authState, isActive, isAdmin } from '@/state/auth';
import { TownJukeboxAudio } from '@/town/jukeboxAudio';
import {
  formatLocalClock,
  formatWeatherCountdown,
  getWeatherIcon,
  loadSavedTimeMode,
  resolveTimePeriod,
  saveTimeMode,
  TOWN_TIME_MODE_OPTIONS,
  TOWN_TIME_PERIODS,
  type TownTimeMode,
} from '@/town/townEnvironment';
import type { TownIconName } from '@/town/townIcons';
import {
  findNearbyInteractive,
  getBillboardFrontSpot,
  hitTestInteractive,
  moveWithCollision,
  TELEPORT_LANDMARKS,
  TOWN_H,
  TOWN_SPAWN,
  TOWN_W,
  type InteractiveTarget,
} from '@/town/townMap';
import { getVehicleMeta, getVehicleSpeed } from '@/town/townVehicle';
import { MINIMAP_PADDING, TownMinimapRenderer } from '@/town/townMinimap';
import {
  drawPixelAvatar,
  TownRenderer,
  type ChatBubble,
  type CoinFloat,
  type EmoteBubble,
  type RenderAvatar,
} from '@/town/townRenderer';
import {
  createTownSocket,
  type TownDir,
  type TownRemotePlayer,
  type TownSocketClient,
  type TownSocketStatus,
} from '@/town/townSocket';
import { openAuth } from '@/ui/authModal';
import { toast } from '@/ui/toast';
import './TownView.css';

const router = useRouter();

// ---------- 核心街区状态 ----------
const canvasRef = ref<HTMLCanvasElement | null>(null);
const previewCanvasRef = ref<HTMLCanvasElement | null>(null);
const minimapCanvasRef = ref<HTMLCanvasElement | null>(null);
const minimapOpen = ref(
  typeof window === 'undefined' ? true : !window.matchMedia('(max-width: 900px)').matches,
);
const loading = ref(true);
const socketStatus = ref<TownSocketStatus>('connecting');
const onlineCount = ref(1);
const selfSocketId = ref('');
const selfGuestName = ref('观光游客');
const selfGuestColor = ref('#e07a5f');

const slots = ref<TownBillboardSlot[]>([]);
const jobs = ref<TownJobDef[]>([]);
const cosmetics = ref<TownCosmeticDef[]>([]);
const tracks = ref<TownTrackDef[]>([]);
const avatarColors = ref<string[]>([
  '#e07a5f',
  '#3d9970',
  '#4ea8de',
  '#b56576',
  '#f4a261',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
]);
const notices = ref<TownNotice[]>([]);
const currentTrack = ref<TownJukeboxEntry | null>(null);
const trackQueue = ref<TownJukeboxEntry[]>([]);
const me = ref<TownMeResponse | null>(null);

// 音乐合成器
const audio = new TownJukeboxAudio();
const musicOn = ref(false);
const bannerText = ref('');
const bannerIcon = ref<TownIconName | null>(null);
let bannerTimer: ReturnType<typeof setTimeout> | null = null;

// 本地玩家位置与移动控制
const localPlayer = reactive({
  x: TOWN_SPAWN.x as number,
  y: TOWN_SPAWN.y as number,
  dir: 'down' as TownDir,
  moving: false,
});
const walkTarget = ref<{ x: number; y: number; until: number } | null>(null);
const pendingInteractive = ref<InteractiveTarget | null>(null);
const remotePlayers = ref<TownRemotePlayer[]>([]);
const nearbyTarget = ref<InteractiveTarget | null>(null);
const selectedPlayer = ref<TownRemotePlayer | null>(null);

// 气泡与飘字
const chatBubbles = new Map<string, ChatBubble>();
const emoteBubbles = new Map<string, EmoteBubble>();
const coinFloats: CoinFloat[] = [];
const reportedImpressions = new Set<string>();

// 聊天与表情（协议 key 不变，界面与头顶气泡统一使用矢量图标渲染）
const chatInput = ref('');
const chatInputRef = ref<HTMLInputElement | null>(null);
const mobileChatOpen = ref(false);
const quickEmotes: ReadonlyArray<{
  key: string;
  icon: TownIconName;
  title: string;
  filled?: boolean;
}> = [
  { key: 'wave', icon: 'emote-wave', title: '打招呼' },
  { key: 'heart', icon: 'emote-heart', title: '比心', filled: true },
  { key: 'sparkle', icon: 'emote-sparkle', title: '星光' },
  { key: 'music', icon: 'emote-music', title: '音乐' },
  { key: 'coffee', icon: 'emote-coffee', title: '咖啡' },
  { key: 'star', icon: 'emote-star', title: '星标', filled: true },
];

// 弹窗状态
type ModalKind =
  | null
  | 'billboard'
  | 'apply'
  | 'directory'
  | 'work'
  | 'shop'
  | 'checkin'
  | 'jukebox'
  | 'notices'
  | 'fishing'
  | 'inventory'
  | 'market'
  | 'leaderboard'
  | 'player';
const activeModal = ref<ModalKind>(null);

// 时间系统（默认跟随现实时间，支持自由切换四时段）与全街区动态天气
const timeMode = ref<TownTimeMode>(loadSavedTimeMode());
const clockNow = ref(Date.now());
const timeMenuOpen = ref(false);
const weatherMenuOpen = ref(false);
const currentWeather = ref<TownWeatherState | null>(null);

const currentPeriod = computed(() => resolveTimePeriod(timeMode.value, new Date(clockNow.value)));
const currentPeriodMeta = computed(() => TOWN_TIME_PERIODS[currentPeriod.value]);
const localClockText = computed(() => formatLocalClock(new Date(clockNow.value)));
const weatherCountdown = computed(() =>
  currentWeather.value ? formatWeatherCountdown(currentWeather.value.endsAt, clockNow.value) : '—',
);

// 钓鱼、背包与跳蚤市场状态
const fishingPhase = ref<FishingUiPhase>('idle');
const fishingRemaining = ref(60);
const fishingDailyLimit = ref(60);
const fishingUnlockedCount = ref(0);
const fishingTotalCount = ref(28);
const fishingCooldownSec = ref(0);
const pendingListItem = ref<TownInventoryItem | null>(null);
const marketRefreshTick = ref(0);
const selectedSlotId = ref<string | null>(null);
const selectedSlot = computed(
  () => slots.value.find((s) => s.id === selectedSlotId.value) ?? null,
);

// 广告位目录筛选
const dirTab = ref<'slots' | 'mine'>('slots');
const dirZone = ref<string>('all');
const filteredSlots = computed(() =>
  dirZone.value === 'all' ? slots.value : slots.value.filter((s) => s.zone === dirZone.value),
);

// 申请广告表单
const applyBusy = ref(false);
const applyForm = reactive({
  content_type: 'custom' as 'custom' | 'artwork',
  artwork_id: 0,
  title: '',
  subtitle: '',
  badge: '',
  bg_color: '#1a1b2e',
  accent_color: '#e8734a',
  link_url: '',
  image_base64: '',
});

// 打工小游戏状态
const selectedJobKey = ref<TownJobDef['key']>('gallery_guide');
const workProgress = ref(0);
const workActive = ref(false);
const workBusy = ref(false);
const liveCooldowns = reactive<Record<string, number>>({});
let workTickTimer: ReturnType<typeof setInterval> | null = null;
let cooldownTimer: ReturnType<typeof setInterval> | null = null;

// 装扮商店状态（含载具与四朝向预览）
const shopCategory = ref<'hat' | 'title' | 'aura' | 'outfit' | 'vehicle'>('hat');
const shopBusyKey = ref<string | null>(null);
const vehicleToggleBusy = ref(false);
const previewDir = ref<TownDir>('right');
const tryOn = reactive<{
  hat: string | null;
  title: string | null;
  aura: string | null;
  outfit: string | null;
  fishingApparel: string | null;
  vehicle: string | null;
  avatarColor: string;
}>({
  hat: null,
  title: null,
  aura: null,
  outfit: null,
  fishingApparel: null,
  vehicle: null,
  avatarColor: '#e07a5f',
});

const activeVehicleKey = computed(() =>
  me.value?.wallet.riding_vehicle ? me.value.wallet.equipped_vehicle : null,
);
const activeVehicleMeta = computed(() => getVehicleMeta(activeVehicleKey.value));
const ownsAnyVehicle = computed(() =>
  (me.value?.ownedCosmetics ?? []).some((key) => key.startsWith('vehicle_')),
);

// 打卡/点歌/公告状态
const checkinBusy = ref(false);
const jukeboxBusy = ref(false);
const jukeboxMessage = ref('');
const noticeBusy = ref(false);
const noticeContent = ref('');
const noticeColor = ref('#fef3c7');
const noticeColors = ['#fef3c7', '#fce7f3', '#dbeafe', '#dcfce7', '#ede9fe', '#ffedd5'];

const cosmeticMap = computed(() => new Map(cosmetics.value.map((c) => [c.key, c])));
const filteredCosmetics = computed(() =>
  cosmetics.value.filter((c) => c.category === shopCategory.value),
);
const ownedSet = computed(() => new Set(me.value?.ownedCosmetics ?? []));
const isLoggedActive = computed(() => isActive());

const ZONE_LABELS: Record<string, string> = {
  plaza: '中心广场',
  avenue: '商业大道',
  gallery: '美术馆前',
  arcade: '游戏街区',
  park: '公园长廊',
};

const TIER_LABELS: Record<string, string> = {
  mega: 'LED 巨屏',
  large: '大道灯箱',
  standard: '街区展板',
  poster: '公园海报',
};

// 引擎实例、键盘与移动端固定 360° 虚拟摇杆状态
const renderer = new TownRenderer();
const minimapRenderer = new TownMinimapRenderer();
let lastMinimapDraw = 0;
let socketClient: TownSocketClient | null = null;
let rafId = 0;
let lastFrameTs = 0;
let cameraX = TOWN_SPAWN.x - 480;
let cameraY = TOWN_SPAWN.y - 320;
const keysPressed = new Set<string>();

const JOYSTICK_MAX_RADIUS = 38;
const joystickBaseRef = ref<HTMLDivElement | null>(null);
const joystickDragging = ref(false);
const joystickKnob = reactive({ x: 0, y: 0 });
const joystickVec = reactive({ x: 0, y: 0 });
let joystickPointerId: number | null = null;

function updateJoystickFromPoint(clientX: number, clientY: number): void {
  const el = joystickBaseRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const rawDx = clientX - cx;
  const rawDy = clientY - cy;
  const dist = Math.hypot(rawDx, rawDy);
  const clamped = Math.min(JOYSTICK_MAX_RADIUS, dist);
  const angle = Math.atan2(rawDy, rawDx);
  const kx = dist > 0.5 ? Math.cos(angle) * clamped : 0;
  const ky = dist > 0.5 ? Math.sin(angle) * clamped : 0;
  joystickKnob.x = kx;
  joystickKnob.y = ky;

  const norm = clamped / JOYSTICK_MAX_RADIUS;
  if (norm < 0.08) {
    joystickVec.x = 0;
    joystickVec.y = 0;
  } else {
    joystickVec.x = (kx / JOYSTICK_MAX_RADIUS);
    joystickVec.y = (ky / JOYSTICK_MAX_RADIUS);
  }
}

function handleJoystickPointerDown(event: PointerEvent): void {
  event.stopPropagation();
  event.preventDefault();
  if (joystickPointerId !== null) return;
  joystickPointerId = event.pointerId;
  joystickDragging.value = true;
  walkTarget.value = null;
  pendingInteractive.value = null;
  try {
    (event.currentTarget as HTMLElement)?.setPointerCapture(event.pointerId);
  } catch {
    // ignore
  }
  updateJoystickFromPoint(event.clientX, event.clientY);
}

function handleJoystickPointerMove(event: PointerEvent): void {
  if (joystickPointerId !== event.pointerId) return;
  event.stopPropagation();
  event.preventDefault();
  updateJoystickFromPoint(event.clientX, event.clientY);
}

function resetJoystick(event?: PointerEvent): void {
  if (event && joystickPointerId !== event.pointerId) return;
  if (event) {
    event.stopPropagation();
    try {
      (event.currentTarget as HTMLElement)?.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  }
  joystickPointerId = null;
  joystickDragging.value = false;
  joystickKnob.x = 0;
  joystickKnob.y = 0;
  joystickVec.x = 0;
  joystickVec.y = 0;
}

function showBanner(text: string, icon: TownIconName | null = null): void {
  bannerText.value = text;
  bannerIcon.value = icon;
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    bannerText.value = '';
    bannerIcon.value = null;
  }, 5500);
}

function addCoinFloat(text: string, color = '#fbbf24'): void {
  const ts = performance.now();
  coinFloats.push({
    x: localPlayer.x,
    y: localPlayer.y - 64,
    text,
    color,
    startedAt: ts,
    expiresAt: ts + 1400,
  });
}

/** 未登录时唤起站内 AuthModal；pending 账号给予提示 */
function requireLoginForAction(hint = '请先登录解锁街区互动'): boolean {
  if (!authState.user) {
    toast(hint);
    openAuth('login');
    return false;
  }
  if (authState.user.status !== 'active') {
    toast('账号审核通过后即可参与街区互动');
    return false;
  }
  return true;
}

function titleTextOf(key: string | null): string | null {
  if (!key) return null;
  return cosmeticMap.value.get(key)?.badgeText ?? null;
}

// ---------- 数据加载 ----------
async function loadBootstrap(): Promise<void> {
  try {
    const res = await api.town.bootstrap();
    slots.value = res.slots;
    jobs.value = res.jobs;
    cosmetics.value = res.cosmetics;
    tracks.value = res.tracks;
    if (res.avatarColors.length) avatarColors.value = res.avatarColors;
    notices.value = res.notices;
    currentTrack.value = res.jukebox.current;
    trackQueue.value = res.jukebox.queue;
    onlineCount.value = Math.max(1, res.onlineCount);
    if (res.weather) {
      currentWeather.value = res.weather;
    }
    if (typeof res.fishingDailyLimit === 'number') {
      fishingDailyLimit.value = res.fishingDailyLimit;
    }
    if (typeof res.fishingCatalogCount === 'number') {
      fishingTotalCount.value = res.fishingCatalogCount;
    }
    if (res.jukebox.current) {
      audio.setTrack(res.jukebox.current.track_id);
    }
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '加载街区数据失败');
  } finally {
    loading.value = false;
  }
}

async function loadMe(): Promise<void> {
  if (!isActive()) {
    me.value = null;
    return;
  }
  try {
    const res = await api.town.me();
    me.value = res;
    for (const [k, v] of Object.entries(res.jobCooldowns)) {
      liveCooldowns[k] = v;
    }
    syncTryOnFromWallet();
  } catch {
    // 忽略未登录或临时错误
  }
}

async function syncInventoryStats(): Promise<void> {
  if (!isActive()) return;
  try {
    const inv = await api.town.inventory();
    applyInventoryMeta(inv);
  } catch {
    // ignore
  }
}

function applyInventoryMeta(inv: TownInventoryResponse): void {
  fishingRemaining.value = inv.fishingRemaining;
  fishingDailyLimit.value = inv.dailyLimit;
  fishingUnlockedCount.value = inv.unlockedCount;
  fishingTotalCount.value = inv.totalCount;
  fishingCooldownSec.value = inv.cooldownRemainingSec;
}

function selectTimeMode(mode: TownTimeMode): void {
  timeMode.value = mode;
  saveTimeMode(mode);
  timeMenuOpen.value = false;
  const label = TOWN_TIME_MODE_OPTIONS.find((o) => o.mode === mode)?.label ?? '跟随现实';
  toast(mode === 'realtime' ? '街区时间已恢复跟随现实本地时钟' : `街区时段已切换为「${label}」`);
}

function toggleTimeMenu(): void {
  timeMenuOpen.value = !timeMenuOpen.value;
  if (timeMenuOpen.value) weatherMenuOpen.value = false;
}

function toggleWeatherMenu(): void {
  weatherMenuOpen.value = !weatherMenuOpen.value;
  if (weatherMenuOpen.value) timeMenuOpen.value = false;
}

function closeEnvMenus(): void {
  timeMenuOpen.value = false;
  weatherMenuOpen.value = false;
}

function openFishingModal(): void {
  closeEnvMenus();
  if (!requireLoginForAction('登录后即可在动物园池塘抛竿钓鱼')) return;
  // 走进池塘垂钓时自动收起载具站立钓鱼
  if (me.value?.wallet.riding_vehicle) {
    void setVehicleRiding(false, true);
  }
  localPlayer.dir = 'down';
  fishingPhase.value = 'idle';
  activeModal.value = 'fishing';
  void syncInventoryStats();
}

function openInventoryModal(listItem: TownInventoryItem | null = null): void {
  closeEnvMenus();
  if (!requireLoginForAction('登录后即可查看街区背包与鱼获图鉴')) return;
  pendingListItem.value = listItem;
  activeModal.value = 'inventory';
}

function openMarketModal(): void {
  closeEnvMenus();
  activeModal.value = 'market';
}

function openLeaderboardModal(): void {
  closeEnvMenus();
  activeModal.value = 'leaderboard';
}

function handleFishingApparelEquipped(itemKey: string | null): void {
  if (me.value) {
    me.value.wallet.equipped_fishing_apparel = itemKey;
  }
  tryOn.fishingApparel = itemKey;
  if (activeModal.value === 'shop') {
    renderAvatarPreview();
  }
}

async function setVehicleRiding(riding: boolean, silent = false): Promise<void> {
  if (!isActive() || vehicleToggleBusy.value) return;
  vehicleToggleBusy.value = true;
  try {
    const res = await api.town.toggleVehicle(riding);
    if (me.value) {
      me.value.wallet.equipped_vehicle = res.vehicle;
      me.value.wallet.riding_vehicle = res.riding;
    }
    if (!silent) {
      const meta = getVehicleMeta(res.vehicle);
      toast(
        res.riding && meta
          ? `已骑上「${meta.name}」（移速 ${meta.speedMultiplier}×）`
          : '已下车收起载具',
      );
    }
  } catch (err) {
    if (!silent) {
      toast(err instanceof HttpError ? err.message : '切换载具状态失败');
    }
  } finally {
    vehicleToggleBusy.value = false;
  }
}

async function handleToggleVehicle(): Promise<void> {
  closeEnvMenus();
  if (!requireLoginForAction('登录后即可购买并骑乘街区载具')) return;
  if (!me.value?.wallet.equipped_vehicle && !ownsAnyVehicle.value) {
    toast('你还没有街区载具，先去潮品店挑一辆吧！');
    openShopModal('vehicle');
    return;
  }
  await setVehicleRiding(!me.value?.wallet.riding_vehicle);
}

function handleFishingCaught(res: TownFishingCastResponse): void {
  fishingRemaining.value = res.fishingRemaining;
  fishingDailyLimit.value = res.dailyLimit;
  fishingCooldownSec.value = res.cooldownSec;
  if (res.isNewCatalog) {
    fishingUnlockedCount.value = Math.min(fishingTotalCount.value, fishingUnlockedCount.value + 1);
  }
  if (res.weather) currentWeather.value = res.weather;
  addCoinFloat(`获得 ${res.item.name}`, '#38bdf8');
}

function handleFishingRecycled(payload: { itemId: number; earned: number; coins: number }): void {
  if (me.value) {
    me.value.wallet.coins = payload.coins;
    me.value.wallet.total_earned += payload.earned;
  }
  addCoinFloat(`+${payload.earned} 币`, '#fbbf24');
}

function handleModalCoinsUpdated(payload: { coins: number; delta: number; label: string }): void {
  if (me.value) {
    me.value.wallet.coins = payload.coins;
    if (payload.delta > 0) me.value.wallet.total_earned += payload.delta;
  }
  addCoinFloat(payload.label, payload.delta >= 0 ? '#fbbf24' : '#f87171');
}

function goFishingFromModal(): void {
  closeModal();
  teleportTo(520, 1492, '湖畔钓台');
  openFishingModal();
}

function syncTryOnFromWallet(): void {
  const w = me.value?.wallet;
  if (!w) return;
  tryOn.hat = w.equipped_hat;
  tryOn.title = w.equipped_title;
  tryOn.aura = w.equipped_aura;
  tryOn.outfit = w.equipped_outfit;
  tryOn.fishingApparel = w.equipped_fishing_apparel ?? null;
  tryOn.vehicle = w.equipped_vehicle ?? null;
  tryOn.avatarColor = w.avatar_color;
}

async function refreshBillboards(): Promise<void> {
  try {
    const res = await api.town.bootstrap();
    slots.value = res.slots;
  } catch {
    // ignore
  }
}

// ---------- 交互动作 ----------
function teleportTo(x: number, y: number, label?: string): void {
  localPlayer.x = x;
  localPlayer.y = y;
  walkTarget.value = null;
  socketClient?.sendStateNow(true);
  if (label) toast(`已抵达 ${label}`);
}

function triggerInteractive(target: InteractiveTarget): void {
  if (target.type === 'billboard') {
    selectedSlotId.value = target.slot.id;
    activeModal.value = 'billboard';
    return;
  }
  const spot = target.spot;
  if (spot.kind === 'portal' && spot.route) {
    if (spot.route !== '/' && !isActive()) {
      requireLoginForAction('进入该站内空间需要先登录');
      return;
    }
    void router.push(spot.route);
    return;
  }
  if (spot.kind === 'checkin') {
    activeModal.value = 'checkin';
  } else if (spot.kind === 'jukebox') {
    activeModal.value = 'jukebox';
  } else if (spot.kind === 'notices') {
    activeModal.value = 'notices';
  } else if (spot.kind === 'shop') {
    openShopModal();
  } else if (spot.kind === 'fishing') {
    openFishingModal();
  } else if (spot.kind === 'market') {
    openMarketModal();
  } else if (spot.kind === 'job') {
    selectedJobKey.value = spot.jobKey ?? 'gallery_guide';
    workProgress.value = 0;
    workActive.value = false;
    activeModal.value = 'work';
  }
}

function openShopModal(initialTab?: 'hat' | 'title' | 'aura' | 'outfit' | 'vehicle'): void {
  syncTryOnFromWallet();
  if (initialTab) {
    shopCategory.value = initialTab;
  }
  previewDir.value = shopCategory.value === 'vehicle' ? 'right' : 'down';
  activeModal.value = 'shop';
  void nextTick(renderAvatarPreview);
}

function openDirectoryModal(): void {
  dirTab.value = 'slots';
  activeModal.value = 'directory';
}

function closeModal(): void {
  activeModal.value = null;
  pendingListItem.value = null;
  fishingPhase.value = 'idle';
  stopWorkTimer();
}

// 广告牌点击统计与外链打开
async function handleBillboardLinkClick(slot: TownBillboardSlot, order: TownBillboardOrder): Promise<void> {
  void api.town.reportClick(slot.id).catch(() => {});
  order.clicks += 1;
  if (!order.link_url) return;
  if (order.link_url.startsWith('/')) {
    closeModal();
    void router.push(order.link_url);
  } else {
    window.open(order.link_url, '_blank', 'noopener,noreferrer');
  }
}

function openApplyForSlot(slot: TownBillboardSlot): void {
  if (!requireLoginForAction('登录后即可认领路边广告位')) return;
  selectedSlotId.value = slot.id;
  applyForm.content_type = 'custom';
  applyForm.artwork_id = me.value?.myPublishedArtworks[0]?.id ?? 0;
  applyForm.title = '';
  applyForm.subtitle = '';
  applyForm.badge = '街区推荐';
  applyForm.bg_color = '#1a1b2e';
  applyForm.accent_color = '#e8734a';
  applyForm.link_url = '';
  applyForm.image_base64 = '';
  activeModal.value = 'apply';
}

function handleApplyImageFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 4.5 * 1024 * 1024) {
    toast('图片不能超过 4.5MB');
    input.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      applyForm.image_base64 = reader.result;
    }
  };
  reader.readAsDataURL(file);
}

async function submitBillboardApply(): Promise<void> {
  if (!selectedSlot.value) return;
  if (!requireLoginForAction('请先登录后提交申请')) return;
  if (!applyForm.title.trim()) {
    toast('请填写广告标题');
    return;
  }
  if (applyForm.content_type === 'artwork' && !applyForm.artwork_id) {
    toast('请选择一件你已发布的作品');
    return;
  }
  applyBusy.value = true;
  try {
    const res = await api.town.applyBillboard(selectedSlot.value.id, {
      content_type: applyForm.content_type,
      artwork_id: applyForm.content_type === 'artwork' ? applyForm.artwork_id : undefined,
      title: applyForm.title.trim(),
      subtitle: applyForm.subtitle.trim(),
      badge: applyForm.badge.trim(),
      bg_color: applyForm.bg_color,
      accent_color: applyForm.accent_color,
      link_url: applyForm.link_url.trim() || undefined,
      image_base64: applyForm.content_type === 'custom' ? applyForm.image_base64 || undefined : undefined,
    });
    if (me.value) me.value.wallet.coins = res.coins;
    toast('申请已提交！管理员审核通过后立即上架');
    await loadMe();
    dirTab.value = 'mine';
    activeModal.value = 'directory';
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '提交申请失败');
  } finally {
    applyBusy.value = false;
  }
}

// 每日打卡
async function handleCheckin(): Promise<void> {
  if (!requireLoginForAction('登录后即可每日打卡领虚拟币')) return;
  checkinBusy.value = true;
  try {
    const res = await api.town.checkin();
    addCoinFloat(`+${res.reward} 币`, '#fbbf24');
    toast(`打卡成功！连续 ${res.streak} 天，获得 +${res.reward} 币`);
    await loadMe();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '打卡失败');
  } finally {
    checkinBusy.value = false;
  }
}

// 轻量 3 秒打工互动
function stopWorkTimer(): void {
  if (workTickTimer) {
    clearInterval(workTickTimer);
    workTickTimer = null;
  }
  workActive.value = false;
}

function startWorkShift(): void {
  if (!requireLoginForAction('登录后即可在街区打工赚币')) return;
  const cd = liveCooldowns[selectedJobKey.value] ?? 0;
  if (cd > 0) {
    toast(`该岗位冷却中，还需 ${cd} 秒`);
    return;
  }
  if ((me.value?.workRemaining ?? 1) <= 0) {
    toast('今日打工次数已达上限，明天再来吧');
    return;
  }
  workProgress.value = 0;
  workActive.value = true;
  stopWorkTimer();
  workActive.value = true;
  workTickTimer = setInterval(() => {
    workProgress.value = Math.min(100, workProgress.value + 4);
    if (workProgress.value >= 100) {
      stopWorkTimer();
      void finishWorkShift();
    }
  }, 120);
}

function boostWorkShift(): void {
  if (!workActive.value) return;
  workProgress.value = Math.min(100, workProgress.value + 16);
  if (workProgress.value >= 100) {
    stopWorkTimer();
    void finishWorkShift();
  }
}

async function finishWorkShift(): Promise<void> {
  if (workBusy.value) return;
  workBusy.value = true;
  try {
    const res = await api.town.work(selectedJobKey.value);
    if (me.value) {
      me.value.wallet.coins = res.coins;
      me.value.workRemaining = res.workRemaining;
    }
    liveCooldowns[res.jobKey] = res.cooldownSec;
    addCoinFloat(`+${res.reward} 币`, '#4ade80');
    toast(`${res.jobName}完成！获得 +${res.reward} 币`);
    workProgress.value = 0;
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '打工结算失败');
    workProgress.value = 0;
  } finally {
    workBusy.value = false;
  }
}

// 装扮商店购买与穿戴
function previewItem(item: TownCosmeticDef): void {
  if (item.category === 'hat') tryOn.hat = tryOn.hat === item.key ? null : item.key;
  if (item.category === 'title') tryOn.title = tryOn.title === item.key ? null : item.key;
  if (item.category === 'aura') tryOn.aura = tryOn.aura === item.key ? null : item.key;
  if (item.category === 'outfit') tryOn.outfit = tryOn.outfit === item.key ? null : item.key;
  if (item.category === 'vehicle') {
    tryOn.vehicle = tryOn.vehicle === item.key ? null : item.key;
    previewDir.value = 'right';
  }
  renderAvatarPreview();
}

function cyclePreviewDir(): void {
  const order: TownDir[] = ['down', 'right', 'up', 'left'];
  const idx = order.indexOf(previewDir.value);
  previewDir.value = order[(idx + 1) % order.length];
  renderAvatarPreview();
}

async function buyItem(item: TownCosmeticDef): Promise<void> {
  if (!requireLoginForAction('登录后即可购买像素装扮与载具')) return;
  shopBusyKey.value = item.key;
  try {
    const res = await api.town.buyCosmetic(item.key);
    if (me.value) {
      me.value.wallet.coins = res.coins;
      if (!me.value.ownedCosmetics.includes(item.key)) {
        me.value.ownedCosmetics.push(item.key);
      }
    }
    toast(`已购入「${item.name}」`);
    // 购买后直接穿戴或骑乘
    await equipItem(item.category, item.key);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '购买失败');
  } finally {
    shopBusyKey.value = null;
  }
}

async function equipItem(
  category: 'hat' | 'title' | 'aura' | 'outfit' | 'vehicle',
  key: string | null,
): Promise<void> {
  if (!requireLoginForAction('登录后即可穿戴装扮或骑乘载具')) return;
  shopBusyKey.value = key ?? `clear-${category}`;
  try {
    const res = await api.town.equipAvatar({
      [category]: key,
      ...(category === 'vehicle' ? { riding: Boolean(key) } : {}),
    });
    if (me.value) {
      me.value.wallet.equipped_hat = res.equipped.hat;
      me.value.wallet.equipped_title = res.equipped.title;
      me.value.wallet.equipped_aura = res.equipped.aura;
      me.value.wallet.equipped_outfit = res.equipped.outfit;
      me.value.wallet.equipped_fishing_apparel = res.equipped.fishingApparel;
      me.value.wallet.equipped_vehicle = res.equipped.equippedVehicle;
      me.value.wallet.riding_vehicle = res.equipped.ridingVehicle;
      me.value.wallet.avatar_color = res.equipped.avatarColor;
    }
    syncTryOnFromWallet();
    renderAvatarPreview();
    if (category === 'vehicle') {
      toast(key ? '已装备并骑上载具，按 V 键可随时上下车' : '已收起载具');
    } else {
      toast(key ? '已穿戴并同步全街区' : '已卸下装扮');
    }
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    shopBusyKey.value = null;
  }
}

async function selectAvatarColor(color: string): Promise<void> {
  tryOn.avatarColor = color;
  renderAvatarPreview();
  if (!isActive()) return;
  try {
    const res = await api.town.equipAvatar({ avatar_color: color });
    if (me.value) me.value.wallet.avatar_color = res.equipped.avatarColor;
  } catch {
    // ignore
  }
}

function renderAvatarPreview(): void {
  const canvas = previewCanvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
  const showVehicle = shopCategory.value === 'vehicle' ? tryOn.vehicle : null;
  drawPixelAvatar(
    ctx,
    canvas.width / 2,
    canvas.height / 2 + (showVehicle ? 40 : 44),
    {
      dir: previewDir.value,
      moving: Boolean(showVehicle),
      avatarColor: tryOn.avatarColor,
      hat: tryOn.hat,
      aura: tryOn.aura,
      outfit: tryOn.outfit,
      fishingApparel: tryOn.fishingApparel,
      vehicle: showVehicle,
      isGuest: false,
    },
    performance.now(),
    showVehicle ? 1.48 : 1.72,
  );
}

// 点歌与音乐开关
async function toggleMusic(): Promise<void> {
  musicOn.value = await audio.toggle();
  toast(musicOn.value ? '街区音乐已开启' : '街区音乐已静音');
}

async function handleRequestTrack(track: TownTrackDef): Promise<void> {
  if (!requireLoginForAction('登录后即可花币点歌并向全街区播报')) return;
  jukeboxBusy.value = true;
  try {
    const res = await api.town.requestJukebox(track.id, jukeboxMessage.value.trim());
    if (me.value) me.value.wallet.coins = res.coins;
    jukeboxMessage.value = '';
    toast(`点播《${track.title}》成功！`);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '点歌失败');
  } finally {
    jukeboxBusy.value = false;
  }
}

// 便利贴公告
async function handleAddNotice(): Promise<void> {
  if (!requireLoginForAction('登录后即可张贴社区便利贴')) return;
  if (!noticeContent.value.trim()) {
    toast('请输入便利贴内容');
    return;
  }
  noticeBusy.value = true;
  try {
    await api.town.addNotice(noticeContent.value.trim(), noticeColor.value);
    noticeContent.value = '';
    toast('便利贴已贴上公告板');
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '发布便利贴失败');
  } finally {
    noticeBusy.value = false;
  }
}

// 聊天与表情
function openMobileChat(): void {
  closeEnvMenus();
  mobileChatOpen.value = true;
  void nextTick(() => {
    chatInputRef.value?.focus();
  });
}

function closeMobileChat(): void {
  mobileChatOpen.value = false;
}

function submitChat(): void {
  if (!requireLoginForAction('登录后即可发送头顶气泡聊天')) return;
  const text = chatInput.value.trim();
  if (!text) return;
  socketClient?.sendChat(text);
  chatInput.value = '';
  if (mobileChatOpen.value) {
    mobileChatOpen.value = false;
  }
}

function sendQuickEmote(key: string): void {
  if (!requireLoginForAction('登录后即可发送街区表情')) return;
  socketClient?.sendEmote(key);
  if (mobileChatOpen.value) {
    mobileChatOpen.value = false;
  }
}

// ---------- Canvas 点击、键盘、主循环 ----------
function hitTestRemotePlayer(worldX: number, worldY: number): TownRemotePlayer | null {
  for (let i = remotePlayers.value.length - 1; i >= 0; i -= 1) {
    const p = remotePlayers.value[i];
    if (
      Math.abs(worldX - p.x) <= 22 &&
      worldY >= p.y - 54 &&
      worldY <= p.y + 18
    ) {
      return p;
    }
  }
  return null;
}

function openPlayerProfile(player: TownRemotePlayer): void {
  if (player.isGuest || !player.userId) {
    toast(`${player.nickname} 正在街区观光漫步中～`);
    return;
  }
  selectedPlayer.value = player;
  activeModal.value = 'player';
}

function visitSelectedPlayerProfile(): void {
  const p = selectedPlayer.value;
  if (!p || p.isGuest) return;
  if (!requireLoginForAction('登录后即可查看居民主页与作品集')) return;
  closeModal();
  void router.push(`/u/${encodeURIComponent(p.nickname)}`);
}

function visitSelectedPlayerHall(): void {
  const p = selectedPlayer.value;
  if (!p || p.isGuest || !p.userId) return;
  if (!requireLoginForAction('登录后即可拜访居民的私人 3D 展厅')) return;
  closeModal();
  void router.push(`/hall/visit/${p.userId}`);
}

function handleCanvasPointerDown(event: PointerEvent): void {
  closeEnvMenus();
  if (mobileChatOpen.value) {
    mobileChatOpen.value = false;
  }
  if (activeModal.value) return;
  const canvas = canvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const worldX = cameraX + (event.clientX - rect.left);
  const worldY = cameraY + (event.clientY - rect.top);

  // 1. 优先检测点击其他在线居民或游客
  const hitPlayer = hitTestRemotePlayer(worldX, worldY);
  if (hitPlayer) {
    openPlayerProfile(hitPlayer);
    return;
  }

  // 2. 检测点击广告牌或互动地标
  const hit = hitTestInteractive(worldX, worldY, slots.value);
  if (hit) {
    if (hit.type === 'billboard') {
      const front = getBillboardFrontSpot(hit.slot);
      const dist = Math.hypot(localPlayer.x - front.x, localPlayer.y - front.y);
      const samePending =
        pendingInteractive.value?.type === 'billboard' &&
        pendingInteractive.value.slot.id === hit.slot.id;
      if (dist <= 96 || samePending) {
        pendingInteractive.value = null;
        walkTarget.value = null;
        triggerInteractive(hit);
      } else {
        // 远距离点击广告牌：寻路至正前方安全站位，抵达后自动打开详情
        walkTarget.value = { x: front.x, y: front.y, until: performance.now() + 900 };
        pendingInteractive.value = hit;
      }
      return;
    }
    pendingInteractive.value = null;
    triggerInteractive(hit);
    return;
  }

  pendingInteractive.value = null;
  walkTarget.value = {
    x: Math.max(40, Math.min(TOWN_W - 40, worldX)),
    y: Math.max(40, Math.min(TOWN_H - 40, worldY)),
    until: performance.now() + 900,
  };
}

function handleMinimapClick(event: PointerEvent): void {
  const canvas = minimapCanvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const innerW = Math.max(1, rect.width - MINIMAP_PADDING * 2);
  const innerH = Math.max(1, rect.height - MINIMAP_PADDING * 2);
  const nx = (event.clientX - rect.left - MINIMAP_PADDING) / innerW;
  const ny = (event.clientY - rect.top - MINIMAP_PADDING) / innerH;
  const wx = Math.max(60, Math.min(TOWN_W - 60, nx * TOWN_W));
  const wy = Math.max(60, Math.min(TOWN_H - 60, ny * TOWN_H));
  walkTarget.value = { x: wx, y: wy, until: performance.now() + 900 };
}

function isTypingInInput(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && activeModal.value) {
    closeModal();
    return;
  }
  if (isTypingInInput() || activeModal.value) return;

  const k = event.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    keysPressed.add(k);
    walkTarget.value = null;
    pendingInteractive.value = null;
  } else if (k === 'e' && nearbyTarget.value) {
    event.preventDefault();
    triggerInteractive(nearbyTarget.value);
  } else if (k === 'v') {
    event.preventDefault();
    void handleToggleVehicle();
  }
}

function onKeyUp(event: KeyboardEvent): void {
  keysPressed.delete(event.key.toLowerCase());
}

function drawMinimap(ts: number, viewW: number, viewH: number): void {
  if (!minimapOpen.value) return;
  // 小地图不需要 60fps，节流到约 15fps，移动定位仍然实时可见
  if (ts - lastMinimapDraw < 66) return;
  lastMinimapDraw = ts;
  const canvas = minimapCanvasRef.value;
  if (!canvas) return;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW < 8 || cssH < 8) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  minimapRenderer.render(ctx, cssW, cssH, dpr, {
    theme: currentPeriod.value === 'night' ? 'dark' : 'light',
    now: ts,
    player: { x: localPlayer.x, y: localPlayer.y, dir: localPlayer.dir },
    remotePlayers: remotePlayers.value,
    camX: cameraX,
    camY: cameraY,
    viewW,
    viewH,
  });
}

function stepAndRender(ts: number): void {
  if (document.visibilityState === 'hidden') {
    rafId = 0;
    return;
  }
  const dt = lastFrameTs ? Math.min(0.05, (ts - lastFrameTs) / 1000) : 0.016;
  lastFrameTs = ts;

  // 1. 本地角色移动（键盘 + 移动端 360° 虚拟摇杆 + 点击寻路）
  let vx = 0;
  let vy = 0;
  let analogScale = 1;
  if (keysPressed.has('w') || keysPressed.has('arrowup')) vy -= 1;
  if (keysPressed.has('s') || keysPressed.has('arrowdown')) vy += 1;
  if (keysPressed.has('a') || keysPressed.has('arrowleft')) vx -= 1;
  if (keysPressed.has('d') || keysPressed.has('arrowright')) vx += 1;

  if (vx === 0 && vy === 0 && (joystickVec.x !== 0 || joystickVec.y !== 0)) {
    vx = joystickVec.x;
    vy = joystickVec.y;
    analogScale = Math.min(1, Math.hypot(vx, vy));
  }

  if (vx === 0 && vy === 0 && walkTarget.value) {
    const dx = walkTarget.value.x - localPlayer.x;
    const dy = walkTarget.value.y - localPlayer.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 12) {
      walkTarget.value = null;
      if (pendingInteractive.value) {
        const target = pendingInteractive.value;
        pendingInteractive.value = null;
        triggerInteractive(target);
      }
    } else {
      vx = dx / dist;
      vy = dy / dist;
    }
  }

  const speed = 240 * getVehicleSpeed(activeVehicleKey.value) * analogScale;
  if (vx !== 0 || vy !== 0) {
    const len = Math.hypot(vx, vy) || 1;
    const nx = (vx / len) * speed * dt;
    const ny = (vy / len) * speed * dt;
    const moved = moveWithCollision(localPlayer.x, localPlayer.y, nx, ny, undefined, slots.value);
    const stuck = Math.abs(moved.x - localPlayer.x) < 0.05 && Math.abs(moved.y - localPlayer.y) < 0.05;
    if (stuck) {
      walkTarget.value = null;
      pendingInteractive.value = null;
    }
    localPlayer.x = moved.x;
    localPlayer.y = moved.y;
    localPlayer.moving = !stuck;
    if (Math.abs(vx) > Math.abs(vy)) {
      localPlayer.dir = vx < 0 ? 'left' : 'right';
    } else {
      localPlayer.dir = vy < 0 ? 'up' : 'down';
    }
  } else {
    localPlayer.moving = false;
  }

  // 2. 附近互动检测
  nearbyTarget.value = findNearbyInteractive(localPlayer.x, localPlayer.y, slots.value);

  // 3. 清理过期飘字
  for (let i = coinFloats.length - 1; i >= 0; i -= 1) {
    if (coinFloats[i].expiresAt <= ts) coinFloats.splice(i, 1);
  }

  // 4. 画布尺寸与相机跟随
  const canvas = canvasRef.value;
  if (canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewW = canvas.clientWidth || window.innerWidth;
    const viewH = canvas.clientHeight || window.innerHeight;
    if (canvas.width !== Math.round(viewW * dpr) || canvas.height !== Math.round(viewH * dpr)) {
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
    }

    const targetCamX = Math.max(0, Math.min(TOWN_W - viewW, localPlayer.x - viewW / 2));
    const targetCamY = Math.max(0, Math.min(TOWN_H - viewH, localPlayer.y - viewH / 2));
    cameraX += (targetCamX - cameraX) * Math.min(1, dt * 8);
    cameraY += (targetCamY - cameraY) * Math.min(1, dt * 8);

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.scale(dpr, dpr);

      const wallet = me.value?.wallet;
      const selfAvatar: RenderAvatar = {
        id: selfSocketId.value || 'local',
        userId: authState.user?.id ?? null,
        nickname: isActive() ? authState.user?.nickname || '我' : selfGuestName.value,
        x: localPlayer.x,
        y: localPlayer.y,
        dir: localPlayer.dir,
        moving: localPlayer.moving,
        avatarColor: isActive() ? wallet?.avatar_color ?? '#e07a5f' : selfGuestColor.value,
        hat: isActive() ? wallet?.equipped_hat ?? null : null,
        title: isActive() ? wallet?.equipped_title ?? null : null,
        titleLabel: isActive() ? titleTextOf(wallet?.equipped_title ?? null) : null,
        aura: isActive() ? wallet?.equipped_aura ?? null : null,
        outfit: isActive() ? wallet?.equipped_outfit ?? null : null,
        fishingApparel: isActive() ? wallet?.equipped_fishing_apparel ?? null : null,
        vehicle: isActive() ? activeVehicleKey.value : null,
        isSelf: true,
        isGuest: !isActive(),
      };

      const avatars: RenderAvatar[] = [
        selfAvatar,
        ...remotePlayers.value.map((p) => ({
          ...p,
          titleLabel: titleTextOf(p.title),
        })),
      ];

      renderer.render(ctx, {
        period: currentPeriod.value,
        weather: currentWeather.value,
        now: ts,
        camX: cameraX,
        camY: cameraY,
        viewW,
        viewH,
        slots: slots.value,
        avatars,
        nearby: nearbyTarget.value,
        walkTarget: walkTarget.value,
        chatBubbles,
        emoteBubbles,
        coinFloats,
        fishingAnim:
          activeModal.value === 'fishing'
            ? {
                active: true,
                phase: fishingPhase.value,
                playerId: selfSocketId.value || 'local',
              }
            : null,
        onVisibleActiveBillboard: (slotId) => {
          if (reportedImpressions.has(slotId)) return;
          reportedImpressions.add(slotId);
          void api.town.reportImpression(slotId).catch(() => {});
        },
      });
      ctx.restore();
      drawMinimap(ts, viewW, viewH);
    }
  }

  if (activeModal.value === 'shop') {
    renderAvatarPreview();
  }

  rafId = window.requestAnimationFrame(stepAndRender);
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    keysPressed.clear();
  } else if (!rafId) {
    lastFrameTs = 0;
    rafId = window.requestAnimationFrame(stepAndRender);
  }
}

// 打开任意弹窗时自动复位摇杆并收起移动端聊天条
watch(activeModal, (next) => {
  if (next !== null) {
    resetJoystick();
    mobileChatOpen.value = false;
  }
});

// 登录状态变化时无缝刷新钱包并升级 WebSocket 会话
watch(
  () => `${authState.user?.id ?? 'guest'}:${authState.user?.status ?? ''}`,
  () => {
    void loadMe();
    socketClient?.reconnect();
  },
);

onMounted(() => {
  void loadBootstrap();
  void loadMe();

  socketClient = createTownSocket({
    getState: () => ({
      x: localPlayer.x,
      y: localPlayer.y,
      dir: localPlayer.dir,
      moving: localPlayer.moving,
    }),
    onJoined: (payload) => {
      selfSocketId.value = payload.selfId;
      if (payload.isGuest && payload.self) {
        selfGuestName.value = payload.self.nickname || '观光游客';
        selfGuestColor.value = payload.self.avatarColor || '#e07a5f';
      }
      remotePlayers.value = payload.players;
      onlineCount.value = Math.max(1, payload.onlineCount);
      if (payload.weather) {
        currentWeather.value = payload.weather;
      }
    },
    onPlayers: (players, count) => {
      remotePlayers.value = players;
      onlineCount.value = Math.max(1, count);
    },
    onChat: (msg) => {
      chatBubbles.set(msg.id, {
        id: msg.id,
        text: msg.text,
        expiresAt: performance.now() + 6000,
      });
    },
    onEmote: (msg) => {
      const ts = performance.now();
      emoteBubbles.set(msg.id, {
        id: msg.id,
        key: msg.key,
        startedAt: ts,
        expiresAt: ts + 2800,
      });
    },
    onJukebox: (entry) => {
      currentTrack.value = entry;
      audio.setTrack(entry.track_id);
      const msgPart = entry.message ? `「${entry.message}」` : '';
      showBanner(`${entry.nickname} 点播了《${entry.track_title}》${msgPart}`, 'music-note');
    },
    onBillboardUpdated: () => {
      reportedImpressions.clear();
      void refreshBillboards();
    },
    onNoticeAdded: (notice) => {
      notices.value = [notice, ...notices.value.filter((n) => n.id !== notice.id)].slice(0, 30);
    },
    onWeatherUpdated: (weather) => {
      currentWeather.value = weather;
      showBanner(
        `街区天气变为「${weather.label}」· ${weather.fishingBonusText}`,
        getWeatherIcon(weather.kind),
      );
    },
    onMarketUpdated: () => {
      marketRefreshTick.value += 1;
    },
    onWalletUpdated: ({ coins, delta, note, source }) => {
      if (me.value) {
        me.value.wallet.coins = coins;
        if (delta > 0) {
          me.value.wallet.total_earned += delta;
        }
      } else if (isActive()) {
        void loadMe();
      }
      const noteSuffix = note ? `（${note}）` : '';
      if (source === 'market_sell') {
        addCoinFloat(`+${delta} 币`, '#4ade80');
        toast(`${note || '跳蚤集市售出物品'}，入账 +${delta} 街区币！`);
      } else if (delta > 0) {
        addCoinFloat(`+${delta} 币`, '#fbbf24');
        toast(`管理员为你发放了 +${delta} 街区币${noteSuffix}`);
      } else {
        addCoinFloat(`${delta} 币`, '#f87171');
        toast(`管理员调整了街区币 ${delta}${noteSuffix}`);
      }
    },
    onStatus: (st) => {
      socketStatus.value = st;
    },
    onServerError: (code, message) => {
      if (code === 'AUTH_REQUIRED') {
        openAuth('login');
      }
      toast(message);
    },
  });
  socketClient.start();

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  document.addEventListener('visibilitychange', onVisibilityChange);

  cooldownTimer = setInterval(() => {
    clockNow.value = Date.now();
    for (const key of Object.keys(liveCooldowns)) {
      if (liveCooldowns[key] > 0) liveCooldowns[key] -= 1;
    }
    if (fishingCooldownSec.value > 0) {
      fishingCooldownSec.value -= 1;
    }
  }, 1000);

  rafId = window.requestAnimationFrame(stepAndRender);
});

onBeforeUnmount(() => {
  if (rafId) window.cancelAnimationFrame(rafId);
  if (cooldownTimer) clearInterval(cooldownTimer);
  if (bannerTimer) clearTimeout(bannerTimer);
  stopWorkTimer();
  socketClient?.stop();
  renderer.dispose();
  minimapRenderer.dispose();
  audio.dispose();
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  document.removeEventListener('visibilitychange', onVisibilityChange);
});

function formatDate(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString('zh-CN');
}

const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: '待审核',
  active: '投放中',
  rejected: '已驳回（已退币）',
  expired: '已到期',
  removed: '已下架',
};
</script>

<template>
  <div class="town-root">
    <canvas
      ref="canvasRef"
      class="town-canvas"
      @pointerdown="handleCanvasPointerDown"
    />

    <!-- 顶部精简 HUD -->
    <div class="town-topbar">
      <div class="town-topbar-group">
        <button class="town-pill" @click="router.push('/')">
          <TownIcon name="arrow-left" :size="14" />
          <span>首页</span>
        </button>
        <div class="town-pill">
          <span class="town-status-dot" :class="socketStatus"></span>
          <span class="town-status-long">2D 像素街区</span>
          <span class="town-status-short">街区</span>
          <span class="town-online-text" style="color: var(--muted)">· {{ onlineCount }} 人在线</span>
        </div>

        <!-- 时间胶囊（默认跟随现实，可自由切换四时段） -->
        <div class="town-popover-wrap">
          <button
            class="town-pill town-env-pill"
            type="button"
            title="点击切换街区时间（默认跟随现实）"
            @click.stop="toggleTimeMenu"
          >
            <TownIcon :name="currentPeriodMeta.icon" :size="14" />
            <span>{{ timeMode === 'realtime' ? `${localClockText} · ${currentPeriodMeta.label}` : `${currentPeriodMeta.label} · 锁定` }}</span>
          </button>
          <div v-if="timeMenuOpen" class="town-popover" @click.stop>
            <div class="town-popover-title">街区时段切换</div>
            <button
              v-for="opt in TOWN_TIME_MODE_OPTIONS"
              :key="opt.mode"
              type="button"
              class="town-popover-opt"
              :class="{ active: timeMode === opt.mode }"
              @click="selectTimeMode(opt.mode)"
            >
              <span class="town-popover-opt-label">
                <TownIcon :name="opt.icon" :size="14" />
                <span>{{ opt.label }}</span>
              </span>
              <span class="town-popover-hint">{{ opt.hint }}</span>
            </button>
          </div>
        </div>

        <!-- 全街区同步动态天气胶囊 -->
        <div v-if="currentWeather" class="town-popover-wrap">
          <button
            class="town-pill town-env-pill"
            type="button"
            :title="currentWeather.fishingBonusText"
            @click.stop="toggleWeatherMenu"
          >
            <TownIcon :name="getWeatherIcon(currentWeather.kind)" :size="14" />
            <span>{{ currentWeather.label }}</span>
            <span class="town-weather-timer">· {{ weatherCountdown }}</span>
          </button>
          <div v-if="weatherMenuOpen" class="town-popover town-weather-popover" @click.stop>
            <div class="town-popover-title town-title-with-icon">
              <TownIcon :name="getWeatherIcon(currentWeather.kind)" :size="14" />
              <span>当前全街区天气：{{ currentWeather.label }}</span>
            </div>
            <p class="town-popover-desc">{{ currentWeather.fishingBonusText }}</p>
            <div class="town-popover-meta">
              <span>预计剩余持续时间</span>
              <strong>{{ weatherCountdown }}</strong>
            </div>
            <button
              type="button"
              class="btn btn-sm btn-primary town-btn-icon"
              style="width: 100%; margin-top: 8px; justify-content: center"
              @click="goFishingFromModal"
            >
              <TownIcon name="fishing" :size="14" />
              <span>前往动物园湖畔钓台</span>
            </button>
          </div>
        </div>

        <button class="town-pill town-jukebox-bar" @click="activeModal = 'jukebox'">
          <TownIcon name="music-note" :size="14" class="town-jukebox-note" />
          <span>{{ currentTrack ? currentTrack.track_title : '点歌台待播' }}</span>
        </button>
        <button class="town-pill" :title="musicOn ? '静音' : '开启街区音乐'" @click="toggleMusic">
          <TownIcon :name="musicOn ? 'volume-on' : 'volume-off'" :size="14" />
          <span>{{ musicOn ? '音乐开' : '静音' }}</span>
        </button>
      </div>

      <div class="town-topbar-group">
        <ThemeToggle />
        <button
          v-if="isLoggedActive && me"
          class="town-pill gold"
          @click="activeModal = 'checkin'"
        >
          <TownIcon name="coin" :size="14" />
          <span>{{ me.wallet.coins }} 币</span>
        </button>
        <button
          v-else
          class="town-pill accent"
          @click="openAuth('login')"
        >
          <span class="town-login-long">游客观光 · 登录解锁互动</span>
          <span class="town-login-short">登录 / 注册</span>
        </button>
        <button
          class="town-pill town-pill-vehicle"
          :class="{ accent: Boolean(activeVehicleKey) }"
          :disabled="vehicleToggleBusy"
          :title="activeVehicleMeta ? `当前骑乘：${activeVehicleMeta.name}（${activeVehicleMeta.speedMultiplier}× · 按 V 上下车）` : '街区载具（按 V 快捷上下车）'"
          @click="handleToggleVehicle"
        >
          <TownIcon :name="activeVehicleMeta ? 'walk' : 'bicycle'" :size="14" />
          <span>
            {{
              activeVehicleMeta
                ? '下车'
                : ownsAnyVehicle || me?.wallet.equipped_vehicle
                  ? '上车'
                  : '载具'
            }}
          </span>
        </button>
        <button class="town-pill" @click="openLeaderboardModal">
          <TownIcon name="trophy" :size="14" />
          <span>鱼王榜</span>
        </button>
        <button class="town-pill" @click="openInventoryModal()">
          <TownIcon name="backpack" :size="14" />
          <span>背包</span>
        </button>
        <button class="town-pill" @click="openMarketModal">
          <TownIcon name="store" :size="14" />
          <span>集市</span>
        </button>
        <button class="town-pill town-pill-minor" @click="openShopModal()">装扮店</button>
        <button class="town-pill town-pill-minor" @click="openDirectoryModal">广告牌</button>
        <button class="town-pill town-pill-minor" @click="activeModal = 'notices'">公告板</button>
        <button v-if="isAdmin()" class="town-pill" @click="router.push('/admin/town')">街区后台</button>
      </div>
    </div>

    <!-- 点歌广播弹幕 -->
    <div v-if="bannerText" class="town-banner">
      <TownIcon v-if="bannerIcon" :name="bannerIcon" :size="14" />
      <span>{{ bannerText }}</span>
    </div>

    <!-- 右上角迷你像素地图（可收起，小屏默认收起） -->
    <aside class="town-minimap-box" :class="{ collapsed: !minimapOpen }">
      <div class="town-minimap-head">
        <span class="town-minimap-title">街区小地图</span>
        <span v-if="minimapOpen" class="town-minimap-hint">点击寻路</span>
        <button
          class="town-minimap-toggle"
          type="button"
          :aria-expanded="minimapOpen"
          :title="minimapOpen ? '收起小地图' : '展开小地图'"
          @click.stop="minimapOpen = !minimapOpen"
        >
          <span>{{ minimapOpen ? '收起' : '展开' }}</span>
          <TownIcon :name="minimapOpen ? 'chevron-up' : 'chevron-down'" :size="12" />
        </button>
      </div>
      <div v-show="minimapOpen" class="town-minimap-body">
        <canvas
          ref="minimapCanvasRef"
          class="town-minimap-canvas"
          aria-label="街区迷你地图，点击可寻路"
          @pointerdown.prevent="handleMinimapClick"
        ></canvas>
        <div class="town-minimap-legend">
          <span><i class="legend-dot self"></i>我</span>
          <span><i class="legend-dot other"></i>居民</span>
          <span><i class="legend-box"></i>视野</span>
        </div>
        <div class="town-tp-grid">
          <button
            v-for="lm in TELEPORT_LANDMARKS"
            :key="lm.id"
            class="town-tp-btn"
            :style="{ borderColor: `color-mix(in srgb, ${lm.color} 55%, transparent)` }"
            @click="teleportTo(lm.x, lm.y, lm.name)"
          >
            <span class="town-tp-dot" :style="{ background: lm.color }"></span>
            {{ lm.name }}
          </button>
        </div>
      </div>
    </aside>
    <!-- 靠近互动提示 -->
    <div
      v-if="nearbyTarget && !activeModal"
      class="town-nearby-bar"
      :class="{ 'chat-open': mobileChatOpen }"
      @pointerdown.stop
      @click="triggerInteractive(nearbyTarget)"
    >
      <span class="town-nearby-key">E</span>
      <div>
        <div class="town-nearby-text">
          {{ nearbyTarget.type === 'billboard' ? nearbyTarget.slot.name : nearbyTarget.spot.label }}
        </div>
        <div class="town-nearby-sub">
          {{
            nearbyTarget.type === 'billboard'
              ? (nearbyTarget.slot.order ? nearbyTarget.slot.order.title : `空置招租 · ${nearbyTarget.slot.price_coins} 币`)
              : nearbyTarget.spot.hint
          }}
        </div>
      </div>
    </div>

    <!-- 移动端底部居中固定 360° 虚拟摇杆 -->
    <div
      v-show="!activeModal"
      ref="joystickBaseRef"
      class="town-joystick"
      :class="{ dragging: joystickDragging }"
      aria-label="虚拟摇杆"
      @pointerdown="handleJoystickPointerDown"
      @pointermove="handleJoystickPointerMove"
      @pointerup="resetJoystick"
      @pointercancel="resetJoystick"
      @lostpointercapture="resetJoystick"
    >
      <div class="town-joystick-ring">
        <span class="town-joystick-tick north"></span>
        <span class="town-joystick-tick south"></span>
        <span class="town-joystick-tick west"></span>
        <span class="town-joystick-tick east"></span>
      </div>
      <div
        class="town-joystick-knob"
        :style="{ transform: `translate3d(${joystickKnob.x}px, ${joystickKnob.y}px, 0)` }"
      >
        <span class="town-joystick-core"></span>
      </div>
    </div>

    <!-- 移动端摇杆左侧：收起的聊天气泡按钮 + 上/下车按钮 -->
    <div v-if="!activeModal" class="town-mobile-left">
      <button
        v-if="!mobileChatOpen"
        type="button"
        class="town-mobile-chat-fab"
        aria-label="打开气泡聊天与表情"
        @pointerdown.stop
        @click.stop="openMobileChat"
      >
        <TownIcon name="chat" :size="15" />
        <span>聊天</span>
      </button>
      <button
        type="button"
        class="town-mobile-btn"
        :class="{ active: Boolean(activeVehicleKey) }"
        :disabled="vehicleToggleBusy"
        @pointerdown.stop
        @click.stop="handleToggleVehicle"
      >
        <TownIcon :name="activeVehicleKey ? 'walk' : 'bicycle'" :size="16" />
        <span>{{ activeVehicleKey ? '下车' : '上车' }}</span>
      </button>
    </div>

    <!-- 移动端摇杆右侧：E 互动按钮 -->
    <div v-if="!activeModal" class="town-mobile-right">
      <button
        type="button"
        class="town-mobile-btn primary"
        :class="{ pulse: Boolean(nearbyTarget) }"
        :disabled="!nearbyTarget"
        @pointerdown.stop
        @click.stop="nearbyTarget && triggerInteractive(nearbyTarget)"
      >
        <span class="town-mobile-btn-key">E</span>
        <span class="town-mobile-btn-label">
          {{
            nearbyTarget
              ? nearbyTarget.type === 'billboard'
                ? '广告牌'
                : nearbyTarget.spot.label.slice(0, 4)
              : '互动'
          }}
        </span>
      </button>
    </div>

    <!-- 底部气泡聊天与快捷表情栏（桌面常驻底部居中；手机端默认收起为左侧聊天气泡，展开后位于摇杆上方） -->
    <div
      class="town-bottom-bar"
      :class="{ 'mobile-open': mobileChatOpen }"
      @pointerdown.stop
    >
      <form class="town-chat-form" @submit.prevent="submitChat">
        <input
          ref="chatInputRef"
          v-model="chatInput"
          class="town-chat-input"
          maxlength="60"
          :placeholder="isLoggedActive ? '发条气泡消息（回车发送）' : '登录后即可发气泡消息'"
        />
        <button type="submit" class="btn btn-sm btn-primary town-btn-icon">
          <TownIcon name="send" :size="13" />
          <span>发送</span>
        </button>
        <button
          type="button"
          class="town-mobile-chat-close"
          aria-label="收起聊天栏"
          @click="closeMobileChat"
        >
          <TownIcon name="close" :size="14" />
        </button>
      </form>
      <div class="town-emote-row">
        <button
          v-for="em in quickEmotes"
          :key="em.key"
          type="button"
          class="town-emote-btn"
          :title="em.title"
          :aria-label="em.title"
          @click="sendQuickEmote(em.key)"
        >
          <TownIcon :name="em.icon" :size="16" :filled="Boolean(em.filled)" />
        </button>
      </div>
    </div>

    <!-- ===================== 弹窗 1：广告牌详情 ===================== -->
    <div v-if="activeModal === 'billboard' && selectedSlot" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal">
        <div class="town-modal-head">
          <div>
            <h2>{{ selectedSlot.name }}</h2>
            <p class="town-modal-sub">
              {{ ZONE_LABELS[selectedSlot.zone] ?? selectedSlot.zone }} ·
              {{ TIER_LABELS[selectedSlot.tier] ?? selectedSlot.tier }} ·
              认领价 {{ selectedSlot.price_coins }} 币 / {{ selectedSlot.duration_days }} 天
            </p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <template v-if="selectedSlot.order">
          <div
            class="town-bb-preview"
            :style="{ background: selectedSlot.order.bg_color }"
          >
            <img
              v-if="selectedSlot.order.image_url"
              :src="selectedSlot.order.image_url"
              :alt="selectedSlot.order.title"
            />
            <div class="town-bb-preview-overlay">
              <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px">
                <span
                  v-if="selectedSlot.order.badge"
                  style="padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; color: #0b0a0d"
                  :style="{ background: selectedSlot.order.accent_color }"
                >{{ selectedSlot.order.badge }}</span>
                <strong style="font-size: 16px">{{ selectedSlot.order.title }}</strong>
              </div>
              <p v-if="selectedSlot.order.subtitle" style="font-size: 13px; opacity: 0.88">
                {{ selectedSlot.order.subtitle }}
              </p>
            </div>
          </div>

          <div class="town-row" style="justify-content: space-between; margin-bottom: 14px; font-size: 12.5px; color: var(--muted)">
            <span>投放方：{{ selectedSlot.order.source === 'admin_direct' ? '官方/合作投放' : (selectedSlot.order.owner_nickname || '街区居民') }}</span>
            <span>曝光 {{ selectedSlot.order.impressions }} · 点击 {{ selectedSlot.order.clicks }} · 截止 {{ formatDate(selectedSlot.order.ends_at) }}</span>
          </div>

          <div class="town-row">
            <button
              v-if="selectedSlot.order.link_url"
              class="btn btn-primary town-btn-icon"
              @click="handleBillboardLinkClick(selectedSlot, selectedSlot.order)"
            >
              <span>{{ selectedSlot.order.link_url.startsWith('/') ? '前往站内页面' : '访问广告链接' }}</span>
              <TownIcon v-if="!selectedSlot.order.link_url.startsWith('/')" name="arrow-up-right" :size="14" />
            </button>
            <button class="btn" @click="openApplyForSlot(selectedSlot)">排队认领此广告位</button>
          </div>
        </template>

        <template v-else>
          <div class="town-card" style="text-align: center; padding: 26px; margin-bottom: 14px">
            <p style="font-size: 15px; font-weight: 700; margin-bottom: 6px">该黄金点位当前虚位以待</p>
            <p style="font-size: 13px; color: var(--muted)">
              支持展示你的已发布站内画作，或上传自定义图文海报与链接。审核通过即全街区实时展示！
            </p>
          </div>
          <button class="btn btn-primary" @click="openApplyForSlot(selectedSlot)">
            认领此广告位（{{ selectedSlot.price_coins }} 币）
          </button>
        </template>
      </div>
    </div>

    <!-- ===================== 弹窗 2：认领申请表单 ===================== -->
    <div v-if="activeModal === 'apply' && selectedSlot" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal">
        <div class="town-modal-head">
          <div>
            <h2>认领广告位：{{ selectedSlot.name }}</h2>
            <p class="town-modal-sub">
              费用 {{ selectedSlot.price_coins }} 币（投放 {{ selectedSlot.duration_days }} 天）·
              当前余额 {{ me?.wallet.coins ?? 0 }} 币 · 驳回自动全额退币
            </p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <div class="town-tabs">
          <button
            class="town-tab"
            :class="{ active: applyForm.content_type === 'custom' }"
            @click="applyForm.content_type = 'custom'"
          >自定义图文/外链</button>
          <button
            class="town-tab"
            :class="{ active: applyForm.content_type === 'artwork' }"
            @click="applyForm.content_type = 'artwork'"
          >绑定我的已发布作品</button>
        </div>

        <form @submit.prevent="submitBillboardApply">
          <div v-if="applyForm.content_type === 'artwork'" class="town-field">
            <label>选择已发布作品</label>
            <select v-model.number="applyForm.artwork_id" class="town-select">
              <option :value="0" disabled>请选择作品</option>
              <option
                v-for="art in me?.myPublishedArtworks ?? []"
                :key="art.id"
                :value="art.id"
              >#{{ art.id }} {{ art.title }}</option>
            </select>
          </div>

          <div v-else class="town-field">
            <label>广告图片（可选，PNG/JPG/WebP，自动压缩至 800px）</label>
            <input type="file" accept="image/png,image/jpeg,image/webp" class="town-input" @change="handleApplyImageFile" />
            <img
              v-if="applyForm.image_base64"
              :src="applyForm.image_base64"
              alt="preview"
              style="max-height: 120px; border-radius: 8px; object-fit: cover; margin-top: 6px"
            />
          </div>

          <div class="town-field">
            <label>标题（必填，最多 36 字）</label>
            <input v-model="applyForm.title" class="town-input" maxlength="36" required placeholder="例如：欢迎来我的个人画展！" />
          </div>

          <div class="town-grid-2">
            <div class="town-field">
              <label>副标题（可选，最多 64 字）</label>
              <input v-model="applyForm.subtitle" class="town-input" maxlength="64" placeholder="补充一句简介或口号" />
            </div>
            <div class="town-field">
              <label>角标徽章（可选，最多 12 字）</label>
              <input v-model="applyForm.badge" class="town-input" maxlength="12" placeholder="例如：新品 / 画展" />
            </div>
          </div>

          <div class="town-field">
            <label>跳转链接（可选，仅支持 https://、http:// 或站内 / 路径）</label>
            <input v-model="applyForm.link_url" class="town-input" maxlength="300" placeholder="例如：/hall 或 https://example.com" />
          </div>

          <div class="town-grid-2">
            <div class="town-field">
              <label>背景色</label>
              <input v-model="applyForm.bg_color" type="color" class="town-input" style="height: 38px; padding: 4px" />
            </div>
            <div class="town-field">
              <label>霓虹边框/徽章色</label>
              <input v-model="applyForm.accent_color" type="color" class="town-input" style="height: 38px; padding: 4px" />
            </div>
          </div>

          <div class="town-row" style="justify-content: flex-end; margin-top: 12px">
            <button type="button" class="btn" @click="closeModal">取消</button>
            <button type="submit" class="btn btn-primary" :disabled="applyBusy">
              {{ applyBusy ? '提交中…' : `扣除 ${selectedSlot.price_coins} 币并提交审核` }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- ===================== 弹窗 3：18 块广告位总览与我的订单 ===================== -->
    <div v-if="activeModal === 'directory'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal wide">
        <div class="town-modal-head">
          <div>
            <h2>街区广告牌矩阵（18 块）</h2>
            <p class="town-modal-sub">涵盖中心广场巨屏、商业大道灯箱、美术馆展板、游戏霓虹牌与公园海报</p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <div class="town-tabs">
          <button class="town-tab" :class="{ active: dirTab === 'slots' }" @click="dirTab = 'slots'">全部点位</button>
          <button v-if="isLoggedActive" class="town-tab" :class="{ active: dirTab === 'mine' }" @click="dirTab = 'mine'">
            我的认领记录 ({{ me?.myOrders.length ?? 0 }})
          </button>
        </div>

        <template v-if="dirTab === 'slots'">
          <div class="town-tabs">
            <button class="town-tab" :class="{ active: dirZone === 'all' }" @click="dirZone = 'all'">全部</button>
            <button
              v-for="(label, key) in ZONE_LABELS"
              :key="key"
              class="town-tab"
              :class="{ active: dirZone === key }"
              @click="dirZone = key"
            >{{ label }}</button>
          </div>

          <div class="town-grid-2">
            <div v-for="slot in filteredSlots" :key="slot.id" class="town-card">
              <div class="town-row" style="justify-content: space-between; margin-bottom: 6px">
                <strong style="font-size: 13.5px">{{ slot.name }}</strong>
                <span style="font-size: 11.5px; color: var(--gold-hi)">{{ slot.price_coins }} 币/{{ slot.duration_days }}天</span>
              </div>
              <p style="font-size: 12px; color: var(--muted); margin-bottom: 8px">
                {{ slot.order ? `在投：${slot.order.title}（曝光 ${slot.order.impressions} / 点击 ${slot.order.clicks}）` : '空置招租中' }}
              </p>
              <div class="town-row">
                <button
                  class="btn btn-sm"
                  @click="() => { const front = getBillboardFrontSpot(slot); teleportTo(front.x, front.y, slot.name); closeModal(); }"
                >前往查看</button>
                <button
                  class="btn btn-sm btn-primary"
                  @click="() => { selectedSlotId = slot.id; activeModal = 'billboard'; }"
                >{{ slot.order ? '详情' : '立即认领' }}</button>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <div v-if="!me?.myOrders.length" class="town-card" style="text-align: center; color: var(--muted)">
            暂无广告认领记录，去选一块心仪的路边广告牌吧！
          </div>
          <div v-else style="display: flex; flex-direction: column; gap: 8px">
            <div v-for="ord in me.myOrders" :key="ord.id" class="town-card">
              <div class="town-row" style="justify-content: space-between">
                <strong>{{ ord.title }}</strong>
                <span style="font-size: 12px; color: var(--accent)">{{ ORDER_STATUS_LABEL[ord.status] ?? ord.status }}</span>
              </div>
              <p style="font-size: 12px; color: var(--muted); margin-top: 4px">
                点位：{{ ord.slot_name || ord.slot_id }} · 花费 {{ ord.cost_coins }} 币 · 曝光 {{ ord.impressions }} / 点击 {{ ord.clicks }}
              </p>
              <p v-if="ord.review_note" style="font-size: 12px; color: var(--warn-fg); margin-top: 4px">
                审核备注：{{ ord.review_note }}
              </p>
            </div>
          </div>
        </template>
      </div>
    </div>

    <!-- ===================== 弹窗 4：街区打工赚币 ===================== -->
    <div v-if="activeModal === 'work'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal">
        <div class="town-modal-head">
          <div>
            <h2>街区打工站</h2>
            <p class="town-modal-sub">
              今日剩余打工次数：{{ me ? `${me.workRemaining} / ${me.dailyWorkLimit}` : '登录后解锁（每日 12 次）' }}
            </p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <div class="town-grid-2" style="margin-bottom: 14px">
          <div
            v-for="job in jobs"
            :key="job.key"
            class="town-card"
            :class="{ highlight: selectedJobKey === job.key }"
            style="cursor: pointer"
            @click="selectedJobKey = job.key"
          >
            <div class="town-row" style="justify-content: space-between">
              <strong>{{ job.name }}</strong>
              <span style="color: var(--ok-fg); font-weight: 700">+{{ job.rewardCoins }} 币</span>
            </div>
            <p style="font-size: 12px; color: var(--muted); margin-top: 4px">{{ job.description }}</p>
            <p style="font-size: 11.5px; color: var(--warn-fg); margin-top: 6px">
              {{ (liveCooldowns[job.key] ?? 0) > 0 ? `冷却剩余 ${liveCooldowns[job.key]} 秒` : `冷却 ${job.cooldownSec} 秒 · 可开工` }}
            </p>
          </div>
        </div>

        <div v-for="job in jobs.filter((j) => j.key === selectedJobKey)" :key="job.key" class="town-card">
          <div class="town-row" style="justify-content: space-between">
            <strong>当前岗位：{{ job.name }}</strong>
            <span style="font-size: 12.5px; color: var(--gold-hi)">奖励 +{{ job.rewardCoins }} 币</span>
          </div>
          <div class="town-work-progress">
            <div class="town-work-fill" :style="{ width: `${workProgress}%` }"></div>
          </div>
          <div class="town-row" style="justify-content: space-between">
            <span style="font-size: 12px; color: var(--muted)">
              {{ workActive ? '正在开工！连续点击加速完成' : '点击开始 3 秒轻量打工任务' }}
            </span>
            <button
              v-if="!workActive"
              class="btn btn-primary"
              :disabled="workBusy || (liveCooldowns[job.key] ?? 0) > 0"
              @click="startWorkShift"
            >
              {{ (liveCooldowns[job.key] ?? 0) > 0 ? `冷却中 (${liveCooldowns[job.key]}s)` : `开始${job.actionLabel}` }}
            </button>
            <button v-else class="btn btn-primary town-btn-icon" @click="boostWorkShift">
              <TownIcon name="zap" :size="14" />
              <span>点击加速 ({{ workProgress }}%)</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ===================== 弹窗 5：像素潮品装扮商店 ===================== -->
    <div v-if="activeModal === 'shop'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal wide">
        <div class="town-modal-head">
          <div>
            <h2>像素潮品店 & 换装间</h2>
            <p class="town-modal-sub">
              余额：{{ me ? `${me.wallet.coins} 币` : '游客可自由试穿预览，登录后购买穿戴实时同步全街区' }}
            </p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <div class="town-shop-layout">
          <div class="town-avatar-stage">
            <canvas ref="previewCanvasRef" width="160" height="160" />
            <button type="button" class="btn btn-sm town-btn-icon" @click="cyclePreviewDir">
              <TownIcon name="rotate-cw" :size="13" />
              <span>旋转预览（{{ previewDir === 'down' ? '正面' : previewDir === 'right' ? '右侧' : previewDir === 'up' ? '背面' : '左侧' }}）</span>
            </button>
            <div v-if="titleTextOf(tryOn.title)" style="font-size: 11.5px; color: var(--gold-hi); font-weight: 700">
              「{{ titleTextOf(tryOn.title) }}」
            </div>
            <div style="font-size: 11.5px; color: var(--muted)">角色基础配色</div>
            <div class="town-swatch-row">
              <button
                v-for="color in avatarColors"
                :key="color"
                class="town-swatch"
                :class="{ active: tryOn.avatarColor === color }"
                :style="{ background: color }"
                @click="selectAvatarColor(color)"
              />
            </div>
          </div>

          <div>
            <div class="town-tabs">
              <button class="town-tab" :class="{ active: shopCategory === 'hat' }" @click="shopCategory = 'hat'">帽子</button>
              <button class="town-tab" :class="{ active: shopCategory === 'title' }" @click="shopCategory = 'title'">头顶称号</button>
              <button class="town-tab" :class="{ active: shopCategory === 'aura' }" @click="shopCategory = 'aura'">脚下光环</button>
              <button class="town-tab" :class="{ active: shopCategory === 'outfit' }" @click="shopCategory = 'outfit'">像素服饰</button>
              <button
                class="town-tab"
                :class="{ active: shopCategory === 'vehicle' }"
                @click="() => { shopCategory = 'vehicle'; previewDir = 'right'; renderAvatarPreview(); }"
              >
                <TownIcon name="bicycle" :size="14" />
                <span>载具</span>
              </button>
            </div>

            <div class="town-grid-2">
              <div v-for="item in filteredCosmetics" :key="item.key" class="town-card">
                <div class="town-row" style="justify-content: space-between; margin-bottom: 4px">
                  <div class="town-row" style="gap: 6px">
                    <span
                      style="width: 10px; height: 10px; border-radius: 50%; display: inline-block"
                      :style="{ background: item.previewColor }"
                    ></span>
                    <strong style="font-size: 13.5px">{{ item.name }}</strong>
                  </div>
                  <span style="font-size: 12px; color: var(--gold-hi); font-weight: 700">{{ item.price }} 币</span>
                </div>
                <div v-if="item.category === 'vehicle'" class="town-row" style="gap: 6px; margin-bottom: 6px">
                  <span class="town-vehicle-badge">
                    <TownIcon name="zap" :size="11" />
                    <span>{{ item.speedMultiplier ?? 1 }}× 移速</span>
                  </span>
                  <span v-if="item.hasHeadlight" class="town-vehicle-badge light">
                    <TownIcon name="flashlight" :size="11" />
                    <span>夜间车灯</span>
                  </span>
                  <span v-if="item.trailKind === 'sparkle'" class="town-vehicle-badge magic">
                    <TownIcon name="sparkle" :size="11" />
                    <span>星尘尾迹</span>
                  </span>
                </div>
                <p style="font-size: 12px; color: var(--muted); margin-bottom: 10px">{{ item.description }}</p>
                <div class="town-row">
                  <button class="btn btn-sm" @click="previewItem(item)">
                    {{ item.category === 'vehicle' ? '试骑' : '试穿' }}
                  </button>
                  <template v-if="ownedSet.has(item.key)">
                    <button
                      v-if="
                        me?.wallet.equipped_hat === item.key ||
                        me?.wallet.equipped_title === item.key ||
                        me?.wallet.equipped_aura === item.key ||
                        me?.wallet.equipped_outfit === item.key ||
                        (item.category === 'vehicle' && me?.wallet.equipped_vehicle === item.key && me?.wallet.riding_vehicle)
                      "
                      class="btn btn-sm"
                      :disabled="shopBusyKey !== null"
                      @click="item.category === 'vehicle' ? setVehicleRiding(false) : equipItem(item.category, null)"
                    >{{ item.category === 'vehicle' ? '下车' : '卸下' }}</button>
                    <button
                      v-else
                      class="btn btn-sm btn-primary"
                      :disabled="shopBusyKey !== null"
                      @click="equipItem(item.category, item.key)"
                    >{{ item.category === 'vehicle' ? '骑乘' : '穿戴' }}</button>
                  </template>
                  <button
                    v-else
                    class="btn btn-sm btn-primary"
                    :disabled="shopBusyKey !== null"
                    @click="buyItem(item)"
                  >购买</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ===================== 弹窗 6：每日打卡亭 ===================== -->
    <div v-if="activeModal === 'checkin'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal">
        <div class="town-modal-head">
          <div>
            <h2>每日打卡亭</h2>
            <p class="town-modal-sub">每日按北京时间连签领虚拟币：50 币 + 连续天数 × 10（单日封顶 120 币）</p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <div class="town-streak-grid">
          <div
            v-for="day in 7"
            :key="day"
            class="town-streak-day"
            :class="{
              done: (me?.wallet.checkin_streak ?? 0) >= day,
              next: !me?.checkedInToday && ((me?.wallet.checkin_streak ?? 0) + 1 === day || (day === 7 && (me?.wallet.checkin_streak ?? 0) >= 7)),
            }"
          >
            <div style="color: var(--muted)">第 {{ day }} 天</div>
            <div style="font-weight: 800; color: var(--gold-hi); margin-top: 3px">+{{ Math.min(120, 50 + day * 10) }}</div>
          </div>
        </div>

        <div class="town-row" style="justify-content: space-between; margin-top: 12px">
          <span style="font-size: 13px; color: var(--muted)">
            {{
              me
                ? `当前余额 ${me.wallet.coins} 币 · 已连签 ${me.wallet.checkin_streak} 天`
                : '登录后立刻领取新居民 100 初始币 + 今日打卡奖励'
            }}
          </span>
          <button
            class="btn btn-primary town-btn-icon"
            :disabled="checkinBusy || Boolean(me?.checkedInToday)"
            @click="handleCheckin"
          >
            <TownIcon v-if="me?.checkedInToday" name="check" :size="14" />
            <span>{{ me?.checkedInToday ? '今日已打卡' : `立即打卡（+${me?.nextCheckinReward ?? 60} 币）` }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- ===================== 弹窗 7：街角音乐点歌台 ===================== -->
    <div v-if="activeModal === 'jukebox'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal">
        <div class="town-modal-head">
          <div>
            <h2>街角合成器点歌台</h2>
            <p class="town-modal-sub">内置纯 WebAudio 氛围曲库，花 20 币点歌即刻全街区播报弹幕</p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <div class="town-card" style="margin-bottom: 12px">
          <div class="town-row" style="justify-content: space-between">
            <div>
              <div style="font-size: 12px; color: var(--muted)">当前播放</div>
              <strong style="font-size: 15px">{{ currentTrack ? currentTrack.track_title : '日落 Lo-Fi（默认待机）' }}</strong>
              <p v-if="currentTrack?.message" style="font-size: 12.5px; color: var(--accent); margin-top: 2px">
                {{ currentTrack.nickname }} 留言：「{{ currentTrack.message }}」
              </p>
            </div>
            <button class="btn btn-sm town-btn-icon" @click="toggleMusic">
              <TownIcon :name="musicOn ? 'volume-on' : 'volume-off'" :size="14" />
              <span>{{ musicOn ? '静音' : '开启声音' }}</span>
            </button>
          </div>
        </div>

        <div class="town-field">
          <label>点歌寄语（可选，最多 30 字，将全街区广播）</label>
          <input v-model="jukeboxMessage" class="town-input" maxlength="30" placeholder="送给此刻逛街的每一位朋友～" />
        </div>

        <div class="town-grid-2">
          <div v-for="tr in tracks" :key="tr.id" class="town-card">
            <div class="town-row" style="justify-content: space-between">
              <strong>{{ tr.title }}</strong>
              <span style="font-size: 11.5px; color: var(--muted)">{{ tr.mood }} · {{ tr.bpm }} BPM</span>
            </div>
            <div class="town-row" style="justify-content: space-between; margin-top: 10px">
              <button class="btn btn-sm" @click="() => { audio.setTrack(tr.id); if (!musicOn) void toggleMusic(); }">试听</button>
              <button class="btn btn-sm btn-primary" :disabled="jukeboxBusy" @click="handleRequestTrack(tr)">
                点播 ({{ tr.costCoins }} 币)
              </button>
            </div>
          </div>
        </div>

        <div v-if="trackQueue.length" style="margin-top: 12px; font-size: 12px; color: var(--muted)">
          待播队列：{{ trackQueue.map((q) => `《${q.track_title}》(${q.nickname})`).join(' → ') }}
        </div>
      </div>
    </div>

    <!-- ===================== 弹窗 8：涂鸦公告板 ===================== -->
    <div v-if="activeModal === 'notices'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal wide">
        <div class="town-modal-head">
          <div>
            <h2>社区涂鸦公告板</h2>
            <p class="town-modal-sub">贴一张彩色便利贴，和逛街的创作者打个招呼</p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>

        <form class="town-card" @submit.prevent="handleAddNotice">
          <div class="town-field">
            <textarea
              v-model="noticeContent"
              class="town-textarea"
              rows="2"
              maxlength="100"
              placeholder="写下你的近况、作品安利或街区留言（最多 100 字）…"
            />
          </div>
          <div class="town-row" style="justify-content: space-between">
            <div class="town-row" style="gap: 6px">
              <button
                v-for="c in noticeColors"
                :key="c"
                type="button"
                class="town-swatch"
                :class="{ active: noticeColor === c }"
                :style="{ background: c }"
                @click="noticeColor = c"
              />
            </div>
            <button type="submit" class="btn btn-sm btn-primary" :disabled="noticeBusy">
              {{ noticeBusy ? '张贴中…' : '贴上便利贴' }}
            </button>
          </div>
        </form>

        <div class="town-notes-grid">
          <div
            v-for="n in notices"
            :key="n.id"
            class="town-sticky"
            :style="{ background: n.color }"
          >
            <div class="town-sticky-body">{{ n.content }}</div>
            <div class="town-sticky-meta">
              <span>{{ n.nickname }}</span>
              <span>{{ formatDate(n.created_at) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ===================== 弹窗 9：湖畔池塘钓鱼小游戏 ===================== -->
    <TownFishingModal
      v-if="activeModal === 'fishing'"
      :weather="currentWeather"
      :period="currentPeriod"
      :fishing-remaining="fishingRemaining"
      :daily-limit="fishingDailyLimit"
      :unlocked-count="fishingUnlockedCount"
      :total-count="fishingTotalCount"
      :cooldown-sec="fishingCooldownSec"
      :equipped-fishing-apparel="me?.wallet.equipped_fishing_apparel ?? null"
      @close="closeModal"
      @phase-change="(p) => { fishingPhase = p; }"
      @caught="handleFishingCaught"
      @recycled="handleFishingRecycled"
      @apparel-equipped="handleFishingApparelEquipped"
      @open-list-item="(item) => openInventoryModal(item)"
      @open-inventory="openInventoryModal()"
    />

    <!-- ===================== 弹窗 10：街区背包与图鉴 ===================== -->
    <TownInventoryModal
      v-if="activeModal === 'inventory'"
      :initial-list-item="pendingListItem"
      :equipped-fishing-apparel="me?.wallet.equipped_fishing_apparel ?? null"
      @close="closeModal"
      @coins-updated="handleModalCoinsUpdated"
      @inventory-synced="applyInventoryMeta"
      @apparel-equipped="handleFishingApparelEquipped"
      @open-market="openMarketModal"
      @go-fishing="goFishingFromModal"
    />

    <!-- ===================== 弹窗 11：玩家跳蚤集市 ===================== -->
    <TownMarketModal
      v-if="activeModal === 'market'"
      :current-user-id="authState.user?.id ?? null"
      :is-logged-active="isLoggedActive"
      :refresh-tick="marketRefreshTick"
      @close="closeModal"
      @require-login="(hint) => requireLoginForAction(hint)"
      @coins-updated="handleModalCoinsUpdated"
      @open-inventory="openInventoryModal()"
    />

    <!-- ===================== 弹窗 12：全站鱼王排行榜（游客免登录可看） ===================== -->
    <div v-if="activeModal === 'leaderboard'" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal wide">
        <div class="town-modal-head">
          <div>
            <h2 class="town-title-with-icon">
              <TownIcon name="trophy" :size="19" />
              <span>全站鱼王排行榜</span>
            </h2>
            <p class="town-modal-sub">
              单尾巨鱼王 Top 15 · 12 种鱼类全站纪录 · 图鉴收集达人榜（游客免登录可查看）
            </p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>
        <TownFishLeaderboardPanel />
      </div>
    </div>

    <!-- ===================== 弹窗 13：街区居民名片 ===================== -->
    <div v-if="activeModal === 'player' && selectedPlayer" class="town-modal-mask" @click.self="closeModal">
      <div class="town-modal" style="max-width: 400px">
        <div class="town-modal-head">
          <div>
            <h2>{{ selectedPlayer.nickname }}</h2>
            <p class="town-modal-sub">
              {{ titleTextOf(selectedPlayer.title) ? `称号：${titleTextOf(selectedPlayer.title)}` : 'AND888 街区居民' }}
              <template v-if="getVehicleMeta(selectedPlayer.vehicle)">
                · 正在骑乘 {{ getVehicleMeta(selectedPlayer.vehicle)?.name }}
              </template>
            </p>
          </div>
          <button class="town-close-btn" aria-label="关闭" @click="closeModal">
            <TownIcon name="close" :size="16" />
          </button>
        </div>
        <div class="town-row" style="justify-content: flex-end; gap: 8px">
          <button class="btn town-btn-icon" @click="visitSelectedPlayerProfile">
            <TownIcon name="user" :size="14" />
            <span>访问主页</span>
          </button>
          <button class="btn btn-primary town-btn-icon" @click="visitSelectedPlayerHall">
            <TownIcon name="landmark" :size="14" />
            <span>进入私人 3D 展厅</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
