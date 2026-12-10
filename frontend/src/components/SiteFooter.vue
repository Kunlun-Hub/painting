<script setup lang="ts">
const now = new Date().getFullYear();
</script>

<template>
  <footer class="site-footer wrap">
    <span>AND888 俺得画花花 · {{ now }}</span>
    <a
      class="icp"
      href="https://beian.miit.gov.cn/"
      target="_blank"
      rel="noopener noreferrer"
    >浙ICP备2026063684号</a>
  </footer>
</template>

<style scoped>
.site-footer {
  border-top: 1px solid var(--line);
  padding: 26px 28px 34px;
  color: var(--faint);
  font-size: 12.5px;
  display: flex;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
  position: relative;
  z-index: 2;
}

.icp {
  color: var(--faint);
  transition: color 0.18s;
}

.icp:hover {
  color: var(--muted);
}

@media (max-width: 760px) {
  .site-footer { padding: 22px 16px 74px; }
}
</style>
