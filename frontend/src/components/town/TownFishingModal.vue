<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  api,
  HttpError,
  type TownFishingCastResponse,
  type TownFishingGrade,
  type TownInventoryItem,
  type TownTimePeriod,
  type TownWeatherState,
} from '@/api/client';
import { getWeatherIcon, TOWN_TIME_PERIODS } from '@/town/townEnvironment';
import {
  FISHING_APPAREL_META,
  FISHING_CATEGORY_LABELS,
  FISHING_RARITY_META,
  getFishingItemIcon,
} from '@/town/townFishingMeta';
import type { TownIconName } from '@/town/townIcons';
import TownFishLeaderboardPanel from './TownFishLeaderboardPanel.vue';
import TownIcon from './TownIcon.vue';
import { toast } from '@/ui/toast';

export type FishingUiPhase = 'idle' | 'waiting' | 'biting' | 'caught';

const props = defineProps<{
  weather: TownWeatherState | null;
  period: TownTimePeriod;
  fishingRemaining: number;
  dailyLimit: number;
  unlockedCount: number;
  totalCount: number;
  cooldownSec: number;
  equippedFishingApparel: string | null;
}>();

const emit = defineEmits<{
  close: [];
  phaseChange: [phase: FishingUiPhase];
  caught: [res: TownFishingCastResponse];
  recycled: [payload: { itemId: number; earned: number; coins: number; unequippedFishingApparel?: boolean }];
  apparelEquipped: [itemKey: string | null];
  openListItem: [item: TownInventoryItem];
  openInventory: [];
}>();

const modalTab = ref<'fish' | 'leaderboard'>('fish');
const phase = ref<FishingUiPhase>('idle');
const busy = ref(false);
const recycleBusy = ref(false);
const equipBusy = ref(false);
const recycledCurrent = ref(false);
const lastResult = ref<TownFishingCastResponse | null>(null);
const lastGrade = ref<TownFishingGrade>('normal');

// 收竿时机条状态（0..100 来回扫动；绿区 30..70，金区 44..56）
const pointerPos = ref(10);
let pointerDir = 1;
let pointerRaf = 0;
let lastPointerTs = 0;
let biteTimer: ReturnType<typeof setTimeout> | null = null;
let autoReelTimer: ReturnType<typeof setTimeout> | null = null;

const periodMeta = computed(() => TOWN_TIME_PERIODS[props.period]);

const gradeMeta = computed<{ icon: TownIconName | null; label: string }>(() => {
  if (lastGrade.value === 'perfect') return { icon: 'sparkle', label: '完美收竿 (PERFECT)' };
  if (lastGrade.value === 'good') return { icon: 'thumbs-up', label: '精准收竿 (GOOD)' };
  return { icon: null, label: '普通收竿' };
});

watch(phase, (val) => {
  emit('phaseChange', val);
});

function clearTimers(): void {
  if (biteTimer) {
    clearTimeout(biteTimer);
    biteTimer = null;
  }
  if (autoReelTimer) {
    clearTimeout(autoReelTimer);
    autoReelTimer = null;
  }
  if (pointerRaf) {
    window.cancelAnimationFrame(pointerRaf);
    pointerRaf = 0;
  }
}

function stepPointer(ts: number): void {
  if (phase.value !== 'biting') {
    pointerRaf = 0;
    return;
  }
  const dt = lastPointerTs ? Math.min(0.05, (ts - lastPointerTs) / 1000) : 0.016;
  lastPointerTs = ts;
  const speed = 138; // 每秒扫过约 1.38 倍槽宽，手感和星露谷般轻快
  let next = pointerPos.value + pointerDir * speed * dt;
  if (next >= 100) {
    next = 100;
    pointerDir = -1;
  } else if (next <= 0) {
    next = 0;
    pointerDir = 1;
  }
  pointerPos.value = next;
  pointerRaf = window.requestAnimationFrame(stepPointer);
}

function startCast(): void {
  if (busy.value) return;
  if (props.fishingRemaining <= 0) {
    toast(`今日钓鱼已达上限（${props.dailyLimit} 竿），明天再来吧`);
    return;
  }
  if (props.cooldownSec > 0) {
    toast(`鱼漂回稳中，请稍候 ${props.cooldownSec} 秒`);
    return;
  }

  clearTimers();
  lastResult.value = null;
  recycledCurrent.value = false;
  phase.value = 'waiting';

  const waitMs = 1050 + Math.round(Math.random() * 950);
  biteTimer = setTimeout(() => {
    biteTimer = null;
    phase.value = 'biting';
    pointerPos.value = 6 + Math.random() * 14;
    pointerDir = 1;
    lastPointerTs = 0;
    pointerRaf = window.requestAnimationFrame(stepPointer);

    // 若 6 秒内未点击收竿，自动按普通收竿结算，不卡死流程
    autoReelTimer = setTimeout(() => {
      if (phase.value === 'biting') {
        void reelIn('normal');
      }
    }, 6000);
  }, waitMs);
}

function computeCurrentGrade(): TownFishingGrade {
  const pos = pointerPos.value;
  if (pos >= 44 && pos <= 56) return 'perfect';
  if (pos >= 30 && pos <= 70) return 'good';
  return 'normal';
}

async function reelIn(forcedGrade?: TownFishingGrade): Promise<void> {
  if (phase.value !== 'biting' || busy.value) return;
  clearTimers();
  const grade = forcedGrade ?? computeCurrentGrade();
  lastGrade.value = grade;
  busy.value = true;
  try {
    const res = await api.town.fishingCast(grade);
    lastResult.value = res;
    recycledCurrent.value = false;
    phase.value = 'caught';
    emit('caught', res);
  } catch (err) {
    phase.value = 'idle';
    toast(err instanceof HttpError ? err.message : '收竿失败，请稍后重试');
  } finally {
    busy.value = false;
  }
}

async function recycleCaught(): Promise<void> {
  const item = lastResult.value?.item;
  if (!item || recycleBusy.value || recycledCurrent.value) return;
  recycleBusy.value = true;
  try {
    const res = await api.town.recycleItem(item.id);
    recycledCurrent.value = true;
    emit('recycled', {
      itemId: item.id,
      earned: res.earned,
      coins: res.coins,
      unequippedFishingApparel: res.unequippedFishingApparel,
    });
    if (res.unequippedFishingApparel) {
      emit('apparelEquipped', null);
    }
    toast(`已回收「${item.name}」，获得 +${res.earned} 街区币`);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '回收失败');
  } finally {
    recycleBusy.value = false;
  }
}

async function toggleEquipCaughtApparel(): Promise<void> {
  const item = lastResult.value?.item;
  if (!item || item.category !== 'apparel' || equipBusy.value || recycledCurrent.value) return;
  const isWearing = props.equippedFishingApparel === item.item_key;
  equipBusy.value = true;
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
    equipBusy.value = false;
  }
}

function listCaught(): void {
  const item = lastResult.value?.item;
  if (!item || recycledCurrent.value) return;
  emit('openListItem', item);
}

function resetToCast(): void {
  lastResult.value = null;
  recycledCurrent.value = false;
  phase.value = 'idle';
  if (props.cooldownSec <= 0 && props.fishingRemaining > 0) {
    startCast();
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if (modalTab.value !== 'fish' || event.code !== 'Space') return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  event.preventDefault();
  if (phase.value === 'idle') {
    startCast();
  } else if (phase.value === 'biting') {
    void reelIn();
  } else if (phase.value === 'caught' && props.cooldownSec <= 0) {
    resetToCast();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown);
});

onBeforeUnmount(() => {
  clearTimers();
  window.removeEventListener('keydown', onKeyDown);
  emit('phaseChange', 'idle');
});
</script>

<template>
  <div class="town-modal-mask" @click.self="emit('close')">
    <div class="town-modal town-fishing-modal">
      <div class="town-modal-head">
        <div>
          <h2 class="town-title-with-icon">
            <TownIcon name="fishing" :size="19" />
            <span>动物园池塘 · 湖畔钓台</span>
          </h2>
          <p class="town-modal-sub">
            今日剩余 {{ fishingRemaining }} / {{ dailyLimit }} 竿 · 图鉴已收集 {{ unlockedCount }} / {{ totalCount }}
          </p>
        </div>
        <button class="town-close-btn" aria-label="关闭" @click="emit('close')">
          <TownIcon name="close" :size="16" />
        </button>
      </div>

      <div class="town-tabs" style="margin-bottom: 12px">
        <button
          type="button"
          class="town-tab"
          :class="{ active: modalTab === 'fish' }"
          @click="modalTab = 'fish'"
        >
          <TownIcon name="fishing" :size="14" />
          <span>湖畔垂钓</span>
        </button>
        <button
          type="button"
          class="town-tab"
          :class="{ active: modalTab === 'leaderboard' }"
          @click="modalTab = 'leaderboard'"
        >
          <TownIcon name="trophy" :size="14" />
          <span>鱼王榜</span>
        </button>
      </div>

      <TownFishLeaderboardPanel v-if="modalTab === 'leaderboard'" />

      <template v-else>
      <!-- 当前鱼情（天气 + 时段实时加成） -->
      <div class="town-fish-env-bar">
        <span class="town-env-chip">
          <TownIcon :name="getWeatherIcon(weather?.kind)" :size="14" />
          <span>{{ weather?.label ?? '晴朗' }}</span>
        </span>
        <span class="town-env-chip">
          <TownIcon :name="periodMeta.icon" :size="14" />
          <span>{{ periodMeta.label }}</span>
        </span>
        <span class="town-env-bonus">
          {{ weather?.fishingBonusText ?? '风和日丽 · 均衡鱼情' }}
        </span>
      </div>

      <!-- 钓鱼互动舞台 -->
      <div v-if="phase !== 'caught'" class="town-fish-stage" :class="phase">
        <div class="town-fish-pond-bg">
          <div class="town-fish-water-line"></div>
          <div class="town-fish-bobber" :class="phase">
            <span class="bobber-top"></span>
            <span class="bobber-bot"></span>
          </div>
          <div v-if="phase === 'biting'" class="town-fish-bite-alert">！鱼儿咬钩了！</div>
        </div>

        <template v-if="phase === 'idle'">
          <p class="town-fish-prompt">
            池塘水面微波荡漾，按 <strong>空格键</strong> 或点击下方按钮抛竿下钩！
          </p>
          <div class="town-row" style="justify-content: center; margin-top: 10px">
            <button
              class="btn btn-primary town-btn-icon"
              :disabled="busy || cooldownSec > 0 || fishingRemaining <= 0"
              @click="startCast"
            >
              <TownIcon v-if="fishingRemaining > 0 && cooldownSec <= 0" name="fishing" :size="15" />
              <span>
                {{
                  fishingRemaining <= 0
                    ? '今日钓竿已用完'
                    : cooldownSec > 0
                      ? `鱼漂回稳中 (${cooldownSec}s)`
                      : '抛竿下钩（Space）'
                }}
              </span>
            </button>
            <button class="btn town-btn-icon" @click="emit('openInventory')">
              <TownIcon name="backpack" :size="15" />
              <span>查看背包与图鉴</span>
            </button>
          </div>
        </template>

        <template v-else-if="phase === 'waiting'">
          <p class="town-fish-prompt">浮漂已落入睡莲旁，屏息凝神，静候咬钩…</p>
          <div class="town-fish-wait-dots"><span></span><span></span><span></span></div>
        </template>

        <template v-else-if="phase === 'biting'">
          <p class="town-fish-prompt">
            趁指针滑入 <strong>金色中心区</strong> 点击或按 <strong>Space</strong> 收竿！
          </p>
          <div class="town-timing-track">
            <div class="town-timing-good"></div>
            <div class="town-timing-perfect"></div>
            <div class="town-timing-pointer" :style="{ left: `${pointerPos}%` }"></div>
          </div>
          <div class="town-timing-legend">
            <span>普通</span>
            <span style="color: #4ade80">绿区 · 精准</span>
            <span style="color: #fbbf24">金区 · 完美 (+体型/稀有度倾向)</span>
          </div>
          <button
            class="btn btn-primary town-reel-btn town-btn-icon"
            :disabled="busy"
            @click="reelIn()"
          >
            <TownIcon v-if="!busy" name="zap" :size="15" />
            <span>{{ busy ? '拉竿收线中…' : '立刻收竿！（Space）' }}</span>
          </button>
        </template>
      </div>

      <!-- 惊喜战利品卡片 -->
      <div
        v-else-if="lastResult"
        class="town-loot-card"
        :class="`rarity-${lastResult.item.rarity}`"
        :style="{
          borderColor: FISHING_RARITY_META[lastResult.item.rarity].border,
        }"
      >
        <div class="town-loot-badges">
          <span class="town-grade-pill">
            <TownIcon v-if="gradeMeta.icon" :name="gradeMeta.icon" :size="13" />
            <span>{{ gradeMeta.label }}</span>
          </span>
          <span v-if="lastResult.isNewCatalog" class="town-new-pill">
            <TownIcon name="sparkle" :size="13" />
            <span>图鉴新解锁</span>
          </span>
          <span v-if="lastResult.isNewRecord" class="town-record-pill">
            <TownIcon name="trophy" :size="13" />
            <span>刷新体型纪录</span>
          </span>
        </div>

        <div class="town-loot-hero">
          <div
            class="town-loot-icon"
            :style="{
              color: FISHING_RARITY_META[lastResult.item.rarity].color,
              background: FISHING_RARITY_META[lastResult.item.rarity].bg,
              borderColor: FISHING_RARITY_META[lastResult.item.rarity].border,
            }"
          >
            <TownIcon
              :name="getFishingItemIcon(lastResult.item.item_key, lastResult.item.category)"
              :size="38"
              :stroke-width="1.65"
            />
          </div>
          <div class="town-loot-info">
            <div class="town-row" style="gap: 8px">
              <strong class="town-loot-name">{{ lastResult.item.name }}</strong>
              <span
                class="town-rarity-tag"
                :style="{
                  color: FISHING_RARITY_META[lastResult.item.rarity].color,
                  background: FISHING_RARITY_META[lastResult.item.rarity].bg,
                  borderColor: FISHING_RARITY_META[lastResult.item.rarity].border,
                }"
              >
                <TownIcon :name="FISHING_RARITY_META[lastResult.item.rarity].icon" :size="11" />
                <span>{{ FISHING_RARITY_META[lastResult.item.rarity].label }}</span>
              </span>
              <span class="town-cat-tag">{{ FISHING_CATEGORY_LABELS[lastResult.item.category] }}</span>
            </div>
            <p class="town-loot-desc">{{ lastResult.item.description }}</p>
            <div class="town-loot-stats">
              <span v-if="lastResult.item.size_cm != null" class="town-stat-inline">
                <TownIcon name="ruler" :size="13" />
                <span>体型：<strong>{{ lastResult.item.size_cm }} cm</strong></span>
              </span>
              <span class="town-stat-inline">
                <TownIcon name="coin" :size="13" />
                <span>系统回收价：<strong style="color: var(--gold-hi)">+{{ lastResult.item.recycle_price }} 币</strong></span>
              </span>
            </div>
          </div>
        </div>

        <div class="town-row" style="justify-content: space-between; margin-top: 14px">
          <div class="town-row" style="gap: 8px">
            <button
              v-if="lastResult.item.category === 'apparel' && !recycledCurrent"
              class="btn btn-sm btn-primary town-btn-icon"
              :disabled="equipBusy"
              @click="toggleEquipCaughtApparel"
            >
              <TownIcon
                :name="equippedFishingApparel === lastResult.item.item_key ? 'check' : 'sparkle'"
                :size="13"
              />
              <span>
                {{
                  equippedFishingApparel === lastResult.item.item_key
                    ? `已穿戴 (${FISHING_APPAREL_META[lastResult.item.item_key]?.slotLabel ?? '服饰'} · 卸下)`
                    : `穿戴上身 (${FISHING_APPAREL_META[lastResult.item.item_key]?.slotLabel ?? '服饰'})`
                }}
              </span>
            </button>
            <button
              class="btn btn-sm town-btn-icon"
              :disabled="recycleBusy || recycledCurrent"
              @click="recycleCaught"
            >
              <TownIcon :name="recycledCurrent ? 'check' : 'recycle'" :size="13" />
              <span>{{ recycledCurrent ? '已回收换币' : `一键回收 (+${lastResult.item.recycle_price} 币)` }}</span>
            </button>
            <button
              class="btn btn-sm town-btn-icon"
              :disabled="recycledCurrent"
              @click="listCaught"
            >
              <TownIcon name="store" :size="13" />
              <span>上架集市</span>
            </button>
          </div>
          <button
            class="btn btn-primary"
            :disabled="cooldownSec > 0 || fishingRemaining <= 0"
            @click="resetToCast"
          >
            {{
              fishingRemaining <= 0
                ? '今日已达上限'
                : cooldownSec > 0
                  ? `冷却中 (${cooldownSec}s)`
                  : '收入背包 · 再钓一竿'
            }}
          </button>
        </div>
      </div>
      </template>
    </div>
  </div>
</template>
