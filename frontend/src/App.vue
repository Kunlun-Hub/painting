<script setup lang="ts">
import { onMounted } from 'vue';
import { RouterView } from 'vue-router';
import SiteHeader from '@/components/SiteHeader.vue';
import SiteFooter from '@/components/SiteFooter.vue';
import ToastHost from '@/components/ToastHost.vue';
import AuthModal from '@/components/AuthModal.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import { api } from '@/api/client';
import { siteState } from '@/ui/siteState';
import { refreshMe } from '@/state/auth';

const boot = (async () => {
  const [healthResult] = await Promise.allSettled([api.health(), refreshMe()]);
  if (healthResult.status === 'fulfilled') {
    siteState.health = healthResult.value.db === 'up' ? 'up' : 'down';
  } else {
    siteState.health = 'down';
    console.warn('健康检查失败', healthResult.reason);
  }
})();

onMounted(() => {
  void boot;
});
</script>

<template>
  <RouterView v-slot="{ Component, route }">
    <!-- 创作台使用独立全屏布局 -->
    <template v-if="route.meta.fullscreen">
      <component :is="Component" />
    </template>
    <template v-else>
      <SiteHeader />
      <main class="app-main">
        <component :is="Component" />
      </main>
      <SiteFooter />
    </template>
  </RouterView>

  <AuthModal />
  <ConfirmDialog />
  <ToastHost />
</template>

<style scoped>
.app-main {
  min-height: calc(100vh - var(--nav-h) - 110px);
  position: relative;
  z-index: 2;
}
</style>
