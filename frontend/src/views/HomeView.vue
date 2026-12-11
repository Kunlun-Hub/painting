<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { openAuth } from '@/ui/authModal';
import { authState } from '@/state/auth';
import { api, HttpError, type GalleryItem } from '@/api/client';
import AbstractZoo from '@/components/AbstractZoo.vue';
import GalleryWall from '@/components/GalleryWall.vue';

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

async function load(reset = true): Promise<void> {
  if (!isActive.value) {
    loading.value = false;
    return;
  }
  // 页码只在请求成功后推进：失败重试不会跳过一页
  const nextPage = reset ? 1 : page.value + 1;
  if (reset) {
    loading.value = true;
  } else {
    loadingMore.value = true;
  }
  error.value = '';
  try {
    const res = await api.gallery({ page: nextPage, size: 24, sort: sort.value });
    items.value = reset ? res.items : [...items.value, ...res.items];
    total.value = res.total;
    page.value = nextPage;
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
</script>

<template>
  <div class="home wrap">
    <!-- 标题区 -->
    <header class="page-head hero-strip">
      <div>
        <span class="eyebrow">AND888 · 展览</span>
        <h1>涂鸦艺术大师作品</h1>
        <p v-if="isActive" class="stat-mini">
          <span><b>{{ total }}</b>件作品</span>
          <span v-if="total === 0" class="hint">还没有作品</span>
        </p>
      </div>
      <div class="side">
        <button v-if="isActive" class="btn" @click="router.push('/hall')">3D 展厅</button>
        <button v-if="isActive" class="btn btn-primary" @click="router.push('/studio')">开始创作</button>
        <button v-else class="btn btn-primary" @click="openAuth('register')">申请注册</button>
      </div>
    </header>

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
    <section v-if="activeTab === 'wall'" class="exhibition">
      <div v-if="authState.user?.status === 'pending'" class="guest-note">
        <span class="grow">账号正在审核中，通过后即可浏览作品墙。</span>
        <button class="btn btn-sm" @click="router.push('/studio')">去创作</button>
      </div>

      <header class="ex-mast">
        <div>
          <span class="eyebrow">Exhibition · 本厅陈列</span>
          <span class="ex-sub">
            <template v-if="isActive">共 {{ total }} 件藏品 · 皆为作者原作</template>
            <template v-else>凭邀请入内观展</template>
          </span>
        </div>
        <div v-if="isActive" class="ex-sort" role="group" aria-label="陈列顺序">
          <button :class="{ on: sort === 'latest' }" @click="sort = 'latest'">最新入藏</button>
          <button :class="{ on: sort === 'hot' }" @click="sort = 'hot'">最受欢迎</button>
        </div>
      </header>

      <GalleryWall
        :items="items"
        :loading="loading"
        :error="error"
        :locked="!isActive"
        empty-text="本厅还没有已发布的作品。画一张，让它挂上墙。"
        @open="openArtwork"
      >
        <template #empty-action>
          <button class="btn btn-primary btn-sm" @click="router.push('/studio')">去创作第一张</button>
        </template>
      </GalleryWall>

      <div v-if="isActive && items.length < total" class="load-wrap">
        <button class="btn" :disabled="loadingMore" @click="load(false)">
          {{ loadingMore ? '正在取藏…' : '查看更多藏品' }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home { padding-bottom: 70px; }

.hero-strip { padding-bottom: 20px; }
.hero-strip h1 {
  font-size: 30px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.15;
  margin-top: 8px;
  background: linear-gradient(110deg, var(--gold), var(--accent) 48%, var(--accent2));
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.stat-mini { display: flex; gap: 18px; color: var(--muted); font-size: 12.5px; margin-top: 6px; }
.stat-mini b { color: var(--ink); font-weight: 700; font-size: 15px; margin-right: 3px; }
.stat-mini .hint { color: var(--faint); }

.guest-note {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  margin-bottom: 24px;
  border: 1px solid var(--line);
  background: var(--panel-soft);
  border-radius: var(--radius);
  font-size: 13px;
  color: var(--muted);
}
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
  padding: 0 15px;
  border: none;
  background: none;
  border-radius: 8px;
  color: var(--muted);
  font-size: 14px;
  font-family: inherit;
  transition: 0.18s;
}

.view-tabs button:hover { color: var(--ink); background: var(--glass); }
.view-tabs button.on {
  color: var(--ink);
  background: rgba(232, 115, 74, 0.12);
  box-shadow: inset 0 0 0 1px rgba(232, 115, 74, 0.28);
}

.tab-count {
  font-size: 11.5px;
  color: var(--muted);
  background: var(--chip-bg);
  padding: 1px 7px;
  border-radius: 999px;
}
.view-tabs button.on .tab-count { color: var(--ink-2); }

/* ---------- 展厅标牌 / 排序 ---------- */
.exhibition { margin-top: 2px; }

.ex-mast {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 2px 2px 15px;
}

.ex-sub {
  display: block;
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--muted);
  letter-spacing: 0.02em;
}

.ex-sort { display: flex; gap: 8px; }

.ex-sort button {
  height: 32px;
  padding: 0 15px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-family: inherit;
  font-size: 12.5px;
  letter-spacing: 0.04em;
  transition: 0.18s;
}
.ex-sort button:hover { color: var(--ink); border-color: var(--line-strong); }
.ex-sort button.on {
  color: var(--ink);
  background: var(--chip-bg);
  border-color: var(--line-strong);
}

.load-wrap { display: flex; justify-content: center; padding: 26px 0 4px; }

@media (max-width: 760px) {
  .hero-strip h1 { font-size: 23px; }
  .ex-sort button { height: 30px; padding: 0 12px; font-size: 12px; }
}
</style>
