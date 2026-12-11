<script setup lang="ts">
import { RouterLink } from 'vue-router';
import AppIcon from '@/components/AppIcon.vue';
import { authState } from '@/state/auth';
import type { GalleryItem } from '@/api/client';

/**
 * 作品墙：全站统一的「挂画」陈列。
 * 首页与用户主页共用，保证同一件作品在任何页面都是同一副面孔。
 */
withDefaults(
  defineProps<{
    items: GalleryItem[];
    loading?: boolean;
    error?: string;
    locked?: boolean;
    emptyTitle?: string;
    emptyText?: string;
  }>(),
  {
    loading: false,
    error: '',
    locked: false,
    emptyTitle: '此处待陈列',
    emptyText: '本厅还没有已发布的作品。',
  },
);

defineEmits<{ open: [id: number] }>();

const RATIOS = ['ratio-45', 'ratio-32', 'ratio-square', 'ratio-34', 'ratio-32', 'ratio-45'];
function ratioFor(index: number): string {
  return RATIOS[index % RATIOS.length];
}

/** 铭牌上的入藏日期：2026.03.12 */
function fmtDate(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}
</script>

<template>
  <div class="wall">
    <!-- 出错 -->
    <div v-if="error" class="wall-note">
      <AppIcon name="alert" :size="18" /><span>{{ error }}</span>
    </div>

    <!-- 加载中：一排尚未装裱的空画框 -->
    <div v-else-if="loading" class="hang-grid tidy" aria-hidden="true">
      <div v-for="n in 8" :key="n" class="piece">
        <div class="frame-link">
          <span class="hang-wire"><svg viewBox="0 0 100 22" preserveAspectRatio="none"><path d="M50 1 L6 22 M50 1 L94 22" /></svg><i class="nail"></i></span>
          <span class="frame skeleton ratio-45"></span>
        </div>
        <div class="plate plate-skeleton">
          <span class="sk-line"></span>
          <span class="sk-line short"></span>
        </div>
      </div>
    </div>

    <!-- 访客 / 待审核：整排蒙着布的藏品 -->
    <div v-else-if="locked" class="hang-grid tidy locked" aria-hidden="true">
      <div v-for="n in 8" :key="n" class="piece">
        <div class="frame-link">
          <span class="hang-wire"><svg viewBox="0 0 100 22" preserveAspectRatio="none"><path d="M50 1 L6 22 M50 1 L94 22" /></svg><i class="nail"></i></span>
          <span class="frame ratio-45">
            <span class="veiled"><AppIcon name="lock" :size="18" class="veiled-lock" /></span>
          </span>
        </div>
        <div class="plate">
          <span class="plate-title muted-title">受邀请方可入内</span>
          <div class="plate-row">
            <span class="plate-date">{{ authState.user ? '审核通过后可见' : '登录后查看' }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 空厅 -->
    <div v-else-if="items.length === 0" class="wall-empty">
      <span class="frame ratio-45 empty-frame"><AppIcon name="plus" :size="26" class="empty-mark" /></span>
      <h3>{{ emptyTitle }}</h3>
      <p v-if="emptyText">{{ emptyText }}</p>
      <slot name="empty-action" />
    </div>

    <!-- 真作陈列 -->
    <div v-else class="hang-grid">
      <article
        v-for="(item, index) in items"
        :key="item.id"
        class="piece"
        :style="{ animationDelay: `${(index % 12) * 45}ms` }"
      >
        <a
          class="frame-link"
          :href="`/artwork/${item.id}`"
          :aria-label="`查看作品：${item.title}`"
          @click.prevent="$emit('open', item.id)"
        >
          <span class="hang-wire" aria-hidden="true">
            <svg viewBox="0 0 100 22" preserveAspectRatio="none">
              <path d="M50 1 L6 22 M50 1 L94 22" />
            </svg>
            <i class="nail"></i>
          </span>
          <span class="frame" :class="ratioFor(index)">
            <img
              :src="`/api/artworks/${item.id}/image?thumb=1`"
              :alt="item.title"
              loading="lazy"
            />
          </span>
        </a>

        <div class="plate">
          <a
            class="plate-title"
            :href="`/artwork/${item.id}`"
            :title="item.title"
            @click.prevent="$emit('open', item.id)"
          >{{ item.title }}</a>
          <div class="plate-row">
            <RouterLink
              :to="`/u/${encodeURIComponent(item.author)}`"
              class="plate-by"
              @click.stop
            >@{{ item.author }}</RouterLink>
            <span class="plate-dot">·</span>
            <span class="plate-date">{{ fmtDate(item.created_at) }}</span>
            <span class="plate-stats"><AppIcon name="heart" :size="10" filled />{{ item.like_count }}</span>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.wall {
  position: relative;
  border-radius: 5px;
  padding: clamp(26px, 3.2vw, 44px) clamp(16px, 2.6vw, 38px) clamp(30px, 3.4vw, 50px);
  background:
    radial-gradient(120% 90% at 50% -16%, rgba(126, 92, 42, 0.2), transparent 62%),
    radial-gradient(90% 60% at 50% 118%, rgba(0, 0, 0, 0.5), transparent 68%),
    linear-gradient(180deg, #17140f 0%, #13100c 48%, #0e0c09 100%);
  border: 1px solid rgba(184, 145, 63, 0.14);
  box-shadow:
    inset 0 1px 0 rgba(236, 214, 160, 0.09),
    inset 0 -60px 90px rgba(0, 0, 0, 0.4);
}

/* 顶部挂镜线 + 细颗粒墙面质感 */
.wall::before {
  content: '';
  position: absolute;
  left: clamp(10px, 2vw, 22px);
  right: clamp(10px, 2vw, 22px);
  top: clamp(9px, 1.3vw, 15px);
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(236, 214, 160, 0.24), transparent);
  pointer-events: none;
}
.wall::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  opacity: 0.05;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
}

.wall > * { position: relative; z-index: 1; }

/* ---------- 挂画布局 ---------- */
.hang-grid { column-count: 4; column-gap: clamp(16px, 2vw, 30px); }

/* 蒙着 / 加载中：整齐的等大画框，像一排盖着布的藏品 */
.hang-grid.tidy {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: clamp(20px, 2.4vw, 34px) clamp(16px, 2vw, 30px);
}
.hang-grid.tidy .piece { margin: 0; }

.piece {
  break-inside: avoid;
  margin: 0 0 clamp(26px, 3vw, 44px);
  animation: piece-in 0.5s cubic-bezier(0.2, 0.7, 0.2, 1) both;
}

@keyframes piece-in {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: none; }
}

/* 挂线 + 铜钉 */
.hang-wire {
  position: relative;
  display: block;
  height: clamp(15px, 1.7vw, 21px);
}
.hang-wire svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  overflow: visible;
}
.hang-wire path {
  fill: none;
  stroke: rgba(176, 140, 68, 0.34);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
  transition: stroke 0.3s;
}
.nail {
  position: absolute;
  top: -2px;
  left: 50%;
  width: 5px;
  height: 5px;
  margin-left: -2.5px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #f5e6b6, #a9853a 68%, #5c471a);
  box-shadow: 0 0 3px rgba(236, 214, 160, 0.45);
}

.frame-link {
  display: block;
  position: relative;
  text-decoration: none;
  color: inherit;
  border-radius: 3px;
}
.frame-link:focus-visible { outline: none; }
.frame-link:focus-visible .frame {
  box-shadow:
    0 0 0 1px var(--gilt-hi),
    0 0 0 3px #0b0906,
    0 0 0 4px rgba(236, 214, 160, 0.6),
    0 26px 60px -18px rgba(0, 0, 0, 0.9),
    0 0 42px -6px rgba(184, 145, 63, 0.4);
}

/* 画框：奶白卡纸 + 细金边 */
.frame {
  position: relative;
  display: block;
  width: 100%;
  background: linear-gradient(158deg, #f5efe0, #e7ddc8);
  padding: clamp(7px, 0.85vw, 11px);
  box-shadow:
    0 0 0 1px rgba(184, 145, 63, 0.55),
    0 0 0 3px #0b0906,
    0 0 0 4px rgba(184, 145, 63, 0.32),
    0 18px 40px -18px rgba(0, 0, 0, 0.85);
  transition:
    transform 0.34s cubic-bezier(0.2, 0.7, 0.2, 1),
    box-shadow 0.34s;
}
.frame > img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ratio-45 { aspect-ratio: 4 / 5; }
.ratio-32 { aspect-ratio: 3 / 2; }
.ratio-square { aspect-ratio: 1 / 1; }
.ratio-34 { aspect-ratio: 3 / 4; }

/* 悬停 / 聚焦：画从墙上略微抬起 */
.piece:hover .frame {
  transform: translateY(-6px) rotate(-0.4deg);
  box-shadow:
    0 0 0 1px rgba(236, 214, 160, 0.75),
    0 0 0 3px #0b0906,
    0 0 0 4px rgba(236, 214, 160, 0.5),
    0 30px 60px -16px rgba(0, 0, 0, 0.92),
    0 0 46px -8px rgba(184, 145, 63, 0.34);
}
.piece:hover .hang-wire path { stroke: rgba(236, 214, 160, 0.5); }

/* ---------- 黄铜铭牌（signature） ---------- */
.plate {
  width: calc(100% - 2px);
  margin: clamp(10px, 1.2vw, 14px) 1px 0;
  padding: 9px 11px 10px;
  border-radius: 2px;
  border: 1px solid rgba(184, 145, 63, 0.26);
  border-top-color: rgba(236, 214, 160, 0.42);
  background: linear-gradient(180deg, #1e1910, #151009);
  box-shadow:
    inset 0 1px 0 rgba(236, 214, 160, 0.08),
    0 10px 22px -14px rgba(0, 0, 0, 0.9);
  transition: border-color 0.3s, box-shadow 0.3s;
}
.piece:hover .plate {
  border-color: rgba(236, 214, 160, 0.55);
  box-shadow:
    inset 0 1px 0 rgba(236, 214, 160, 0.14),
    0 0 22px -9px rgba(184, 145, 63, 0.45);
}

.plate-title {
  display: block;
  font-family: var(--font-serif);
  font-size: clamp(13px, 1.05vw, 15px);
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: 0.01em;
  color: #f0e7d4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.2s;
}
a.plate-title:hover { color: #ecd6a0; }
.plate-title.muted-title { color: #9e8f6d; font-style: italic; }

.plate-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: #94815a;
  white-space: nowrap;
  overflow: hidden;
}
.plate-by { color: #d8c290; overflow: hidden; text-overflow: ellipsis; }
.plate-by:hover { color: #ecd6a0; }
.plate-dot { opacity: 0.5; }
.plate-date { font-variant-numeric: tabular-nums; }
.plate-stats {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #d8c290;
  font-variant-numeric: tabular-nums;
  flex: none;
}

/* ---------- 空态 ---------- */
.wall-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 70px 20px;
  color: #a89572;
  font-size: 13.5px;
}
.wall-note :deep(.app-icon) { color: #e0b25e; }

.wall-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 40px 20px 26px;
  text-align: center;
}
.empty-frame {
  width: 150px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow:
    0 0 0 1px rgba(184, 145, 63, 0.5),
    0 0 0 3px #0b0906,
    0 0 0 4px rgba(184, 145, 63, 0.28);
  margin-bottom: 22px;
}
.empty-mark { color: rgba(184, 145, 63, 0.55); }
.wall-empty h3 {
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 600;
  color: #f0e7d4;
  letter-spacing: 0.04em;
}
.wall-empty p { color: #a89572; font-size: 13px; margin: 0 0 16px; }

/* ---------- 加载骨架 ---------- */
.frame.skeleton {
  background: linear-gradient(100deg, #171310 30%, #211b12 50%, #171310 70%);
  background-size: 300% 100%;
  animation: wall-shimmer 1.7s infinite linear;
  padding: 0;
}
@keyframes wall-shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}
.plate-skeleton { display: flex; flex-direction: column; gap: 7px; }
.sk-line {
  display: block;
  height: 8px;
  width: 66%;
  border-radius: 2px;
  background: rgba(236, 214, 160, 0.06);
}
.sk-line.short { width: 34%; }

/* ---------- 蒙着的画框（锁态） ---------- */
.veiled {
  position: absolute;
  inset: clamp(7px, 0.85vw, 11px);
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 34% 28%, rgba(126, 92, 42, 0.16), transparent 58%),
    linear-gradient(160deg, #1a1610, #100d09);
  box-shadow: inset 0 0 0 1px rgba(184, 145, 63, 0.12);
}
.veiled-lock { color: rgba(184, 145, 63, 0.38); }

/* ---------- 亮色主题：白昼展厅 ---------- */
html[data-theme='light'] .wall {
  background:
    radial-gradient(120% 90% at 50% -16%, rgba(201, 168, 106, 0.22), transparent 62%),
    radial-gradient(90% 60% at 50% 118%, rgba(122, 96, 57, 0.08), transparent 68%),
    linear-gradient(180deg, #faf6ec 0%, #f4eee1 48%, #eee6d6 100%);
  border-color: rgba(138, 101, 40, 0.2);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.85),
    inset 0 -60px 90px rgba(138, 101, 40, 0.05);
}

html[data-theme='light'] .wall::before {
  background: linear-gradient(90deg, transparent, rgba(138, 101, 40, 0.28), transparent);
}

html[data-theme='light'] .wall::after { opacity: 0.035; }

html[data-theme='light'] .hang-wire path { stroke: rgba(138, 101, 40, 0.45); }
html[data-theme='light'] .piece:hover .hang-wire path { stroke: rgba(138, 101, 40, 0.65); }

html[data-theme='light'] .frame {
  background: linear-gradient(158deg, #fffdf8, #efe5d1);
  box-shadow:
    0 0 0 1px rgba(138, 101, 40, 0.5),
    0 0 0 3px rgba(255, 253, 248, 0.9),
    0 0 0 4px rgba(138, 101, 40, 0.28),
    0 18px 34px -20px rgba(90, 70, 45, 0.35);
}

html[data-theme='light'] .piece:hover .frame {
  box-shadow:
    0 0 0 1px rgba(138, 101, 40, 0.65),
    0 0 0 3px rgba(255, 253, 248, 0.95),
    0 0 0 4px rgba(138, 101, 40, 0.4),
    0 26px 48px -20px rgba(90, 70, 45, 0.4),
    0 0 36px -8px rgba(184, 145, 63, 0.28);
}

html[data-theme='light'] .frame-link:focus-visible .frame {
  box-shadow:
    0 0 0 1px rgba(138, 101, 40, 0.7),
    0 0 0 3px rgba(255, 253, 248, 0.95),
    0 0 0 4px rgba(138, 101, 40, 0.5),
    0 26px 52px -18px rgba(90, 70, 45, 0.4);
}

html[data-theme='light'] .plate {
  background: linear-gradient(180deg, #fffdf7, #f4ecdc);
  border-color: rgba(138, 101, 40, 0.26);
  border-top-color: rgba(184, 145, 63, 0.5);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.85),
    0 8px 18px -14px rgba(90, 70, 45, 0.3);
}

html[data-theme='light'] .piece:hover .plate {
  border-color: rgba(138, 101, 40, 0.5);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 0 20px -9px rgba(184, 145, 63, 0.3);
}

html[data-theme='light'] .plate-title { color: #3b3021; }
html[data-theme='light'] a.plate-title:hover { color: #8a5f1e; }
html[data-theme='light'] .plate-title.muted-title { color: #8d7b5e; }
html[data-theme='light'] .plate-row { color: #8a7450; }
html[data-theme='light'] .plate-by { color: #7a5b24; }
html[data-theme='light'] .plate-by:hover { color: #5f4515; }
html[data-theme='light'] .plate-stats { color: #7a5b24; }

html[data-theme='light'] .veiled {
  background:
    radial-gradient(circle at 34% 28%, rgba(201, 168, 106, 0.16), transparent 58%),
    linear-gradient(160deg, #f6efe2, #e8decc);
  box-shadow: inset 0 0 0 1px rgba(138, 101, 40, 0.14);
}

html[data-theme='light'] .veiled-lock { color: rgba(138, 101, 40, 0.5); }

html[data-theme='light'] .frame.skeleton {
  background: linear-gradient(100deg, #efe7d6 30%, #f8f2e6 50%, #efe7d6 70%);
  background-size: 300% 100%;
}

html[data-theme='light'] .sk-line { background: rgba(138, 101, 40, 0.14); }

html[data-theme='light'] .wall-note { color: #7a6a4f; }
html[data-theme='light'] .wall-note :deep(.app-icon) { color: #a67a2c; }
html[data-theme='light'] .wall-empty h3 { color: #3b3021; }
html[data-theme='light'] .wall-empty p { color: #7a6a4f; }

html[data-theme='light'] .empty-frame {
  box-shadow:
    0 0 0 1px rgba(138, 101, 40, 0.45),
    0 0 0 3px rgba(255, 253, 248, 0.9),
    0 0 0 4px rgba(138, 101, 40, 0.25);
}

/* ---------- 响应式 ---------- */
@media (max-width: 1080px) and (min-width: 761px) {
  .hang-grid { column-count: 3; }
  .hang-grid.tidy { grid-template-columns: repeat(3, 1fr); }
}

@media (max-width: 760px) {
  .wall { padding: 22px 14px 28px; }
  .hang-grid { column-count: 2; column-gap: 12px; }
  .hang-grid.tidy { grid-template-columns: repeat(2, 1fr); gap: 20px 12px; }
  .piece { margin-bottom: 22px; }
  .plate { padding: 7px 9px 8px; }
  .plate-title { font-size: 12.5px; }
  .plate-row { font-size: 10px; gap: 4px; }
}

/* ---------- 降低动态 ---------- */
@media (prefers-reduced-motion: reduce) {
  .piece { animation: none; }
  .frame.skeleton { animation: none; }
  .piece:hover .frame { transform: none; }
}
</style>
