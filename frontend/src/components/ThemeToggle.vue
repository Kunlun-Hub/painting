<script setup lang="ts">
import AppIcon from '@/components/AppIcon.vue';
import { theme, toggleTheme } from '@/ui/theme';

const label = (): string => (theme.value === 'dark' ? '切换至亮色模式' : '切换至暗色模式');
</script>

<template>
  <button class="theme-toggle" type="button" :title="label()" :aria-label="label()" @click="toggleTheme">
    <AppIcon :name="theme === 'dark' ? 'sun' : 'moon'" :size="17" />
  </button>
</template>

<style scoped>
.theme-toggle {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: transparent;
  color: var(--muted);
  transition: color 0.18s, background 0.18s, border-color 0.18s;
}

.theme-toggle:hover {
  color: var(--ink);
  background: var(--glass);
  border-color: var(--line-strong);
}

@media (max-width: 760px) {
  .theme-toggle { width: 32px; height: 32px; }
}
</style>
