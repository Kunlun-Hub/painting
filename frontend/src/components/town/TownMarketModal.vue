<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import {
  api,
  HttpError,
  type TownFishingCategory,
  type TownFishingRarity,
  type TownMarketListing,
} from '@/api/client';
import {
  FISHING_CATEGORY_LABELS,
  FISHING_CATEGORY_OPTIONS,
  FISHING_RARITY_META,
  formatRelativeTime,
  getCaughtContextParts,
  getFishingItemIcon,
} from '@/town/townFishingMeta';
import TownIcon from './TownIcon.vue';
import { toast } from '@/ui/toast';

const props = defineProps<{
  currentUserId: number | null;
  isLoggedActive: boolean;
  refreshTick: number;
}>();

const emit = defineEmits<{
  close: [];
  requireLogin: [hint: string];
  coinsUpdated: [payload: { coins: number; delta: number; label: string }];
  openInventory: [];
}>();

const activeTab = ref<'browse' | 'mine'>('browse');
const category = ref<'all' | TownFishingCategory>('all');
const rarity = ref<'all' | TownFishingRarity>('all');
const sort = ref<'newest' | 'price_asc' | 'price_desc' | 'rarity'>('newest');
const keyword = ref('');

const loading = ref(false);
const listings = ref<TownMarketListing[]>([]);
const recentSold = ref<TownMarketListing[]>([]);
const total = ref(0);
const busyKey = ref<string | null>(null);

async function loadMarket(): Promise<void> {
  loading.value = true;
  try {
    const isMine = activeTab.value === 'mine';
    const res = await api.town.market({
      category: !isMine && category.value !== 'all' ? category.value : undefined,
      rarity: !isMine && rarity.value !== 'all' ? rarity.value : undefined,
      sort: !isMine ? sort.value : 'newest',
      q: !isMine && keyword.value.trim() ? keyword.value.trim() : undefined,
      mine: isMine,
      size: 36,
    });
    listings.value = res.items;
    recentSold.value = res.recentSold ?? [];
    total.value = res.total;
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '加载跳蚤集市失败');
  } finally {
    loading.value = false;
  }
}

async function buyListing(listing: TownMarketListing): Promise<void> {
  if (!props.isLoggedActive) {
    emit('requireLogin', '登录后即可在跳蚤集市购买物品');
    return;
  }
  busyKey.value = `buy-${listing.id}`;
  try {
    const res = await api.town.buyMarketListing(listing.id);
    emit('coinsUpdated', {
      coins: res.coins,
      delta: -res.priceCoins,
      label: `-${res.priceCoins} 币`,
    });
    const wearHint = listing.item.category === 'apparel' ? '，快去背包点击「穿戴上身」吧！' : '，物品已收入背包';
    toast(`成交！已花 ${res.priceCoins} 币购入「${res.itemName}」${wearHint}`);
    await loadMarket();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '购买失败');
    await loadMarket();
  } finally {
    busyKey.value = null;
  }
}

async function cancelListing(listing: TownMarketListing): Promise<void> {
  busyKey.value = `cancel-${listing.id}`;
  try {
    await api.town.cancelMarketListing(listing.id);
    toast(`已下架「${listing.item.name}」，物品已退回背包`);
    await loadMarket();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '下架失败');
  } finally {
    busyKey.value = null;
  }
}

function selectTab(tab: 'browse' | 'mine'): void {
  if (tab === 'mine' && !props.isLoggedActive) {
    emit('requireLogin', '登录后即可管理自己的集市摊位');
    return;
  }
  activeTab.value = tab;
  void loadMarket();
}

watch([category, rarity, sort], () => {
  if (activeTab.value === 'browse') void loadMarket();
});

watch(
  () => props.refreshTick,
  () => {
    void loadMarket();
  },
);

onMounted(() => {
  void loadMarket();
});
</script>

<template>
  <div class="town-modal-mask" @click.self="emit('close')">
    <div class="town-modal wide">
      <div class="town-modal-head">
        <div>
          <h2 class="town-title-with-icon">
            <TownIcon name="store" :size="19" />
            <span>街区跳蚤集市</span>
          </h2>
          <p class="town-modal-sub">
            玩家自由寄售钓鱼战利品 · 游客免登录可逛，原子交易即时到账
          </p>
        </div>
        <button class="town-close-btn" aria-label="关闭" @click="emit('close')">
          <TownIcon name="close" :size="16" />
        </button>
      </div>

      <div class="town-row" style="justify-content: space-between; margin-bottom: 12px">
        <div class="town-tabs" style="margin-bottom: 0">
          <button
            class="town-tab"
            :class="{ active: activeTab === 'browse' }"
            @click="selectTab('browse')"
          >
            逛跳蚤集市 ({{ activeTab === 'browse' ? total : '全部' }})
          </button>
          <button
            class="town-tab"
            :class="{ active: activeTab === 'mine' }"
            @click="selectTab('mine')"
          >
            我的摊位
          </button>
        </div>

        <div class="town-row" style="gap: 8px">
          <button class="btn btn-sm" @click="loadMarket">刷新</button>
          <button class="btn btn-sm btn-primary" @click="emit('openInventory')">
            + 去背包上架物品
          </button>
        </div>
      </div>

      <!-- 筛选与搜索栏（逛集市 Tab） -->
      <template v-if="activeTab === 'browse'">
        <div class="town-tabs">
          <button
            v-for="cat in FISHING_CATEGORY_OPTIONS"
            :key="cat.key"
            class="town-tab"
            :class="{ active: category === cat.key }"
            @click="category = cat.key"
          >
            <TownIcon :name="cat.icon" :size="13" />
            <span>{{ cat.label }}</span>
          </button>
        </div>

        <form class="town-market-filter-row" @submit.prevent="loadMarket">
          <select v-model="rarity" class="town-select" style="width: auto; min-width: 112px">
            <option value="all">全部稀有度</option>
            <option value="common">普通</option>
            <option value="uncommon">精良</option>
            <option value="rare">稀有</option>
            <option value="epic">史诗</option>
            <option value="legendary">传说</option>
          </select>
          <select v-model="sort" class="town-select" style="width: auto; min-width: 124px">
            <option value="newest">最新上架</option>
            <option value="price_asc">价格从低到高</option>
            <option value="price_desc">价格从高到低</option>
            <option value="rarity">按稀有度优先</option>
          </select>
          <input
            v-model="keyword"
            class="town-input"
            style="flex: 1; min-width: 150px"
            maxlength="40"
            placeholder="搜物品名、卖家昵称或吆喝语…"
          />
          <button type="submit" class="btn btn-sm">搜索</button>
        </form>
      </template>

      <!-- 在售挂单卡片网格 -->
      <div v-if="loading && listings.length === 0" class="town-card" style="text-align: center; padding: 28px; color: var(--muted)">
        正在逛集市…
      </div>
      <div v-else-if="listings.length === 0" class="town-card" style="text-align: center; padding: 28px">
        <p style="font-size: 14px; font-weight: 700; margin-bottom: 6px">
          {{ activeTab === 'mine' ? '你的摊位目前空空如也' : '集市暂时没有符合条件的在售物品' }}
        </p>
        <p style="font-size: 12.5px; color: var(--muted)">
          {{ activeTab === 'mine' ? '从背包挑几件稀有鱼获或古董上架吆喝吧（最多同时上架 12 件）！' : '换个筛选条件，或者成为第一个摆摊的街区摊主！' }}
        </p>
      </div>
      <div v-else class="town-grid-2">
        <div
          v-for="l in listings"
          :key="l.id"
          class="town-card town-market-card"
          :style="{ borderColor: FISHING_RARITY_META[l.item.rarity].border }"
        >
          <div class="town-bag-top">
            <div
              class="town-bag-icon"
              :style="{
                color: FISHING_RARITY_META[l.item.rarity].color,
                background: FISHING_RARITY_META[l.item.rarity].bg,
                borderColor: FISHING_RARITY_META[l.item.rarity].border,
              }"
            >
              <TownIcon
                :name="getFishingItemIcon(l.item.item_key, l.item.category)"
                :size="24"
                :stroke-width="1.75"
              />
            </div>
            <div class="town-bag-info">
              <div class="town-row" style="gap: 6px">
                <strong>{{ l.item.name }}</strong>
                <span
                  class="town-rarity-tag"
                  :style="{
                    color: FISHING_RARITY_META[l.item.rarity].color,
                    background: FISHING_RARITY_META[l.item.rarity].bg,
                    borderColor: FISHING_RARITY_META[l.item.rarity].border,
                  }"
                >
                  <TownIcon :name="FISHING_RARITY_META[l.item.rarity].icon" :size="11" />
                  <span>{{ FISHING_RARITY_META[l.item.rarity].label }}</span>
                </span>
                <span
                  v-if="l.item.category === 'apparel'"
                  class="town-cat-tag"
                  style="color: #38bdf8; border-color: rgba(56, 189, 248, 0.45)"
                >
                  可穿戴
                </span>
              </div>
              <div class="town-bag-meta">
                <span>{{ FISHING_CATEGORY_LABELS[l.item.category] }}</span>
                <span v-if="l.item.size_cm != null">· {{ l.item.size_cm }} cm</span>
                <template
                  v-for="(ctxPart, idx) in getCaughtContextParts(l.item.caught_weather, l.item.caught_period)"
                  :key="idx"
                >
                  <span class="town-ctx-inline">
                    · <TownIcon :name="ctxPart.icon" :size="12" /> {{ ctxPart.label }}
                  </span>
                </template>
              </div>
            </div>
          </div>

          <p v-if="l.note" class="town-market-note">「{{ l.note }}」</p>

          <div class="town-market-seller">
            <span>摊主：<strong>{{ l.seller_nickname }}</strong></span>
            <span>{{ formatRelativeTime(l.created_at) }}</span>
          </div>

          <div class="town-row" style="justify-content: space-between; margin-top: 10px">
            <div>
              <div class="town-market-price town-stat-inline">
                <TownIcon name="coin" :size="14" />
                <span>{{ l.price_coins }} 币</span>
              </div>
              <div class="town-market-ref">系统回收参考价 {{ l.item.recycle_price }} 币</div>
            </div>

            <button
              v-if="currentUserId !== null && l.seller_id === currentUserId"
              class="btn btn-sm"
              :disabled="busyKey !== null"
              @click="cancelListing(l)"
            >
              下架
            </button>
            <button
              v-else
              class="btn btn-sm btn-primary"
              :disabled="busyKey !== null"
              @click="buyListing(l)"
            >
              购买
            </button>
          </div>
        </div>
      </div>

      <!-- 我的摊位：近期售出记录 -->
      <div v-if="activeTab === 'mine' && recentSold.length > 0" style="margin-top: 16px">
        <h3 style="font-size: 13.5px; font-weight: 700; margin-bottom: 8px; color: var(--ink-2)">
          近期售出记录 ({{ recentSold.length }})
        </h3>
        <div class="town-sold-list">
          <div v-for="s in recentSold" :key="s.id" class="town-sold-row">
            <span class="town-stat-inline">
              <TownIcon :name="getFishingItemIcon(s.item.item_key, s.item.category)" :size="16" />
              <strong>{{ s.item.name }}</strong>
            </span>
            <span style="color: var(--muted)">买家：{{ s.buyer_nickname || '街区居民' }}</span>
            <span style="color: var(--ok); font-weight: 700">+{{ s.price_coins }} 币</span>
            <span style="color: var(--muted); font-size: 11.5px">{{ formatRelativeTime(s.sold_at) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
