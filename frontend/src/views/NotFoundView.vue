<script setup lang="ts">
import { useRouter } from 'vue-router';

const router = useRouter();
</script>

<template>
  <div class="wrap view">
    <div class="panel">
      <div class="code">404</div>
      <h1>页面不存在</h1>
      <p class="muted">你访问的地址没有对应内容。</p>
      <button class="btn btn-primary" @click="router.push('/')">回到首页</button>
    </div>
  </div>
</template>

<style scoped>
.view {
  padding: 90px 0;
}

.panel {
  max-width: 460px;
  margin: 0 auto;
  text-align: center;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.025);
  padding: 40px 32px;
}

.code {
  font-size: 64px;
  font-weight: 900;
  line-height: 1;
  background: linear-gradient(112deg, #f9d9a0, #e8734a 55%, #7c5cff);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  margin-bottom: 14px;
}

h1 {
  font-size: 24px;
  margin-bottom: 8px;
}

.muted {
  color: var(--muted);
  font-size: 13px;
  margin-bottom: 22px;
}
</style>
