<script setup lang="ts">
/** 所有账户类页面共用的版式：统一标题层级、留白与容器宽度。 */
withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    eyebrow?: string;
  }>(),
  { subtitle: '', eyebrow: 'AND888 · 账户' },
);
</script>

<template>
  <div class="wrap auth-view">
    <section class="auth-panel">
      <header class="auth-head">
        <span class="eyebrow">{{ eyebrow }}</span>
        <h1>{{ title }}</h1>
        <p v-if="subtitle" class="auth-sub">{{ subtitle }}</p>
      </header>
      <slot />
    </section>
  </div>
</template>

<style scoped>
.auth-view {
  display: flex;
  justify-content: center;
  padding: 72px 28px 84px;
}

.auth-panel {
  width: 100%;
  max-width: 420px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--panel);
  padding: 34px 32px 30px;
  box-shadow: 0 28px 70px -40px var(--shadow);
}

.auth-head { margin-bottom: 24px; }

.auth-head h1 {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.01em;
  margin-top: 8px;
}

.auth-sub {
  margin-top: 6px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.6;
}

@media (max-width: 760px) {
  .auth-view { padding: 36px 16px 72px; }
  .auth-panel { padding: 26px 20px 24px; }
}
</style>
