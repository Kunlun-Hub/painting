<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { openAuth } from '@/ui/authModal';
import { authState } from '@/state/auth';
import { api, HttpError, type GalleryItem } from '@/api/client';
import AbstractZoo from '@/components/AbstractZoo.vue';

/** 首页两个视图：抽象动物园（默认）/ 作品墙 */
const activeTab = ref<'zoo' | 'wall'>('zoo');

const router = useRouter();

const items = ref<GalleryItem[]>([]);
const loading = ref(true);
const error = ref('');
const sort = ref<'latest' | 'hot'>('latest');
const page = ref(1);
const total = ref(0);
const loadingMore = ref(false);

const isActive = computed(() => authState.user?.status === 'active');
const isGuest = computed(() => !authState.user);

// 卡片高度：同一张作品在不同位置展示不同比例，形成错落。
// 图片是 8:5，这里只做展示裁切，原图不改。
const RATIOS = ['ratio-45', 'ratio-32', 'ratio-square', 'ratio-34', 'ratio-32', 'ratio-45'];
function ratioFor(index: number): string {
  return RATIOS[index % RATIOS.length];
}

async function load(reset = true): Promise<void> {
  if (!isActive.value) {
    loading.value = false;
    return;
  }
  if (reset) {
    page.value = 1;
    loading.value = true;
  } else {
    loadingMore.value = true;
  }
  error.value = '';
  try {
    const res = await api.gallery({ page: page.value, size: 24, sort: sort.value });
    items.value = reset ? res.items : [...items.value, ...res.items];
    total.value = res.total;
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载失败';
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

watch([sort, () => authState.user?.status], () => void load());

// 首次切到作品墙时再加载，避免动物园页多做一次无用请求
watch(activeTab, (tab) => {
  if (tab === 'wall' && items.value.length === 0 && isActive.value) void load();
});

onMounted(() => {
  // 只有默认就在作品墙时才立即加载
  if (isActive.value && activeTab.value === 'wall') void load();
  else loading.value = false;
});

function openArtwork(id: number): void {
  void router.push(`/artwork/${id}`);
}

function fmtShort(ts: number): string {
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}
</script>

<template>
  <div class="home wrap">
    <!-- 标题区 -->
    <section class="hero-strip">
      <div>
        <h1>涂鸦艺术大师作品</h1>
        <p v-if="isActive" class="stat-mini">
          <span><b>{{ total }}</b>件作品</span>
          <span v-if="total === 0" class="hint">还没有作品，来做第一张</span>
        </p>
      </div>
      <div class="side">
        <button v-if="isActive" class="btn btn-primary" @click="router.push('/studio')">开始创作</button>
        <button v-else class="btn btn-primary" @click="openAuth('register')">申请注册</button>
      </div>
    </section>

    <!-- 访客提示 -->
    <div v-if="isGuest" class="guest-note">
      <span>🔒</span>
      <span class="grow">作品墙仅对通过审核的注册用户开放。上面的抽象动物园可以随便逛。</span>
      <button class="btn btn-sm" @click="openAuth('login')">登录</button>
    </div>
    <div v-else-if="authState.user?.status === 'pending'" class="guest-note pending">
      <span>⏳</span>
      <span class="grow">账号正在审核中，审核通过后即可浏览作品墙。你仍可先使用创作台。</span>
      <button class="btn btn-sm" @click="router.push('/studio')">去创作</button>
    </div>

    <!-- 页面切换：抽象动物园 / 作品墙 -->
    <nav class="view-tabs">
      <button :class="{ on: activeTab === 'zoo' }" @click="activeTab = 'zoo'">
        抽象动物园
      </button>
      <button :class="{ on: activeTab === 'wall' }" @click="activeTab = 'wall'">
        作品墙
        <span v-if="isActive && total" class="tab-count">{{ total }}</span>
      </button>
    </nav>

    <!-- 抽象动物园（公开，无需登录） -->
    <AbstractZoo v-if="activeTab === 'zoo'" />

    <!-- 作品墙 -->
    <template v-if="activeTab === 'wall'">
    <!-- 筛选 -->
    <div class="filter-bar">
      <button class="chip" :class="{ on: sort === 'latest' }" @click="sort = 'latest'">最新</button>
      <button class="chip" :class="{ on: sort === 'hot' }" @click="sort = 'hot'">最热</button>
    </div>

    <!-- 已登录且通过审核：真实作品 -->
    <template v-if="isActive">
      <div v-if="error" class="empty"><span class="big">⚠</span>{{ error }}</div>
      <div v-else-if="loading" class="masonry">
        <div v-for="n in 8" :key="n" class="card"><div class="skeleton" :class="ratioFor(n)"></div></div>
      </div>
      <div v-else-if="items.length === 0" class="empty">
        <span class="big">✎</span>
        <div>还没有已发布的作品</div>
        <button class="btn btn-primary btn-sm" @click="router.push('/studio')">去创作第一张</button>
      </div>
      <div v-else class="masonry">
        <div v-for="(item, index) in items" :key="item.id" class="card">
          <a class="art-card" @click="openArtwork(item.id)">
            <div class="frame" :class="ratioFor(index)">
              <img :src="`/api/artworks/${item.id}/image?thumb=1`" :alt="item.title" loading="lazy" />
            </div>
            <div class="meta">
              <h3>{{ item.title }}</h3>
              <RouterLink
                :to="`/u/${encodeURIComponent(item.author)}`"
                class="by"
                @click.stop
              >@{{ item.author }}</RouterLink>
            </div>
          </a>
        </div>
      </div>
    </template>

    <!-- 访客 / 待审核：固定骨架，不请求任何作品数据 -->
    <div v-else class="masonry locked">
      <div v-for="n in 8" :key="n" class="card">
        <div class="art-card">
          <div class="frame" :class="ratioFor(n)">
            <div class="placeholder-art"></div>
            <div class="locked-veil">
              <div class="lock-ico">🔒</div>
              <strong>仅注册用户可见</strong>
              <small>{{ authState.user ? '审核通过后可见' : '登录后查看' }}</small>
            </div>
          </div>
          <div class="meta placeholder-meta"><span class="bar"></span><span class="bar short"></span></div>
        </div>
      </div>
    </div>

    <div v-if="isActive && items.length < total" class="load-more">
      <button class="btn" :disabled="loadingMore" @click="page += 1; load(false)">
        {{ loadingMore ? '加载中…' : '加载更多' }}
      </button>
    </div>
    </template>
  </div>
</template>

<style scoped>
.home { padding-bottom: 70px; }

.hero-strip {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 30px 0 22px;
  flex-wrap: wrap;
}

.hero-strip h1 {
  font-size: 30px;
  font-weight: 900;
  letter-spacing: -0.02em;
  line-height: 1.15;
  background: linear-gradient(110deg, var(--gold), var(--accent) 48%, var(--accent2));
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.hero-strip .side { display: flex; align-items: center; gap: 16px; }

.stat-mini { display: flex; gap: 18px; color: var(--muted); font-size: 12.5px; margin-top: 6px; }
.stat-mini b { color: var(--ink); font-weight: 700; font-size: 15px; margin-right: 3px; }
.stat-mini .hint { color: var(--faint); }

.guest-note {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  margin-bottom: 24px;
  border: 1px solid rgba(216, 176, 106, 0.26);
  background: rgba(216, 176, 106, 0.06);
  border-radius: var(--radius);
  font-size: 13px;
  color: #e8d5a8;
}
.guest-note.pending { border-color: rgba(124, 92, 255, 0.3); background: rgba(124, 92, 255, 0.08); color: #cfc4ff; }
.guest-note .grow { flex: 1; }

/* 页面切换 Tab */
.view-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0 16px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 18px;
}

.view-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 16px;
  border: none;
  background: none;
  border-radius: 999px;
  color: var(--muted);
  font-size: 14px;
  font-family: inherit;
  transition: 0.18s;
}

.view-tabs button:hover { color: var(--ink); background: var(--glass); }
.view-tabs button.on {
  color: var(--ink);
  background: rgba(232, 115, 74, 0.14);
  box-shadow: inset 0 0 0 1px rgba(232, 115, 74, 0.32);
}

.tab-count {
  font-size: 11.5px;
  color: var(--muted);
  background: rgba(242, 239, 232, 0.08);
  padding: 1px 7px;
  border-radius: 999px;
}
.view-tabs button.on .tab-count { color: var(--ink-2); }

.filter-bar { display: flex; align-items: center; gap: 8px; padding-bottom: 20px; flex-wrap: wrap; }

.chip {
  height: 30px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  transition: 0.18s;
}
.chip:hover { color: var(--ink); border-color: var(--line-strong); }
.chip.on { color: var(--ink); background: rgba(242, 239, 232, 0.08); border-color: var(--line-strong); }

/* 瀑布流 */
.masonry { column-count: 4; column-gap: 18px; width: 100%; }
.masonry .card { break-inside: avoid; margin-bottom: 18px; width: 100%; }

.art-card {
  display: block;
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--bg-elev-2);
  border: 1px solid var(--line);
  cursor: pointer;
  transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), border-color 0.25s, box-shadow 0.25s;
}
.art-card:hover {
  transform: translateY(-3px);
  border-color: rgba(242, 239, 232, 0.2);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.55);
}

.frame { position: relative; overflow: hidden; background: #0e0c12; }
.frame img { width: 100%; height: 100%; object-fit: cover; display: block; }

.ratio-45 { aspect-ratio: 4 / 5; }
.ratio-32 { aspect-ratio: 3 / 2; }
.ratio-square { aspect-ratio: 1 / 1; }
.ratio-34 { aspect-ratio: 3 / 4; }

.meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 13px 12px;
}
.meta h3 { font-size: 13.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta .by {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
  flex: none;
  transition: color 0.18s;
}
.meta .by:hover { color: var(--accent); }

/* 锁态 */
.locked-veil {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(10, 9, 13, 0.62);
  color: var(--ink-2);
  text-align: center;
  padding: 16px;
}
.locked-veil .lock-ico { font-size: 22px; opacity: 0.85; }
.locked-veil strong { font-size: 13px; font-weight: 600; }
.locked-veil small { font-size: 11.5px; color: var(--muted); }

.placeholder-art {
  width: 100%;
  height: 100%;
  background:
    radial-gradient(circle at 30% 25%, rgba(232, 115, 74, 0.18), transparent 55%),
    radial-gradient(circle at 72% 68%, rgba(124, 92, 255, 0.16), transparent 58%),
    linear-gradient(140deg, #17131f, #0f0d14);
}

.placeholder-meta .bar {
  display: block;
  height: 9px;
  border-radius: 5px;
  background: rgba(242, 239, 232, 0.07);
  width: 62%;
}
.placeholder-meta .bar.short { width: 24%; }

.skeleton {
  width: 100%;
  border-radius: var(--radius);
  background: linear-gradient(100deg, #14121a 30%, #1c1925 50%, #14121a 70%);
  background-size: 300% 100%;
  animation: shimmer 1.6s infinite linear;
}
@keyframes shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}

.load-more { display: flex; justify-content: center; padding: 10px 0 30px; }

@media (max-width: 1080px) and (min-width: 761px) {
  .masonry { column-count: 3; }
}

@media (max-width: 760px) {
  .hero-strip { padding: 20px 0 16px; }
  .hero-strip h1 { font-size: 22px; }
  .masonry { column-count: 2 !important; column-gap: 12px; }
  .masonry .card { margin-bottom: 12px; }
}
</style>
