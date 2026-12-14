<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import {
  api,
  HttpError,
  type AdminTownLedgerItem,
  type AdminTownOverviewResponse,
  type AdminTownWalletItem,
  type TownBillboardOrder,
  type TownBillboardSlot,
  type TownWeatherKind,
} from '@/api/client';
import TownIcon from '@/components/town/TownIcon.vue';
import { getWeatherIcon } from '@/town/townEnvironment';
import { toast } from '@/ui/toast';

const data = ref<AdminTownOverviewResponse | null>(null);
const loading = ref(false);
const error = ref('');
const activeTab = ref<'pending' | 'slots' | 'notices' | 'wallets'>('pending');
const busyKey = ref<string | null>(null);

// 钱包管理状态
const wallets = ref<AdminTownWalletItem[]>([]);
const walletsTotal = ref(0);
const walletsPage = ref(1);
const walletsSize = 20;
const walletsKeyword = ref('');
const walletsLoading = ref(false);
const walletsLoaded = ref(false);
const walletsError = ref('');

// 加/扣币调账弹窗
const QUICK_AMOUNTS = [100, 500, 1000, 5000, -100, -500] as const;
const adjustingWallet = ref<AdminTownWalletItem | null>(null);
const adjustDeltaInput = ref('');
const adjustNote = ref('');
const adjustBusy = ref(false);

// 流水弹窗
const ledgerWallet = ref<AdminTownWalletItem | null>(null);
const ledgerItems = ref<AdminTownLedgerItem[]>([]);
const ledgerLoading = ref(false);
const ledgerError = ref('');

// 全街区天气手动控制
const weatherKindInput = ref<TownWeatherKind>('rain');
const weatherDurationInput = ref(10);
const weatherBusy = ref(false);

// 驳回申请弹窗
const rejectingOrder = ref<TownBillboardOrder | null>(null);
const rejectNote = ref('');

// 直投商业/官方广告弹窗
const directSlot = ref<TownBillboardSlot | null>(null);
const directBusy = ref(false);
const directForm = reactive({
  content_type: 'custom' as 'custom' | 'artwork',
  artwork_id: '',
  title: '',
  subtitle: '',
  badge: '官方推荐',
  bg_color: '#1a1b2e',
  accent_color: '#e8734a',
  link_url: '',
  duration_days: 7,
  image_base64: '',
});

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

const USER_STATUS_LABELS: Record<string, string> = {
  active: '正常',
  pending: '待审核',
  rejected: '已拒绝',
  banned: '已封禁',
};

const LEDGER_REASON_LABELS: Record<string, string> = {
  welcome_bonus: '新居民欢迎礼',
  checkin: '每日打卡',
  'work:gallery_guide': '打工 · 画廊导览',
  'work:flyer_runner': '打工 · 派发传单',
  'work:neon_fixer': '打工 · 霓虹检修',
  'work:pixel_barista': '打工 · 像素咖啡',
  shop_buy: '装扮商店购买',
  billboard_apply: '认领广告位',
  billboard_refund: '广告驳回退币',
  jukebox: '点歌台点播',
  recycle_item: '背包物品回收',
  market_buy: '跳蚤集市购买',
  market_sell: '跳蚤集市售出',
  admin_adjust: '管理员调账',
};

const adjustValidation = computed(() => {
  const target = adjustingWallet.value;
  if (!target) {
    return {
      valid: false,
      delta: null as number | null,
      nextCoins: null as number | null,
      error: '',
    };
  }
  const raw = adjustDeltaInput.value.trim();
  if (!raw) {
    return { valid: false, delta: null, nextCoins: null, error: '' };
  }
  if (!/^[+-]?\d+$/.test(raw)) {
    return { valid: false, delta: null, nextCoins: null, error: '请输入非零整数（支持正负号）' };
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num === 0) {
    return { valid: false, delta: null, nextCoins: null, error: '变动金额不能为 0' };
  }
  if (num < -1_000_000 || num > 1_000_000) {
    return {
      valid: false,
      delta: num,
      nextCoins: target.coins + num,
      error: '单次调账范围需在 -1,000,000 至 +1,000,000 之间',
    };
  }
  const nextCoins = target.coins + num;
  if (nextCoins < 0) {
    return {
      valid: false,
      delta: num,
      nextCoins,
      error: `调整后余额不能低于 0（当前最多可扣 -${target.coins} 币）`,
    };
  }
  return { valid: true, delta: num, nextCoins, error: '' };
});

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.admin.town.overview();
    if (data.value?.weather) {
      weatherKindInput.value = data.value.weather.kind;
    }
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载街区管理数据失败';
  } finally {
    loading.value = false;
  }
}

async function loadWallets(): Promise<void> {
  walletsLoading.value = true;
  walletsError.value = '';
  try {
    const res = await api.admin.town.wallets({
      q: walletsKeyword.value.trim() || undefined,
      page: walletsPage.value,
      size: walletsSize,
    });
    wallets.value = res.items;
    walletsTotal.value = res.total;
    walletsLoaded.value = true;
  } catch (err) {
    walletsError.value = err instanceof HttpError ? err.message : '加载钱包列表失败';
  } finally {
    walletsLoading.value = false;
  }
}

async function refreshCurrent(): Promise<void> {
  if (activeTab.value === 'wallets') {
    await Promise.all([load(), loadWallets()]);
  } else {
    await load();
  }
}

function selectTab(tab: 'pending' | 'slots' | 'notices' | 'wallets'): void {
  activeTab.value = tab;
  if (tab === 'wallets' && !walletsLoaded.value) {
    void loadWallets();
  }
}

function searchWallets(): void {
  walletsPage.value = 1;
  void loadWallets();
}

function clearWalletSearch(): void {
  walletsKeyword.value = '';
  walletsPage.value = 1;
  void loadWallets();
}

function prevWalletsPage(): void {
  if (walletsPage.value > 1) {
    walletsPage.value -= 1;
    void loadWallets();
  }
}

function nextWalletsPage(): void {
  if (walletsPage.value * walletsSize < walletsTotal.value) {
    walletsPage.value += 1;
    void loadWallets();
  }
}

function openAdjust(wallet: AdminTownWalletItem): void {
  adjustingWallet.value = wallet;
  adjustDeltaInput.value = '';
  adjustNote.value = '';
}

function pickQuickAmount(amount: number): void {
  adjustDeltaInput.value = amount > 0 ? `+${amount}` : String(amount);
}

async function submitAdjust(): Promise<void> {
  const target = adjustingWallet.value;
  if (!target || adjustBusy.value) return;
  const check = adjustValidation.value;
  if (!check.valid || check.delta === null) {
    if (check.error) toast(check.error);
    return;
  }

  adjustBusy.value = true;
  try {
    const res = await api.admin.town.adjustWallet(target.user_id, {
      delta: check.delta,
      note: adjustNote.value.trim() || undefined,
    });
    const actionText =
      res.delta > 0 ? `发放 +${res.delta}` : `扣除 ${Math.abs(res.delta)}`;
    toast(`已为「${target.nickname}」${actionText} 街区币，当前余额 ${res.coins} 币`);
    adjustingWallet.value = null;
    await loadWallets();
    if (ledgerWallet.value?.user_id === target.user_id) {
      await loadLedger(target.user_id);
    }
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '调账失败');
  } finally {
    adjustBusy.value = false;
  }
}

async function loadLedger(userId: number): Promise<void> {
  ledgerLoading.value = true;
  ledgerError.value = '';
  try {
    const res = await api.admin.town.walletLedger(userId, 50);
    ledgerWallet.value = res.wallet;
    ledgerItems.value = res.items;
  } catch (err) {
    ledgerError.value = err instanceof HttpError ? err.message : '加载收支流水失败';
  } finally {
    ledgerLoading.value = false;
  }
}

function openLedger(wallet: AdminTownWalletItem): void {
  ledgerWallet.value = wallet;
  ledgerItems.value = [];
  void loadLedger(wallet.user_id);
}

function closeLedger(): void {
  ledgerWallet.value = null;
  ledgerItems.value = [];
  ledgerError.value = '';
}

function formatLedgerReason(reason: string): string {
  return LEDGER_REASON_LABELS[reason] ?? reason;
}

function formatLedgerRef(item: AdminTownLedgerItem): string {
  if (!item.ref_id) return '';
  if (item.reason === 'admin_adjust' && item.ref_id.startsWith('admin:')) {
    const rest = item.ref_id.slice('admin:'.length);
    const sep = rest.indexOf(' | ');
    if (sep >= 0) {
      const adminId = rest.slice(0, sep);
      const note = rest.slice(sep + 3);
      return `管理员 #${adminId} · ${note}`;
    }
    return `管理员 #${rest}`;
  }
  return item.ref_id;
}

async function approveOrder(order: TownBillboardOrder): Promise<void> {
  busyKey.value = `approve-${order.id}`;
  try {
    await api.admin.town.approveOrder(order.id);
    toast(`已审核通过「${order.title}」，广告已实时上架`);
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyKey.value = null;
  }
}

function openReject(order: TownBillboardOrder): void {
  rejectingOrder.value = order;
  rejectNote.value = '';
}

async function submitReject(): Promise<void> {
  if (!rejectingOrder.value) return;
  busyKey.value = `reject-${rejectingOrder.value.id}`;
  try {
    const res = await api.admin.town.rejectOrder(
      rejectingOrder.value.id,
      rejectNote.value.trim() || undefined,
    );
    toast(`已驳回申请，自动退回 ${res.refunded} 币`);
    rejectingOrder.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '驳回失败');
  } finally {
    busyKey.value = null;
  }
}

function openDirect(slot: TownBillboardSlot): void {
  directSlot.value = slot;
  directForm.content_type = 'custom';
  directForm.artwork_id = '';
  directForm.title = slot.order?.title ?? '';
  directForm.subtitle = slot.order?.subtitle ?? '';
  directForm.badge = slot.order?.badge || '官方推荐';
  directForm.bg_color = slot.order?.bg_color || '#1a1b2e';
  directForm.accent_color = slot.order?.accent_color || '#e8734a';
  directForm.link_url = slot.order?.link_url ?? '';
  directForm.duration_days = slot.duration_days;
  directForm.image_base64 = '';
}

function handleDirectFile(event: Event): void {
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
      directForm.image_base64 = reader.result;
    }
  };
  reader.readAsDataURL(file);
}

async function submitDirect(): Promise<void> {
  if (!directSlot.value) return;
  if (!directForm.title.trim()) {
    toast('请填写广告标题');
    return;
  }
  directBusy.value = true;
  try {
    await api.admin.town.directBillboard(directSlot.value.id, {
      content_type: directForm.content_type,
      artwork_id:
        directForm.content_type === 'artwork'
          ? Number.parseInt(directForm.artwork_id, 10)
          : undefined,
      title: directForm.title.trim(),
      subtitle: directForm.subtitle.trim(),
      badge: directForm.badge.trim(),
      bg_color: directForm.bg_color,
      accent_color: directForm.accent_color,
      link_url: directForm.link_url.trim() || undefined,
      duration_days: directForm.duration_days,
      image_base64:
        directForm.content_type === 'custom' ? directForm.image_base64 || undefined : undefined,
    });
    toast(`已向「${directSlot.value.name}」直投广告并广播全街区`);
    directSlot.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '投放失败');
  } finally {
    directBusy.value = false;
  }
}

async function clearSlot(slot: TownBillboardSlot): Promise<void> {
  busyKey.value = `clear-${slot.id}`;
  try {
    await api.admin.town.clearBillboard(slot.id);
    toast(`已下架「${slot.name}」当前投放`);
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '下架失败');
  } finally {
    busyKey.value = null;
  }
}

async function deleteNotice(id: number): Promise<void> {
  busyKey.value = `notice-${id}`;
  try {
    await api.admin.town.deleteNotice(id);
    toast('已删除该便利贴');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '删除失败');
  } finally {
    busyKey.value = null;
  }
}

async function applyTownWeather(): Promise<void> {
  if (weatherBusy.value) return;
  const mins = Math.min(60, Math.max(1, Math.round(Number(weatherDurationInput.value) || 10)));
  weatherDurationInput.value = mins;
  weatherBusy.value = true;
  try {
    const res = await api.admin.town.setWeather({
      kind: weatherKindInput.value,
      duration_minutes: mins,
    });
    if (data.value) {
      data.value.weather = res.weather;
    }
    toast(`已切换全街区天气为「${res.weather.label}」（持续 ${mins} 分钟）并实时广播`);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '切换街区天气失败');
  } finally {
    weatherBusy.value = false;
  }
}

function formatWeatherRemain(endsAt: number): string {
  const sec = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m} 分 ${s} 秒`;
}

function fmt(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

onMounted(load);
</script>

<template>
  <div>
    <header class="page-head admin-head">
      <div>
        <span class="eyebrow">管理后台</span>
        <h1>2D 像素街区管理</h1>
        <p class="sub">审核用户认领广告、管理员直投商业/官方广告牌、管理街区钱包与社区公告便签</p>
      </div>
      <div class="side">
        <RouterLink to="/town" class="btn btn-sm town-admin-link-btn">
          <span>前往街区</span>
          <TownIcon name="arrow-up-right" :size="13" />
        </RouterLink>
        <button class="btn btn-sm" :disabled="loading || walletsLoading" @click="refreshCurrent">刷新</button>
      </div>
    </header>

    <div v-if="error" class="alert error">{{ error }}</div>

    <div v-if="data" class="stat-grid town-kpi-grid">
      <div class="stat">
        <div class="label">总广告位</div>
        <div class="value">{{ data.stats.totalSlots }}</div>
      </div>
      <div class="stat">
        <div class="label">当前在投</div>
        <div class="value">{{ data.stats.activeSlots }}</div>
      </div>
      <div class="stat">
        <div class="label">待审认领</div>
        <div class="value" :style="data.stats.pendingOrders > 0 ? 'color: var(--accent)' : ''">
          {{ data.stats.pendingOrders }}
        </div>
      </div>
      <div class="stat">
        <div class="label">累计曝光</div>
        <div class="value">{{ data.stats.totalImpressions }}</div>
      </div>
      <div class="stat">
        <div class="label">累计点击</div>
        <div class="value">{{ data.stats.totalClicks }}</div>
      </div>
      <div class="stat">
        <div class="label">平均点击率 CTR</div>
        <div class="value">{{ data.stats.ctr }}%</div>
      </div>
    </div>

    <div v-if="data?.weather" class="town-weather-admin-bar">
      <div class="town-weather-admin-now">
        <span class="town-weather-admin-badge">
          <TownIcon :name="getWeatherIcon(data.weather.kind)" :size="15" />
          <span>当前街区天气：<strong>{{ data.weather.label }}</strong></span>
        </span>
        <span class="muted-line">
          剩余 {{ formatWeatherRemain(data.weather.endsAt) }} · {{ data.weather.fishingBonusText }}
        </span>
      </div>
      <form class="town-weather-admin-form" @submit.prevent="applyTownWeather">
        <select v-model="weatherKindInput" class="admin-input town-weather-select">
          <option
            v-for="w in data.weatherCatalog"
            :key="w.kind"
            :value="w.kind"
          >
            {{ w.label }}
          </option>
        </select>
        <input
          v-model.number="weatherDurationInput"
          type="number"
          min="1"
          max="60"
          class="admin-input town-weather-min"
          title="持续分钟数（1–60）"
        />
        <span class="muted-line" style="white-space: nowrap">分钟</span>
        <button type="submit" class="btn btn-sm btn-primary" :disabled="weatherBusy">
          {{ weatherBusy ? '切换中…' : '切换街区天气' }}
        </button>
      </form>
    </div>

    <div class="toolbar">
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'pending' }"
        @click="selectTab('pending')"
      >
        待审核认领 ({{ data?.pendingOrders.length ?? 0 }})
      </button>
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'slots' }"
        @click="selectTab('slots')"
      >
        广告位管理 ({{ data?.slots.length ?? 18 }})
      </button>
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'notices' }"
        @click="selectTab('notices')"
      >
        公告板管理 ({{ data?.notices.length ?? 0 }})
      </button>
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'wallets' }"
        @click="selectTab('wallets')"
      >
        钱包管理{{ walletsLoaded ? ` (${walletsTotal})` : '' }}
      </button>
    </div>

    <!-- Tab 1: 待审核认领 -->
    <template v-if="activeTab === 'pending' && data">
      <div v-if="data.pendingOrders.length === 0" class="alert success">
        当前没有待审核的广告位认领申请。
      </div>
      <div v-else class="pending-list">
        <article v-for="ord in data.pendingOrders" :key="ord.id" class="pending-card">
          <div class="pending-thumb" :style="{ background: ord.bg_color }">
            <img v-if="ord.image_url" :src="ord.image_url" :alt="ord.title" />
            <span v-else class="pending-thumb-text">{{ ord.title }}</span>
          </div>
          <div class="pending-body">
            <div class="pending-top">
              <strong>{{ ord.title }}</strong>
              <code>{{ ord.slot_name || ord.slot_id }}</code>
              <span class="pill pending">{{ ord.cost_coins }} 币</span>
            </div>
            <p v-if="ord.subtitle" class="muted-line">{{ ord.subtitle }}</p>
            <p class="muted-line">
              申请人：{{ ord.owner_nickname || `#${ord.user_id}` }} ·
              类型：{{ ord.content_type === 'artwork' ? `绑定作品 #${ord.artwork_id}` : '自定义图文' }} ·
              提交于 {{ fmt(ord.created_at) }}
            </p>
            <p v-if="ord.link_url" class="muted-line">
              外链/跳转：<code>{{ ord.link_url }}</code>
            </p>
            <div class="pending-actions">
              <button
                class="btn btn-sm btn-primary"
                :disabled="busyKey !== null"
                @click="approveOrder(ord)"
              >审核通过并上架</button>
              <button
                class="btn btn-sm btn-danger"
                :disabled="busyKey !== null"
                @click="openReject(ord)"
              >驳回并退币</button>
            </div>
          </div>
        </article>
      </div>
    </template>

    <!-- Tab 2: 18 块广告位管理 -->
    <template v-if="activeTab === 'slots' && data">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>点位名称</th>
              <th>区域 / 规格</th>
              <th>当前状态</th>
              <th>曝光 / 点击</th>
              <th>截止时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="slot in data.slots" :key="slot.id">
              <td>
                <strong>{{ slot.name }}</strong>
                <div class="sub-code"><code>{{ slot.id }}</code> · {{ slot.price_coins }}币/{{ slot.duration_days }}天</div>
              </td>
              <td>{{ ZONE_LABELS[slot.zone] ?? slot.zone }} · {{ TIER_LABELS[slot.tier] ?? slot.tier }}</td>
              <td>
                <template v-if="slot.order">
                  <span class="pill active">在投</span>
                  <div class="sub-code">{{ slot.order.title }} ({{ slot.order.source === 'admin_direct' ? '官方直投' : slot.order.owner_nickname || '用户' }})</div>
                </template>
                <span v-else class="pill">空置</span>
              </td>
              <td>
                {{ slot.order ? `${slot.order.impressions} / ${slot.order.clicks}` : '—' }}
              </td>
              <td>{{ slot.order ? fmt(slot.order.ends_at) : '—' }}</td>
              <td>
                <div class="row-actions">
                  <button class="btn btn-sm btn-primary" @click="openDirect(slot)">直接投放</button>
                  <button
                    v-if="slot.order"
                    class="btn btn-sm btn-danger"
                    :disabled="busyKey !== null"
                    @click="clearSlot(slot)"
                  >下架</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- Tab 3: 公告板管理 -->
    <template v-if="activeTab === 'notices' && data">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>作者</th>
              <th>便利贴内容</th>
              <th>发布时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="data.notices.length === 0">
              <td colspan="5" class="empty">暂无社区便利贴</td>
            </tr>
            <tr v-for="n in data.notices" :key="n.id">
              <td>#{{ n.id }}</td>
              <td>{{ n.nickname }}</td>
              <td style="white-space: normal; max-width: 380px">{{ n.content }}</td>
              <td>{{ fmt(n.created_at) }}</td>
              <td>
                <button
                  class="btn btn-sm btn-danger"
                  :disabled="busyKey !== null"
                  @click="deleteNotice(n.id)"
                >删除</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- Tab 4: 钱包管理 -->
    <template v-if="activeTab === 'wallets'">
      <div v-if="data?.weather" class="town-weather-admin-bar">
      <div class="town-weather-admin-now">
        <span class="town-weather-admin-badge">
          <TownIcon :name="getWeatherIcon(data.weather.kind)" :size="15" />
          <span>当前街区天气：<strong>{{ data.weather.label }}</strong></span>
        </span>
        <span class="muted-line">
          剩余 {{ formatWeatherRemain(data.weather.endsAt) }} · {{ data.weather.fishingBonusText }}
        </span>
      </div>
      <form class="town-weather-admin-form" @submit.prevent="applyTownWeather">
        <select v-model="weatherKindInput" class="admin-input town-weather-select">
          <option
            v-for="w in data.weatherCatalog"
            :key="w.kind"
            :value="w.kind"
          >
            {{ w.label }}
          </option>
        </select>
        <input
          v-model.number="weatherDurationInput"
          type="number"
          min="1"
          max="60"
          class="admin-input town-weather-min"
          title="持续分钟数（1–60）"
        />
        <span class="muted-line" style="white-space: nowrap">分钟</span>
        <button type="submit" class="btn btn-sm btn-primary" :disabled="weatherBusy">
          {{ weatherBusy ? '切换中…' : '切换街区天气' }}
        </button>
      </form>
    </div>

    <div class="toolbar">
        <input
          v-model="walletsKeyword"
          type="search"
          class="wallet-search-input"
          placeholder="搜索昵称、邮箱或用户 ID"
          @keyup.enter="searchWallets"
        />
        <button class="btn btn-sm btn-primary" :disabled="walletsLoading" @click="searchWallets">
          搜索
        </button>
        <button
          v-if="walletsKeyword"
          class="btn btn-sm"
          :disabled="walletsLoading"
          @click="clearWalletSearch"
        >
          清空
        </button>
        <button class="btn btn-sm" :disabled="walletsLoading" @click="loadWallets">刷新</button>
      </div>

      <div v-if="walletsError" class="alert error">{{ walletsError }}</div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>昵称</th>
              <th>邮箱</th>
              <th>账号状态</th>
              <th>当前街区币</th>
              <th>累计获得</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="walletsLoading && wallets.length === 0">
              <td colspan="6" class="empty">加载钱包列表中…</td>
            </tr>
            <tr v-else-if="wallets.length === 0">
              <td colspan="6" class="empty">没有匹配的用户钱包</td>
            </tr>
            <tr v-for="w in wallets" :key="w.user_id">
              <td>
                <div class="wallet-user-cell">
                  <strong>{{ w.nickname }}</strong>
                  <span v-if="w.role === 'admin'" class="wallet-badge-role">管理员</span>
                </div>
                <div class="sub-code">#{{ w.user_id }}</div>
              </td>
              <td>{{ w.email }}</td>
              <td>
                <span class="pill" :class="w.status">
                  {{ USER_STATUS_LABELS[w.status] ?? w.status }}
                </span>
              </td>
              <td>
                <div class="wallet-coins-cell">
                  <strong v-if="w.wallet_initialized" class="wallet-coins-num">{{ w.coins }} 币</strong>
                  <span v-else class="wallet-default-badge">
                    {{ w.coins }}（默认）
                  </span>
                </div>
              </td>
              <td class="wallet-num">{{ w.total_earned }} 币</td>
              <td>
                <div class="row-actions">
                  <button class="btn btn-sm btn-primary" @click="openAdjust(w)">加/扣币</button>
                  <button class="btn btn-sm" @click="openLedger(w)">流水</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="pager">
        <button
          class="btn btn-sm"
          :disabled="walletsPage <= 1 || walletsLoading"
          @click="prevWalletsPage"
        >
          上一页
        </button>
        <span>
          第 {{ walletsPage }} 页 / 共 {{ Math.max(1, Math.ceil(walletsTotal / walletsSize)) }} 页（{{ walletsTotal }} 人）
        </span>
        <button
          class="btn btn-sm"
          :disabled="walletsPage * walletsSize >= walletsTotal || walletsLoading"
          @click="nextWalletsPage"
        >
          下一页
        </button>
      </div>
    </template>

    <!-- 流水弹窗 -->
    <div v-if="ledgerWallet" class="modal-mask" @click.self="closeLedger">
      <div class="modal-box ledger-modal">
        <div class="modal-head-row">
          <div>
            <h3>钱包收支流水：{{ ledgerWallet.nickname }}</h3>
            <p class="muted-line">
              #{{ ledgerWallet.user_id }} · {{ ledgerWallet.email }} · 当前余额
              <strong>{{ ledgerWallet.coins }} 币</strong>
              <span v-if="!ledgerWallet.wallet_initialized">（默认初始）</span>
              · 累计获得 {{ ledgerWallet.total_earned }} 币
            </p>
          </div>
          <div class="row-actions">
            <button class="btn btn-sm btn-primary" @click="openAdjust(ledgerWallet)">加/扣币</button>
            <button class="btn btn-sm" @click="closeLedger">关闭</button>
          </div>
        </div>

        <div v-if="ledgerError" class="alert error" style="margin-top: 10px">{{ ledgerError }}</div>
        <div v-else-if="ledgerLoading" class="empty">加载流水中…</div>
        <div v-else class="table-wrap ledger-table-wrap">
          <table class="ledger-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>变动额</th>
                <th>变动后余额</th>
                <th>原因与备注</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="ledgerItems.length === 0">
                <td colspan="4" class="empty">暂无收支记录（该用户尚未进入过街区或未发生交易）</td>
              </tr>
              <tr v-for="item in ledgerItems" :key="item.id">
                <td>{{ fmt(item.created_at) }}</td>
                <td>
                  <span
                    class="ledger-delta"
                    :class="item.delta >= 0 ? 'pos' : 'neg'"
                  >
                    {{ item.delta > 0 ? `+${item.delta}` : item.delta }}
                  </span>
                </td>
                <td class="wallet-num">{{ item.balance_after }} 币</td>
                <td class="ledger-reason-cell">
                  <span class="ledger-reason-tag">{{ formatLedgerReason(item.reason) }}</span>
                  <span v-if="formatLedgerRef(item)" class="ledger-ref-text">
                    {{ formatLedgerRef(item) }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- 加/扣币调账弹窗 -->
    <div v-if="adjustingWallet" class="modal-mask modal-top" @click.self="adjustingWallet = null">
      <div class="modal-box">
        <h3>街区币调账：{{ adjustingWallet.nickname }}</h3>
        <div class="adjust-user-summary">
          <div>
            <div class="adjust-user-name">
              {{ adjustingWallet.nickname }}
              <span class="sub-code">#{{ adjustingWallet.user_id }}</span>
            </div>
            <div class="muted-line">{{ adjustingWallet.email }}</div>
          </div>
          <div class="adjust-balance-box">
            <span class="muted-line">当前余额</span>
            <strong class="wallet-coins-num">{{ adjustingWallet.coins }} 币</strong>
            <span v-if="!adjustingWallet.wallet_initialized" class="wallet-default-badge">
              默认初始
            </span>
          </div>
        </div>

        <form class="form-grid" @submit.prevent="submitAdjust">
          <div class="field-row">
            <label>快捷金额</label>
            <div class="quick-amount-grid">
              <button
                v-for="amt in QUICK_AMOUNTS"
                :key="amt"
                type="button"
                class="btn btn-sm quick-amt-btn"
                :class="{
                  'btn-primary': adjustValidation.delta === amt,
                  'quick-neg': amt < 0 && adjustValidation.delta !== amt,
                }"
                @click="pickQuickAmount(amt)"
              >
                {{ amt > 0 ? `+${amt}` : amt }}
              </button>
            </div>
          </div>

          <div class="field-row">
            <label>自定义变动金额（正数加币，负数扣币）</label>
            <input
              v-model="adjustDeltaInput"
              type="text"
              inputmode="numeric"
              class="admin-input"
              placeholder="例如：+500 或 -100"
              autocomplete="off"
            />
          </div>

          <div class="field-row">
            <label>原因备注（可选，最多 120 字，写入流水与审计日志）</label>
            <input
              v-model="adjustNote"
              type="text"
              class="admin-input"
              maxlength="120"
              placeholder="活动奖励 / 商业赞助 / 客服补发"
            />
          </div>

          <div
            class="adjust-preview"
            :class="{
              invalid: adjustValidation.nextCoins !== null && adjustValidation.nextCoins < 0,
              positive: adjustValidation.valid && (adjustValidation.delta ?? 0) > 0,
              negative: adjustValidation.valid && (adjustValidation.delta ?? 0) < 0,
            }"
          >
            <div class="adjust-preview-row">
              <span>调整后余额预览</span>
              <strong v-if="adjustValidation.nextCoins !== null" class="wallet-num">
                {{ adjustingWallet.coins }}
                {{ (adjustValidation.delta ?? 0) >= 0 ? '+' : '' }}{{ adjustValidation.delta }}
                → {{ adjustValidation.nextCoins }} 币
              </strong>
              <span v-else class="muted-line">请输入或选择调账金额</span>
            </div>
            <p v-if="adjustValidation.error" class="adjust-preview-error">
              {{ adjustValidation.error }}
            </p>
          </div>

          <div class="modal-foot">
            <button type="button" class="btn btn-sm" @click="adjustingWallet = null">取消</button>
            <button
              type="submit"
              class="btn btn-sm"
              :class="(adjustValidation.delta ?? 0) < 0 ? 'btn-danger' : 'btn-primary'"
              :disabled="!adjustValidation.valid || adjustBusy"
            >
              {{ adjustBusy ? '提交中…' : '确认调账' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- 驳回弹窗 -->
    <div v-if="rejectingOrder" class="modal-mask" @click.self="rejectingOrder = null">
      <div class="modal-box">
        <h3>驳回广告申请：{{ rejectingOrder.title }}</h3>
        <p class="muted-line" style="margin: 6px 0 12px">
          驳回后将自动向申请人钱包全额退回 {{ rejectingOrder.cost_coins }} 虚拟币。
        </p>
        <textarea
          v-model="rejectNote"
          class="admin-textarea"
          rows="3"
          maxlength="200"
          placeholder="可选填写驳回理由（将展示给申请人）"
        />
        <div class="modal-foot">
          <button class="btn btn-sm" @click="rejectingOrder = null">取消</button>
          <button class="btn btn-sm btn-danger" :disabled="busyKey !== null" @click="submitReject">
            确认驳回并退币
          </button>
        </div>
      </div>
    </div>

    <!-- 管理员直投弹窗 -->
    <div v-if="directSlot" class="modal-mask" @click.self="directSlot = null">
      <div class="modal-box wide">
        <h3>直投广告：{{ directSlot.name }}</h3>
        <p class="muted-line" style="margin: 4px 0 12px">
          直投将立即替换该点位现有在投内容，并实时广播至 2D 街区所有在线访客。
        </p>

        <div class="toolbar" style="margin-bottom: 12px">
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': directForm.content_type === 'custom' }"
            @click="directForm.content_type = 'custom'"
          >自定义图文/外链</button>
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': directForm.content_type === 'artwork' }"
            @click="directForm.content_type = 'artwork'"
          >绑定已发布作品 ID</button>
        </div>

        <form class="form-grid" @submit.prevent="submitDirect">
          <div v-if="directForm.content_type === 'artwork'" class="field-row">
            <label>已发布作品 ID</label>
            <input v-model="directForm.artwork_id" class="admin-input" type="number" min="1" required />
          </div>
          <div v-else class="field-row">
            <label>上传图片（可选，自动转为 WebP ≤ 800px）</label>
            <input type="file" accept="image/png,image/jpeg,image/webp" class="admin-input" @change="handleDirectFile" />
          </div>

          <div class="field-row">
            <label>主标题（必填）</label>
            <input v-model="directForm.title" class="admin-input" maxlength="36" required />
          </div>

          <div class="field-row">
            <label>副标题</label>
            <input v-model="directForm.subtitle" class="admin-input" maxlength="64" />
          </div>

          <div class="field-two">
            <div class="field-row">
              <label>角标徽章</label>
              <input v-model="directForm.badge" class="admin-input" maxlength="12" />
            </div>
            <div class="field-row">
              <label>投放天数（1-365）</label>
              <input v-model.number="directForm.duration_days" class="admin-input" type="number" min="1" max="365" />
            </div>
          </div>

          <div class="field-row">
            <label>点击跳转链接（可选，https:// / http:// / 站内 / 路径）</label>
            <input v-model="directForm.link_url" class="admin-input" maxlength="300" placeholder="例如：/hall 或 https://example.com" />
          </div>

          <div class="field-two">
            <div class="field-row">
              <label>背景色</label>
              <input v-model="directForm.bg_color" type="color" class="admin-input color-in" />
            </div>
            <div class="field-row">
              <label>强调色</label>
              <input v-model="directForm.accent_color" type="color" class="admin-input color-in" />
            </div>
          </div>

          <div class="modal-foot">
            <button type="button" class="btn btn-sm" @click="directSlot = null">取消</button>
            <button type="submit" class="btn btn-sm btn-primary" :disabled="directBusy">
              {{ directBusy ? '投放中…' : '立即上架投放' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.town-kpi-grid {
  grid-template-columns: repeat(3, 1fr);
}

.pending-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pending-card {
  display: grid;
  grid-template-columns: 180px 1fr;
  gap: 16px;
  padding: 14px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--panel-soft);
}

.pending-thumb {
  height: 112px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
}

.pending-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pending-thumb-text {
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
}

.pending-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}

.muted-line {
  font-size: 12.5px;
  color: var(--muted);
  margin-bottom: 4px;
}

.pending-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.sub-code {
  font-size: 11.5px;
  color: var(--muted);
  margin-top: 3px;
}

.row-actions {
  display: flex;
  gap: 6px;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: var(--mask);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.modal-mask.modal-top {
  z-index: 100;
}

.modal-box {
  width: 100%;
  max-width: 460px;
  max-height: 88vh;
  overflow-y: auto;
  padding: 20px;
  border-radius: 14px;
  background: var(--panel-solid);
  border: 1px solid var(--line-strong);
}

.modal-box.wide {
  max-width: 560px;
}

.modal-box.ledger-modal {
  max-width: 720px;
}

.modal-head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.wallet-search-input {
  min-width: 240px;
  flex: 1;
  max-width: 340px;
}

.wallet-user-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}

.wallet-badge-role {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--accent-soft);
  color: var(--accent);
}

.wallet-coins-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.wallet-coins-num,
.wallet-num {
  font-variant-numeric: tabular-nums;
}

.wallet-coins-num {
  color: var(--gold-hi);
}

.wallet-default-badge {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--chip-bg);
  color: var(--muted);
  border: 1px solid var(--line);
}

.adjust-user-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 12px 0 14px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--panel-soft);
}

.adjust-user-name {
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
}

.adjust-balance-box {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.quick-amount-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.quick-amt-btn {
  width: 100%;
  font-variant-numeric: tabular-nums;
}

.quick-amt-btn.quick-neg {
  color: var(--danger-fg);
  border-color: rgba(222, 107, 90, 0.35);
}

.adjust-preview {
  margin-top: 4px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--panel-soft);
  font-size: 13px;
}

.adjust-preview.positive {
  border-color: rgba(87, 192, 139, 0.4);
}

.adjust-preview.negative {
  border-color: rgba(217, 164, 79, 0.45);
}

.adjust-preview.invalid {
  border-color: rgba(222, 107, 90, 0.55);
  background: rgba(222, 107, 90, 0.1);
}

.adjust-preview-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.adjust-preview.invalid .adjust-preview-row strong {
  color: var(--danger-fg);
}

.adjust-preview-error {
  margin-top: 6px;
  font-size: 12px;
  color: var(--danger-fg);
}

.ledger-table-wrap {
  margin-top: 12px;
}

.ledger-table {
  min-width: 520px;
}

.ledger-delta {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.ledger-delta.pos {
  color: var(--ok-fg);
}

.ledger-delta.neg {
  color: var(--danger-fg);
}

.ledger-reason-cell {
  white-space: normal;
  min-width: 180px;
}

.ledger-reason-tag {
  display: inline-block;
  margin-right: 6px;
  font-weight: 500;
}

.ledger-ref-text {
  font-size: 12px;
  color: var(--muted);
}

.field-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}

.field-row label {
  font-size: 12px;
  color: var(--ink-2);
}

.field-two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.admin-input,
.admin-textarea {
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
}

.color-in {
  height: 36px;
  padding: 3px;
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

.town-weather-admin-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--panel);
}

.town-weather-admin-now {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.town-weather-admin-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
}

.town-admin-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.town-weather-admin-form {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.town-weather-select {
  width: auto;
  min-width: 138px;
  padding: 6px 10px;
}

.town-weather-min {
  width: 72px;
  padding: 6px 8px;
}

@media (max-width: 760px) {
  .town-kpi-grid {
    grid-template-columns: 1fr 1fr;
  }
  .pending-card {
    grid-template-columns: 1fr;
  }
}
</style>
