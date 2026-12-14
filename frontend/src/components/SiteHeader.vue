<script setup lang="ts">
import { RouterLink, useRouter } from 'vue-router';
import { authState, logout, isAdmin } from '@/state/auth';
import { openAuth } from '@/ui/authModal';
import { toast } from '@/ui/toast';
import AppIcon from '@/components/AppIcon.vue';
import ThemeToggle from '@/components/ThemeToggle.vue';

defineProps<{ booting?: boolean }>();

const router = useRouter();

async function handleLogout(): Promise<void> {
  await logout();
  toast('已退出登录');
  void router.push('/');
}
</script>

<template>
  <header class="topbar">
    <RouterLink to="/" class="brand">
      <span class="mark"></span>
      <span class="names">
        <span class="main">AND888</span>
        <span class="sub">俺得画花花</span>
      </span>
    </RouterLink>

    <nav class="nav">
      <RouterLink to="/" exact-active-class="on">作品</RouterLink>
      <RouterLink to="/town" active-class="on">2D 街区</RouterLink>
      <RouterLink to="/studio" active-class="on">创作</RouterLink>
      <RouterLink v-if="authState.user?.status === 'active'" to="/hall" active-class="on">展厅</RouterLink>
      <RouterLink v-if="authState.user" to="/mine" active-class="on">我的</RouterLink>
    </nav>

    <div class="nav-right">
      <ThemeToggle />
      <template v-if="booting">
        <span class="muted-sm">…</span>
      </template>
      <template v-else-if="authState.user">
        <RouterLink
          :to="`/u/${encodeURIComponent(authState.user.nickname)}`"
          class="who hide-sm"
          title="我的主页"
        >{{ authState.user.nickname }}</RouterLink>
        <RouterLink to="/mine" class="btn btn-sm hide-sm">我的作品</RouterLink>
        <RouterLink v-if="isAdmin()" to="/admin" class="btn btn-sm hide-sm">后台</RouterLink>
        <button class="btn btn-sm" @click="handleLogout">退出</button>
      </template>
      <template v-else>
        <button class="btn btn-sm" @click="openAuth('login')">登录</button>
        <button class="btn btn-sm btn-primary" @click="openAuth('register')">申请注册</button>
      </template>
    </div>
  </header>

  <nav class="mobile-tabbar">
    <RouterLink to="/" exact-active-class="on"><AppIcon name="grid" :size="17" />作品</RouterLink>
    <RouterLink to="/town" active-class="on"><AppIcon name="map" :size="17" />2D 街区</RouterLink>
    <RouterLink to="/studio" active-class="on"><AppIcon name="pen" :size="17" />创作</RouterLink>
    <RouterLink v-if="authState.user" to="/mine" active-class="on"><AppIcon name="user" :size="17" />我的</RouterLink>
    <a v-else @click="openAuth('login')"><AppIcon name="user" :size="17" />我的</a>
  </nav>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 60;
  height: var(--nav-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 0 28px;
  background: var(--topbar-bg);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  white-space: nowrap;
}

.brand .mark {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: linear-gradient(135deg, var(--accent), var(--accent2));
  box-shadow: 0 0 16px rgba(232, 115, 74, 0.3);
  flex: none;
}

.brand .names { display: flex; align-items: baseline; gap: 8px; }
.brand .names .main { font-size: 15px; font-weight: 900; letter-spacing: 0.02em; }
.brand .names .sub { font-size: 11.5px; color: var(--gold); letter-spacing: 0.16em; font-weight: 600; opacity: 0.9; }

.nav { display: flex; align-items: center; gap: 4px; }
.nav a {
  padding: 7px 14px;
  border-radius: 8px;
  font-size: 14px;
  color: var(--muted);
  transition: 0.18s;
}
.nav a:hover { color: var(--ink); background: var(--glass); }
.nav a.on { color: var(--ink); background: var(--chip-bg); }

.nav-right { display: flex; align-items: center; gap: 10px; }
.who {
  font-size: 13px;
  color: var(--ink-2);
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.18s;
}
.who:hover { color: var(--accent); }
.muted-sm { color: var(--muted); font-size: 13px; }

@media (max-width: 760px) {
  .topbar { padding: 0 16px; gap: 10px; }
  .nav { display: none; }
  .brand .names .sub { display: none; }
  .hide-sm { display: none !important; }
  .nav-right .btn { height: 32px; padding: 0 13px; font-size: 12.5px; }
}
</style>
