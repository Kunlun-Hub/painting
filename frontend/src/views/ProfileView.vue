<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError, type GalleryItem } from '@/api/client';
import { authState } from '@/state/auth';
import { openAuth } from '@/ui/authModal';
import AppIcon from '@/components/AppIcon.vue';
import GalleryWall from '@/components/GalleryWall.vue';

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

const gate = computed(() => {
  if (!authState.user) return 'guest';
  if (authState.user.status !== 'active') return 'pending';
  return 'ok';
});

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
</script>

<template>
  <div class="wrap profile-view">
    <!-- 未登录 -->
    <div v-if="gate === 'guest'" class="gate-panel">
      <span class="gate-icon"><AppIcon name="lock" :size="20" /></span>
      <h1>需要登录后查看</h1>
      <p>用户主页与作品仅对通过审核的注册用户开放。</p>
      <button class="btn btn-primary" @click="openAuth('login')">登录</button>
    </div>

    <!-- 待审核 -->
    <div v-else-if="gate === 'pending'" class="gate-panel">
      <span class="gate-icon"><AppIcon name="clock" :size="20" /></span>
      <h1>账号正在审核中</h1>
      <p>管理员通过后即可查看其他用户的主页。</p>
    </div>

    <div v-else-if="loading" class="gate-panel"><p class="muted">加载中…</p></div>

    <div v-else-if="error" class="gate-panel">
      <h1>无法打开该主页</h1>
      <p>{{ errorCode === 'NOT_FOUND' ? '用户不存在或未通过审核。' : error }}</p>
    </div>

    <template v-else-if="profile">
      <header class="page-head profile-head">
        <div class="profile-id">
          <span class="avatar-lg">{{ profile.nickname.slice(0, 1) }}</span>
          <div class="head-info">
            <span class="eyebrow">创作者</span>
            <h1>
              {{ profile.nickname }}
              <span v-if="profile.is_self" class="pill self-tag">我自己</span>
            </h1>
            <div class="stats">
              <span><b>{{ profile.artwork_count }}</b>作品</span>
              <span><b>{{ profile.like_count }}</b>获赞</span>
              <span><b>{{ profile.favorite_count }}</b>被收藏</span>
            </div>
          </div>
        </div>
        <div class="side">
          <button v-if="profile.is_self" class="btn btn-sm" @click="router.push('/mine')">我的作品</button>
          <button v-if="profile.is_self" class="btn btn-sm btn-primary" @click="router.push('/studio')">再画一幅</button>
        </div>
      </header>

      <GalleryWall
        :items="items"
        :loading="loading"
        :error="error"
        :empty-title="profile.is_self ? '你还没有发布作品' : '这位作者还没有发布作品'"
        @open="(id) => router.push(`/artwork/${id}`)"
      >
        <template #empty-action>
          <button v-if="profile.is_self" class="btn btn-primary btn-sm" @click="router.push('/studio')">
            去创作
          </button>
        </template>
      </GalleryWall>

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

.profile-head { align-items: center; }
.profile-id { display: flex; align-items: center; gap: 18px; }

.avatar-lg {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  flex: none;
  background: linear-gradient(135deg, var(--accent2), var(--accent));
  box-shadow: 0 8px 24px rgba(232, 115, 74, 0.18);
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 24px;
  font-weight: 700;
  font-family: var(--font-serif);
}

.head-info { min-width: 0; }
.head-info h1 {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.01em;
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 6px 0 6px;
}
.self-tag { color: var(--gold); border-color: rgba(201, 168, 106, 0.35); background: rgba(201, 168, 106, 0.08); }

.stats { display: flex; gap: 20px; color: var(--muted); font-size: 13px; }
.stats b { color: var(--ink); font-weight: 700; font-size: 15px; margin-right: 3px; }

.load-more { display: flex; justify-content: center; padding: 16px 0; }

@media (max-width: 760px) {
  .profile-head { padding: 22px 0 16px; gap: 14px; }
  .avatar-lg { width: 52px; height: 52px; }
  .head-info h1 { font-size: 21px; }
  .stats { gap: 14px; font-size: 12.5px; }
}
</style>
