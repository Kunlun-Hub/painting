<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  api,
  HttpError,
  type TownFishingLeaderboardResponse,
} from '@/api/client';
import {
  FISHING_RARITY_META,
  formatCaughtContext,
  formatRelativeTime,
} from '@/town/townFishingMeta';
import { toast } from '@/ui/toast';

const loading = ref(false);
const board = ref<TownFishingLeaderboardResponse | null>(null);
const subTab = ref<'top' | 'species' | 'collectors'>('top');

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

function rankMedal(rank: number): string {
  if (rank === 1) return '👑';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `#${rank}`;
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
        <strong>
          {{
            board.myStats.bestFishCm != null
              ? `${board.myStats.bestFishIcon ?? '🐟'} ${board.myStats.bestFishName} · ${board.myStats.bestFishCm} cm`
              : '尚未钓到鱼类'
          }}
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
          👑 单尾鱼王 Top 15
        </button>
        <button
          type="button"
          class="town-tab"
          :class="{ active: subTab === 'species' }"
          @click="subTab = 'species'"
        >
          🐟 12 种鱼类纪录
        </button>
        <button
          type="button"
          class="town-tab"
          :class="{ active: subTab === 'collectors' }"
          @click="subTab = 'collectors'"
        >
          🎖️ 钓鱼达人 Top 10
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
          <span class="town-lb-medal" :class="rankClass(row.rank)">{{ rankMedal(row.rank) }}</span>
          <span class="town-lb-icon">{{ row.icon }}</span>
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
                {{ FISHING_RARITY_META[row.rarity].label }}
              </span>
            </div>
            <div class="town-lb-sub">
              <span>钓手：<strong>{{ row.nickname }}</strong></span>
              <span v-if="formatCaughtContext(row.caughtWeather, row.caughtPeriod)">
                · {{ formatCaughtContext(row.caughtWeather, row.caughtPeriod) }}
              </span>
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
              <span style="font-size: 20px">{{ sp.icon }}</span>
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
              {{ FISHING_RARITY_META[sp.rarity].label }}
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
          <span class="town-lb-medal" :class="rankClass(col.rank)">{{ rankMedal(col.rank) }}</span>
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
