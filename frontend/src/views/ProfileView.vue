<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError, type GalleryItem } from '@/api/client';
import { authState } from '@/state/auth';
import { openAuth } from '@/ui/authModal';

const route = useRoute();
const router = useRouter();

const nickname = computed(() => String(route.params.nickname ?? ''));

interface Profile {
  nickname: string;
  is_self: boolean;
  artwork_count: number;
  like_count: number;
  favorite_count: number;
}

const profile = ref<Profile | null>(null);
const items = ref<GalleryItem[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(true);
const loadingMore = ref(false);
const error = ref('');
const errorCode = ref('');

const isGuest = computed(() => !authState.user);
const pending = computed(() => authState.user?.status === 'pending');
const gate = computed(() => {
  if (!authState.user) return 'guest';
  if (authState.user.status !== 'active') return 'pending';
  return 'ok';
});

const RATIOS = ['ratio-45', 'ratio-32', 'ratio-square', 'ratio-34', 'ratio-32', 'ratio-45'];
function ratioFor(index: number): string {
  return RATIOS[index % RATIOS.length];
}

async function load(reset = true): Promise<void> {
  if (gate.value !== 'ok') {
    loading.value = false;
    return;
  }
  if (reset) {
    page.value = 1;
    loading.value = true;
    error.value = '';
    errorCode.value = '';
  } else {
    loadingMore.value = true;
  }

  try {
    const res = await api.profile(nickname.value, { page: page.value, size: 24 });
    profile.value = res.profile;
    items.value = reset ? res.items : [...items.value, ...res.items];
    total.value = res.total;
  } catch (err) {
    if (err instanceof HttpError) {
      error.value = err.message;
      errorCode.value = err.code;
    } else {
      error.value = '加载失败';
    }
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

watch(nickname, () => void load());
onMounted(() => void load());

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}
</script>

<template>
  <div class="wrap profile-view">
    <!-- 未登录 -->
    <div v-if="gate === 'guest'" class="panel">
      <div class="ico">🔒</div>
      <h1>需要登录后查看</h1>
      <p class="muted">用户主页与作品仅对通过审核的注册用户开放。</p>
      <button class="btn btn-primary" @click="openAuth('login')">登录</button>
    </div>

    <!-- 待审核 -->
    <div v-else-if="gate === 'pending'" class="panel">
      <div class="ico">⏳</div>
      <h1>账号正在审核中</h1>
      <p class="muted">管理员通过后即可查看其他用户的主页。</p>
    </div>

    <div v-else-if="loading" class="panel"><p class="muted">加载中…</p></div>

    <div v-else-if="error" class="panel">
      <h1>无法打开该主页</h1>
      <p class="muted">{{ errorCode === 'NOT_FOUND' ? '用户不存在或未通过审核。' : error }}</p>
    </div>

    <template v-else-if="profile">
      <!-- 头部 -->
      <header class="profile-head">
        <div class="avatar-lg"></div>
        <div class="head-info">
          <h1>
            {{ profile.nickname }}
            <span v-if="profile.is_self" class="self-tag">我自己</span>
          </h1>
          <div class="stats">
            <span><b>{{ profile.artwork_count }}</b>作品</span>
            <span><b>{{ profile.like_count }}</b>获赞</span>
            <span><b>{{ profile.favorite_count }}</b>被收藏</span>
          </div>
        </div>
        <div class="head-actions">
          <button v-if="profile.is_self" class="btn btn-sm" @click="router.push('/mine')">我的作品</button>
          <button v-if="profile.is_self" class="btn btn-sm btn-primary" @click="router.push('/studio')">再画一幅</button>
        </div>
      </header>

      <!-- 作品墙 -->
      <div v-if="items.length === 0" class="empty">
        <span class="big">✎</span>
        <div>{{ profile.is_self ? '你还没有发布作品' : '这位作者还没有发布作品' }}</div>
        <button v-if="profile.is_self" class="btn btn-primary btn-sm" @click="router.push('/studio')">
          去创作
        </button>
      </div>

      <div v-else class="masonry">
        <div v-for="(item, index) in items" :key="item.id" class="card">
          <a class="art-card" @click="router.push(`/artwork/${item.id}`)">
            <div class="frame" :class="ratioFor(index)">
              <img :src="`/api/artworks/${item.id}/image?thumb=1`" :alt="item.title" loading="lazy" />
            </div>
            <div class="meta">
              <h3>{{ item.title }}</h3>
              <span class="meta-right">♥ {{ item.like_count }}</span>
            </div>
          </a>
        </div>
      </div>

      <div v-if="items.length < total" class="load-more">
        <button class="btn" :disabled="loadingMore" @click="page += 1; load(false)">
          {{ loadingMore ? '加载中…' : '加载更多' }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.profile-view { padding-bottom: 70px; min-height: 60vh; }

.panel {
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: rgba(242, 239, 232, 0.02);
  padding: 44px 32px;
  text-align: center;
  margin-top: 30px;
}
.panel .ico { font-size: 38px; margin-bottom: 12px; }
.panel h1 { font-size: 22px; margin-bottom: 8px; }
.panel .muted { color: var(--muted); font-size: 14px; margin-bottom: 20px; }

/* 头部 */
.profile-head {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 30px 0 24px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 22px;
  flex-wrap: wrap;
}

.avatar-lg {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  flex: none;
  background: linear-gradient(135deg, var(--accent2), var(--accent));
  box-shadow: 0 8px 24px rgba(124, 92, 255, 0.25);
}

.head-info { flex: 1; min-width: 0; }

.head-info h1 {
  font-size: 24px;
  font-weight: 900;
  letter-spacing: -0.01em;
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}

.self-tag {
  font-size: 11px;
  font-weight: 600;
  color: var(--gold);
  border: 1px solid rgba(216, 176, 106, 0.35);
  background: rgba(216, 176, 106, 0.08);
  padding: 2px 8px;
  border-radius: 999px;
}

.stats { display: flex; gap: 20px; color: var(--muted); font-size: 13px; }
.stats b { color: var(--ink); font-weight: 700; font-size: 15px; margin-right: 3px; }

.head-actions { display: flex; gap: 8px; }

/* 瀑布流 */
.masonry { column-count: 4; column-gap: 18px; }
.masonry .card { break-inside: avoid; margin-bottom: 18px; }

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
.meta-right { font-size: 12px; color: var(--muted); flex: none; }

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 80px 20px;
  border: 1px dashed var(--line);
  border-radius: var(--radius-lg);
  color: var(--muted);
  text-align: center;
}
.empty .big { font-size: 34px; opacity: 0.5; }

.load-more { display: flex; justify-content: center; padding: 16px 0; }

@media (max-width: 1080px) and (min-width: 761px) {
  .masonry { column-count: 3; }
}

@media (max-width: 760px) {
  .profile-head { padding: 20px 0 18px; gap: 14px; }
  .avatar-lg { width: 52px; height: 52px; }
  .head-info h1 { font-size: 20px; }
  .stats { gap: 14px; font-size: 12.5px; }
  .masonry { column-count: 2 !important; column-gap: 12px; }
  .masonry .card { margin-bottom: 12px; }
}
</style>
