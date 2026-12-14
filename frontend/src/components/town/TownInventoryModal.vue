<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  api,
  HttpError,
  type TownFishingCategory,
  type TownInventoryItem,
  type TownInventoryResponse,
} from '@/api/client';
import {
  FISHING_APPAREL_META,
  FISHING_CATEGORY_LABELS,
  FISHING_CATEGORY_OPTIONS,
  FISHING_RARITY_META,
  getCaughtContextParts,
  getFishingItemIcon,
} from '@/town/townFishingMeta';
import TownFishLeaderboardPanel from './TownFishLeaderboardPanel.vue';
import TownIcon from './TownIcon.vue';
import { toast } from '@/ui/toast';

const props = defineProps<{
  initialListItem?: TownInventoryItem | null;
  initialTab?: 'bag' | 'catalog' | 'leaderboard';
  equippedFishingApparel: string | null;
}>();

const emit = defineEmits<{
  close: [];
  coinsUpdated: [payload: { coins: number; delta: number; label: string }];
  inventorySynced: [data: TownInventoryResponse];
  apparelEquipped: [itemKey: string | null];
  openMarket: [];
  goFishing: [];
}>();

const loading = ref(false);
const data = ref<TownInventoryResponse | null>(null);
const activeTab = ref<'bag' | 'catalog' | 'leaderboard'>(props.initialTab ?? 'bag');
const categoryFilter = ref<'all' | TownFishingCategory>('all');
const busyKey = ref<string | null>(null);

// 上架集市内联表单
const listingTarget = ref<TownInventoryItem | null>(null);
const listForm = reactive({
  price: 50,
  note: '',
});

const ownedCommonItems = computed(() =>
  (data.value?.items ?? []).filter((it) => it.status === 'owned' && it.rarity === 'common'),
);

const commonRecycleTotal = computed(() =>
  ownedCommonItems.value.reduce((sum, it) => sum + it.recycle_price, 0),
);

const filteredItems = computed(() => {
  const list = data.value?.items ?? [];
  if (categoryFilter.value === 'all') return list;
  return list.filter((it) => it.category === categoryFilter.value);
});

const filteredCatalog = computed(() => {
  const list = data.value?.catalog ?? [];
  if (categoryFilter.value === 'all') return list;
  return list.filter((c) => c.category === categoryFilter.value);
});

async function loadInventory(): Promise<void> {
  loading.value = true;
  try {
    const res = await api.town.inventory();
    data.value = res;
    emit('inventorySynced', res);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '加载背包失败');
  } finally {
    loading.value = false;
  }
}

function openListForm(item: TownInventoryItem): void {
  listingTarget.value = item;
  listForm.price = Math.max(10, Math.round(item.recycle_price * 1.4));
  listForm.note = '';
}

async function toggleEquipApparel(item: TownInventoryItem): Promise<void> {
  if (item.category !== 'apparel' || item.status !== 'owned') return;
  const isWearing = props.equippedFishingApparel === item.item_key;
  busyKey.value = `equip-${item.id}`;
  try {
    const res = await api.town.equipInventoryItem(item.id, !isWearing);
    emit('apparelEquipped', res.equipped.fishingApparel);
    toast(
      !isWearing
        ? `已穿戴限定服饰「${item.name}」并同步全街区！`
        : `已卸下「${item.name}」`,
    );
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '穿戴失败');
  } finally {
    busyKey.value = null;
  }
}

async function recycleOne(item: TownInventoryItem): Promise<void> {
  busyKey.value = `recycle-${item.id}`;
  try {
    const res = await api.town.recycleItem(item.id);
    emit('coinsUpdated', { coins: res.coins, delta: res.earned, label: `+${res.earned} 币` });
    if (res.unequippedFishingApparel) {
      emit('apparelEquipped', null);
      toast(`回收「${item.name}」成功 (+${res.earned} 币)，已自动卸下该服饰`);
    } else {
      toast(`回收「${item.name}」成功，获得 +${res.earned} 街区币`);
    }
    if (listingTarget.value?.id === item.id) listingTarget.value = null;
    await loadInventory();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '回收失败');
  } finally {
    busyKey.value = null;
  }
}

async function recycleAllCommon(): Promise<void> {
  if (ownedCommonItems.value.length === 0) return;
  busyKey.value = 'recycle-common';
  try {
    const res = await api.town.recycleBatch({ rarity: 'common' });
    emit('coinsUpdated', { coins: res.coins, delta: res.earned, label: `+${res.earned} 币` });
    if (res.unequippedFishingApparel) {
      emit('apparelEquipped', null);
    }
    toast(`已一键回收 ${res.recycledCount} 件普通物品，入账 +${res.earned} 街区币`);
    await loadInventory();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '批量回收失败');
  } finally {
    busyKey.value = null;
  }
}

async function submitListing(): Promise<void> {
  const item = listingTarget.value;
  if (!item) return;
  const price = Math.round(Number(listForm.price));
  if (!Number.isSafeInteger(price) || price < 1 || price > 100_000) {
    toast('售价需为 1 至 100,000 之间的整数');
    return;
  }
  busyKey.value = `list-${item.id}`;
  try {
    const res = await api.town.createMarketListing({
      item_id: item.id,
      price_coins: price,
      note: listForm.note.trim(),
    });
    if (res.unequippedFishingApparel) {
      emit('apparelEquipped', null);
      toast(`「${item.name}」已以 ${price} 币上架集市，并自动从身上卸下`);
    } else {
      toast(`「${item.name}」已以 ${price} 币上架跳蚤集市！`);
    }
    listingTarget.value = null;
    await loadInventory();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '上架失败');
  } finally {
    busyKey.value = null;
  }
}

async function cancelListing(item: TownInventoryItem): Promise<void> {
  if (!item.listing_id) return;
  busyKey.value = `cancel-${item.id}`;
  try {
    await api.town.cancelMarketListing(item.listing_id);
    toast(`已下架「${item.name}」，物品已回到背包`);
    await loadInventory();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '下架失败');
  } finally {
    busyKey.value = null;
  }
}

watch(
  () => props.initialListItem,
  (item) => {
    if (item) {
      activeTab.value = 'bag';
      openListForm(item);
    }
  },
  { immediate: true },
);

onMounted(() => {
  void loadInventory();
});
</script>

<template>
  <div class="town-modal-mask" @click.self="emit('close')">
    <div class="town-modal wide">
      <div class="town-modal-head">
        <div>
          <h2 class="town-title-with-icon">
            <TownIcon name="backpack" :size="19" />
            <span>街区背包与鱼获图鉴</span>
          </h2>
          <p class="town-modal-sub">
            图鉴收集进度：<strong>{{ data?.unlockedCount ?? 0 }} / {{ data?.totalCount ?? 28 }}</strong> ·
            背包持有 {{ data?.items.length ?? 0 }} 件 ·
            今日可钓 {{ data?.fishingRemaining ?? 0 }} / {{ data?.dailyLimit ?? 60 }} 竿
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
            :class="{ active: activeTab === 'bag' }"
            @click="activeTab = 'bag'"
          >
            我的背包 ({{ data?.items.length ?? 0 }})
          </button>
          <button
            class="town-tab"
            :class="{ active: activeTab === 'catalog' }"
            @click="activeTab = 'catalog'"
          >
            收集图鉴 ({{ data?.unlockedCount ?? 0 }}/{{ data?.totalCount ?? 28 }})
          </button>
          <button
            class="town-tab"
            :class="{ active: activeTab === 'leaderboard' }"
            @click="activeTab = 'leaderboard'"
          >
            <TownIcon name="trophy" :size="13" />
            <span>鱼王榜</span>
          </button>
        </div>

        <div class="town-row" style="gap: 8px">
          <button
            v-if="activeTab === 'bag' && ownedCommonItems.length > 0"
            class="btn btn-sm town-btn-icon"
            :disabled="busyKey !== null"
            @click="recycleAllCommon"
          >
            <TownIcon name="recycle" :size="13" />
            <span>一键回收全部普通 ({{ ownedCommonItems.length }} 件 · +{{ commonRecycleTotal }} 币)</span>
          </button>
          <button class="btn btn-sm town-btn-icon" @click="emit('openMarket')">
            <TownIcon name="store" :size="13" />
            <span>逛跳蚤集市</span>
          </button>
        </div>
      </div>

      <!-- 分类筛选（背包与图鉴显示） -->
      <div v-if="activeTab !== 'leaderboard'" class="town-tabs">
        <button
          v-for="cat in FISHING_CATEGORY_OPTIONS"
          :key="cat.key"
          class="town-tab"
          :class="{ active: categoryFilter === cat.key }"
          @click="categoryFilter = cat.key"
        >
          <TownIcon :name="cat.icon" :size="13" />
          <span>{{ cat.label }}</span>
        </button>
      </div>

      <!-- 上架集市快速表单 -->
      <form
        v-if="listingTarget && activeTab === 'bag'"
        class="town-card highlight"
        style="margin-bottom: 14px"
        @submit.prevent="submitListing"
      >
        <div class="town-row" style="justify-content: space-between; margin-bottom: 10px">
          <strong class="town-title-with-icon">
            <span>上架集市：</span>
            <TownIcon
              :name="getFishingItemIcon(listingTarget.item_key, listingTarget.category)"
              :size="16"
            />
            <span>{{ listingTarget.name }}</span>
            <span v-if="listingTarget.size_cm != null" style="color: var(--muted); font-weight: 500">
              ({{ listingTarget.size_cm }} cm)
            </span>
          </strong>
          <button type="button" class="btn btn-sm" @click="listingTarget = null">取消</button>
        </div>
        <div class="town-grid-2">
          <div class="town-field" style="margin-bottom: 0">
            <label>售价（街区币 · 系统回收参考价 {{ listingTarget.recycle_price }} 币）</label>
            <input
              v-model.number="listForm.price"
              type="number"
              min="1"
              max="100000"
              class="town-input"
              required
            />
          </div>
          <div class="town-field" style="margin-bottom: 0">
            <label>摊位吆喝语（可选，最多 60 字）</label>
            <input
              v-model="listForm.note"
              class="town-input"
              maxlength="60"
              placeholder="刚从池塘钓上来的极品，欲购从速！"
            />
          </div>
        </div>
        <div class="town-row" style="justify-content: flex-end; margin-top: 10px">
          <button type="submit" class="btn btn-sm btn-primary" :disabled="busyKey !== null">
            确认上架到跳蚤集市
          </button>
        </div>
      </form>

      <!-- Tab 1：背包列表 -->
      <template v-if="activeTab === 'bag'">
        <div v-if="loading && !data" class="town-card" style="text-align: center; padding: 28px; color: var(--muted)">
          正在整理背包…
        </div>
        <div v-else-if="filteredItems.length === 0" class="town-card" style="text-align: center; padding: 28px">
          <p style="font-size: 14px; font-weight: 700; margin-bottom: 6px">背包里还没有这一类战利品</p>
          <p style="font-size: 12.5px; color: var(--muted); margin-bottom: 12px">
            去西南动物园池塘的木质钓台抛两竿试试手气吧！
          </p>
          <button class="btn btn-sm btn-primary town-btn-icon" @click="emit('goFishing')">
            <TownIcon name="fishing" :size="14" />
            <span>前往湖畔钓台</span>
          </button>
        </div>
        <div v-else class="town-grid-2">
          <div
            v-for="item in filteredItems"
            :key="item.id"
            class="town-card town-bag-card"
            :style="{ borderColor: FISHING_RARITY_META[item.rarity].border }"
          >
            <div class="town-bag-top">
              <div
                class="town-bag-icon"
                :style="{
                  color: FISHING_RARITY_META[item.rarity].color,
                  background: FISHING_RARITY_META[item.rarity].bg,
                  borderColor: FISHING_RARITY_META[item.rarity].border,
                }"
              >
                <TownIcon
                  :name="getFishingItemIcon(item.item_key, item.category)"
                  :size="24"
                  :stroke-width="1.75"
                />
              </div>
              <div class="town-bag-info">
                <div class="town-row" style="gap: 6px">
                  <strong>{{ item.name }}</strong>
                  <span
                    class="town-rarity-tag"
                    :style="{
                      color: FISHING_RARITY_META[item.rarity].color,
                      background: FISHING_RARITY_META[item.rarity].bg,
                      borderColor: FISHING_RARITY_META[item.rarity].border,
                    }"
                  >
                    <TownIcon :name="FISHING_RARITY_META[item.rarity].icon" :size="11" />
                    <span>{{ FISHING_RARITY_META[item.rarity].label }}</span>
                  </span>
                </div>
                <div class="town-bag-meta">
                  <span>{{ FISHING_CATEGORY_LABELS[item.category] }}</span>
                  <span v-if="item.size_cm != null">· {{ item.size_cm }} cm</span>
                  <template
                    v-for="(ctxPart, idx) in getCaughtContextParts(item.caught_weather, item.caught_period)"
                    :key="idx"
                  >
                    <span class="town-ctx-inline">
                      · <TownIcon :name="ctxPart.icon" :size="12" /> {{ ctxPart.label }}
                    </span>
                  </template>
                </div>
              </div>
            </div>

            <div class="town-row" style="justify-content: space-between; margin-top: 10px">
              <span v-if="item.status === 'listed'" class="town-listed-badge town-stat-inline">
                <span>挂单中 ·</span>
                <TownIcon name="coin" :size="12" />
                <span>{{ item.listing_price }} 币</span>
              </span>
              <span v-else style="font-size: 12px; color: var(--gold-hi); font-weight: 700">
                回收价 +{{ item.recycle_price }} 币
              </span>

              <div class="town-row" style="gap: 6px">
                <template v-if="item.status === 'owned'">
                  <button
                    v-if="item.category === 'apparel'"
                    class="btn btn-sm town-btn-icon"
                    :class="{ 'btn-primary': equippedFishingApparel !== item.item_key }"
                    :disabled="busyKey !== null"
                    @click="toggleEquipApparel(item)"
                  >
                    <TownIcon
                      :name="equippedFishingApparel === item.item_key ? 'check' : 'sparkle'"
                      :size="12"
                    />
                    <span>
                      {{
                        equippedFishingApparel === item.item_key
                          ? '已穿戴（卸下）'
                          : `穿戴上身${FISHING_APPAREL_META[item.item_key] ? `·${FISHING_APPAREL_META[item.item_key].slotLabel}` : ''}`
                      }}
                    </span>
                  </button>
                  <button
                    class="btn btn-sm"
                    :disabled="busyKey !== null"
                    @click="recycleOne(item)"
                  >
                    回收
                  </button>
                  <button
                    class="btn btn-sm btn-primary"
                    :disabled="busyKey !== null"
                    @click="openListForm(item)"
                  >
                    上架
                  </button>
                </template>
                <button
                  v-else
                  class="btn btn-sm"
                  :disabled="busyKey !== null"
                  @click="cancelListing(item)"
                >
                  下架取回
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- Tab 2：收集图鉴 -->
      <template v-else-if="activeTab === 'catalog'">
        <div class="town-catalog-grid">
          <div
            v-for="entry in filteredCatalog"
            :key="entry.key"
            class="town-catalog-card"
            :class="{ locked: !entry.unlocked }"
            :style="entry.unlocked ? { borderColor: FISHING_RARITY_META[entry.rarity].border } : {}"
          >
            <div
              class="town-catalog-icon"
              :style="entry.unlocked ? { color: FISHING_RARITY_META[entry.rarity].color } : { color: 'var(--muted)' }"
            >
              <TownIcon
                :name="entry.unlocked ? getFishingItemIcon(entry.key, entry.category) : 'help-circle'"
                :size="28"
                :stroke-width="1.7"
              />
            </div>
            <div class="town-catalog-name">{{ entry.unlocked ? entry.name : '未解锁图鉴' }}</div>
            <div class="town-catalog-meta">
              <span
                :style="{ color: FISHING_RARITY_META[entry.rarity].color }"
              >
                {{ FISHING_RARITY_META[entry.rarity].label }}
              </span>
              <span>· {{ FISHING_CATEGORY_LABELS[entry.category] }}</span>
            </div>
            <div v-if="entry.unlocked" class="town-catalog-sub">
              已钓 {{ entry.caughtCount }} 次
              <template v-if="entry.bestSizeCm != null"> · 最大 {{ entry.bestSizeCm }} cm</template>
            </div>
            <div v-else class="town-catalog-sub">去池塘探索不同天气与时段</div>
          </div>
        </div>
      </template>

      <!-- Tab 3：全站鱼王排行榜 -->
      <TownFishLeaderboardPanel v-else />
    </div>
  </div>
</template>
