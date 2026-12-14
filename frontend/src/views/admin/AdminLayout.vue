<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { authState, logout } from '@/state/auth';
import { api } from '@/api/client';
import { toast } from '@/ui/toast';
import '@/styles/admin.css';

const router = useRouter();
const route = useRoute();
const pending = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

const links = [
  { to: '/admin', label: '概览', exact: true },
  { to: '/admin/review', label: '待审核' },
  { to: '/admin/users', label: '用户' },
  { to: '/admin/artworks', label: '作品' },
  { to: '/admin/town', label: '2D 街区' },
  { to: '/admin/logs', label: '日志' },
];

async function pollStats(): Promise<void> {
  try {
    const res = await api.admin.stats();
    pending.value = res.pending;
  } catch {
    // 轮询失败静默，避免打扰
  }
}

async function handleLogout(): Promise<void> {
  await logout();
  toast('已退出');
  void router.push('/admin/login');
}

onMounted(() => {
  void pollStats();
  // 每 60 秒刷新待审核角标（需求）
  timer = setInterval(pollStats, 60_000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

// 进入审核页后也刷新一次，审核动作后数字更及时
watch(
  () => route.path,
  (path) => {
    if (path === '/admin/review') void pollStats();
  },
);
</script>

<template>
  <div class="wrap admin-layout">
    <aside class="admin-side">
      <div class="side-brand">
        <span class="side-mark" aria-hidden="true"></span>
        <div class="side-word"><b>AND888</b><small>ADMIN</small></div>
      </div>
      <RouterLink v-for="link in links" :key="link.to" :to="link.to" class="side-link">
        {{ link.label }}
        <span
          v-if="link.to === '/admin/review' && pending > 0"
          class="badge"
          :title="`${pending} 个待审核`"
        >
          {{ pending > 99 ? '99+' : pending }}
        </span>
      </RouterLink>
      <div class="side-foot">
        <div class="who">{{ authState.user?.nickname ?? '管理员' }}</div>
        <button class="btn btn-sm btn-ghost" @click="handleLogout">退出</button>
      </div>
    </aside>

    <section class="admin-main">
      <RouterView />
    </section>
  </div>
</template>

<style scoped>
.admin-layout {
  display: grid;
  grid-template-columns: 190px 1fr;
  gap: 22px;
  padding: 28px 0 60px;
  align-items: start;
}

.admin-side {
  position: sticky;
  top: 84px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 16px;
  background: var(--panel-soft);
}

.side-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 2px 10px 12px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--line);
}

.side-mark {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  flex: none;
  background: linear-gradient(135deg, var(--accent), #c94f2b 60%, var(--accent2));
}

.side-word b {
  display: block;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.02em;
  line-height: 1.2;
}

.side-word small {
  display: block;
  font-size: 9px;
  letter-spacing: 0.22em;
  color: var(--faint);
  margin-top: 1px;
}

.side-link {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 14px;
  transition: 0.2s;
}

.side-link:hover {
  color: var(--ink);
  background: var(--hover-bg);
}

.side-link.router-link-exact-active {
  color: var(--ink);
  background: rgba(232, 115, 74, 0.14);
  border: 1px solid rgba(232, 115, 74, 0.3);
}

.badge {
  margin-left: auto;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: #e0453a;
  color: #fff;
  font-size: 11px;
  line-height: 18px;
  text-align: center;
  font-weight: 700;
}

.side-foot {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.who {
  font-size: 13px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-main {
  min-width: 0;
}
</style>
