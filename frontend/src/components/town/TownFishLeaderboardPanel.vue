<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  api,
  HttpError,
  type TownFishingLeaderboardResponse,
} from '@/api/client';
import {
  FISHING_RARITY_META,
  formatRelativeTime,
  getCaughtContextParts,
  getFishingItemIcon,
} from '@/town/townFishingMeta';
import type { TownIconName } from '@/town/townIcons';
import TownIcon from './TownIcon.vue';
import { toast } from '@/ui/toast';

const loading = ref(false);
const board = ref<TownFishingLeaderboardResponse | null>(null);
const subTab = ref<'top' | 'species' | 'collectors'>('top');

const myBestFishIcon = computed<TownIconName>(() => {
  const bestName = board.value?.myStats?.bestFishName;
  if (!bestName) return 'cat-fish';
  const match = board.value?.speciesRecords.find((s) => s.name === bestName);
  return getFishingItemIcon(match?.itemKey, 'fish');
});

async function loadLeaderboard(): Promise<void> {
  loading.value = true;
  try {
    board.value = await api.town.fishingLeaderboard();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '加载鱼王排行榜失败');
  } finally {
    loading.value = false;
  }
}

function rankIconName(rank: number): TownIconName | null {
  if (rank === 1) return 'crown';
  if (rank === 2 || rank === 3) return 'medal';
  return null;
}

function rankClass(rank: number): string {
  if (rank === 1) return 'rank-gold';
  if (rank === 2) return 'rank-silver';
  if (rank === 3) return 'rank-bronze';
  return '';
}

onMounted(() => {
  void loadLeaderboard();
});

defineExpose({ reload: loadLeaderboard });
</script>

<template>
  <div class="town-fish-lb">
    <!-- 个人战绩概览条（已登录用户可见） -->
    <div v-if="board?.myStats" class="town-lb-mystats">
      <div class="town-lb-mycell">
        <span class="town-lb-mylabel">我的最大鱼获</span>
        <strong class="town-stat-inline">
          <template v-if="board.myStats.bestFishCm != null">
            <TownIcon :name="myBestFishIcon" :size="15" />
            <span>{{ board.myStats.bestFishName }} · {{ board.myStats.bestFishCm }} cm</span>
          </template>
          <template v-else>尚未钓到鱼类</template>
        </strong>
      </div>
      <div class="town-lb-mycell">
        <span class="town-lb-mylabel">单尾全站排名</span>
        <strong>{{ board.myStats.topCatchRank != null ? `第 ${board.myStats.topCatchRank} 名` : '未上榜' }}</strong>
      </div>
      <div class="town-lb-mycell">
        <span class="town-lb-mylabel">图鉴收集</span>
        <strong>{{ board.myStats.unlockedCount }} / {{ board.myStats.totalCatalog }}</strong>
      </div>
      <div class="town-lb-mycell">
        <span class="town-lb-mylabel">总钓获次数</span>
        <strong>{{ board.myStats.totalCatches }} 竿</strong>
      </div>
    </div>

    <div class="town-row" style="justify-content: space-between; margin-bottom: 10px">
      <div class="town-tabs" style="margin-bottom: 0">
        <button
          type="button"
          class="town-tab"
          :class="{ active: subTab === 'top' }"
          @click="subTab = 'top'"
        >
          <TownIcon name="crown" :size="13" />
          <span>单尾鱼王 Top 15</span>
        </button>
        <button
          type="button"
          class="town-tab"
          :class="{ active: subTab === 'species' }"
          @click="subTab = 'species'"
        >
          <TownIcon name="cat-fish" :size="13" />
          <span>12 种鱼类纪录</span>
        </button>
        <button
          type="button"
          class="town-tab"
          :class="{ active: subTab === 'collectors' }"
          @click="subTab = 'collectors'"
        >
          <TownIcon name="award" :size="13" />
          <span>钓鱼达人 Top 10</span>
        </button>
      </div>
      <button type="button" class="btn btn-sm" :disabled="loading" @click="loadLeaderboard">
        {{ loading ? '刷新中…' : '刷新榜单' }}
      </button>
    </div>

    <div v-if="loading && !board" class="town-card" style="text-align: center; padding: 26px; color: var(--muted)">
      正在统计全站鱼王纪录…
    </div>

    <!-- 子榜 1：单尾鱼王 Top 15 -->
    <template v-else-if="subTab === 'top'">
      <div v-if="!board?.topCatches.length" class="town-card" style="text-align: center; padding: 24px; color: var(--muted)">
        全站暂时还没有鱼获上榜，快去动物园湖畔钓台抢占首届鱼王宝座吧！
      </div>
      <div v-else class="town-lb-list">
        <div
          v-for="row in board.topCatches"
          :key="`${row.rank}-${row.userId}-${row.caughtAt}`"
          class="town-lb-row"
          :class="rankClass(row.rank)"
        >
          <span class="town-lb-medal" :class="rankClass(row.rank)">
            <TownIcon
              v-if="rankIconName(row.rank)"
              :name="rankIconName(row.rank)!"
              :size="row.rank === 1 ? 20 : 18"
              :stroke-width="1.9"
            />
            <template v-else>#{{ row.rank }}</template>
          </span>
          <span
            class="town-lb-icon"
            :style="{ color: FISHING_RARITY_META[row.rarity].color }"
          >
            <TownIcon :name="getFishingItemIcon(row.itemKey, 'fish')" :size="24" />
          </span>
          <div class="town-lb-main">
            <div class="town-row" style="gap: 6px">
              <strong>{{ row.name }}</strong>
              <span
                class="town-rarity-tag"
                :style="{
                  color: FISHING_RARITY_META[row.rarity].color,
                  background: FISHING_RARITY_META[row.rarity].bg,
                  borderColor: FISHING_RARITY_META[row.rarity].border,
                }"
              >
                <TownIcon :name="FISHING_RARITY_META[row.rarity].icon" :size="11" />
                <span>{{ FISHING_RARITY_META[row.rarity].label }}</span>
              </span>
            </div>
            <div class="town-lb-sub">
              <span>钓手：<strong>{{ row.nickname }}</strong></span>
              <template
                v-for="(ctxPart, idx) in getCaughtContextParts(row.caughtWeather, row.caughtPeriod)"
                :key="idx"
              >
                <span class="town-ctx-inline">
                  · <TownIcon :name="ctxPart.icon" :size="12" /> {{ ctxPart.label }}
                </span>
              </template>
              <span>· {{ formatRelativeTime(row.caughtAt) }}</span>
            </div>
          </div>
          <div class="town-lb-size">
            <strong>{{ row.sizeCm }}</strong>
            <span>cm</span>
          </div>
        </div>
      </div>
    </template>

    <!-- 子榜 2：12 种鱼类各自全站最大纪录 -->
    <template v-else-if="subTab === 'species'">
      <div class="town-grid-2">
        <div
          v-for="sp in board?.speciesRecords ?? []"
          :key="sp.itemKey"
          class="town-card town-lb-species-card"
          :style="sp.recordSizeCm != null ? { borderColor: FISHING_RARITY_META[sp.rarity].border } : {}"
        >
          <div class="town-row" style="justify-content: space-between; margin-bottom: 6px">
            <div class="town-row" style="gap: 6px">
              <span
                class="town-lb-species-icon"
                :style="{ color: FISHING_RARITY_META[sp.rarity].color }"
              >
                <TownIcon :name="getFishingItemIcon(sp.itemKey, 'fish')" :size="20" />
              </span>
              <strong>{{ sp.name }}</strong>
            </div>
            <span
              class="town-rarity-tag"
              :style="{
                color: FISHING_RARITY_META[sp.rarity].color,
                background: FISHING_RARITY_META[sp.rarity].bg,
                borderColor: FISHING_RARITY_META[sp.rarity].border,
              }"
            >
              <TownIcon :name="FISHING_RARITY_META[sp.rarity].icon" :size="11" />
              <span>{{ FISHING_RARITY_META[sp.rarity].label }}</span>
            </span>
          </div>

          <div v-if="sp.recordSizeCm != null" class="town-row" style="justify-content: space-between">
            <div style="font-size: 12px; color: var(--muted)">
              纪录保持者：<strong style="color: var(--ink)">{{ sp.holderNickname }}</strong>
              <span v-if="sp.caughtAt"> · {{ formatRelativeTime(sp.caughtAt) }}</span>
            </div>
            <div class="town-lb-size small">
              <strong>{{ sp.recordSizeCm }}</strong>
              <span>cm</span>
            </div>
          </div>
          <div v-else style="font-size: 12px; color: var(--muted)">
            虚位以待（体型区间 {{ sp.minCm ?? '?' }}–{{ sp.maxCm ?? '?' }} cm）
          </div>
        </div>
      </div>
    </template>

    <!-- 子榜 3：钓鱼达人 / 图鉴收集榜 Top 10 -->
    <template v-else>
      <div v-if="!board?.collectors.length" class="town-card" style="text-align: center; padding: 24px; color: var(--muted)">
        暂无钓鱼达人上榜，快去解锁全套 28 种池塘图鉴吧！
      </div>
      <div v-else class="town-lb-list">
        <div
          v-for="col in board.collectors"
          :key="col.userId"
          class="town-lb-row"
          :class="rankClass(col.rank)"
        >
          <span class="town-lb-medal" :class="rankClass(col.rank)">
            <TownIcon
              v-if="rankIconName(col.rank)"
              :name="rankIconName(col.rank)!"
              :size="col.rank === 1 ? 20 : 18"
              :stroke-width="1.9"
            />
            <template v-else>#{{ col.rank }}</template>
          </span>
          <div class="town-lb-main">
            <strong>{{ col.nickname }}</strong>
            <div class="town-lb-sub">
              <span>累计抛竿 {{ col.totalCatches }} 次</span>
              <span v-if="col.bestFishCm != null"> · 最大鱼获 {{ col.bestFishCm }} cm</span>
            </div>
          </div>
          <div class="town-lb-size">
            <strong>{{ col.unlockedCount }}</strong>
            <span>/ {{ col.totalCatalog }}</span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
