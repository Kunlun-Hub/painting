<script setup lang="ts">
import { useRouter } from 'vue-router';

const router = useRouter();
</script>

<template>
  <div class="wrap not-found">
    <div class="gate-panel">
      <span class="code">404</span>
      <h1>页面不存在</h1>
      <p>你访问的地址没有对应内容。</p>
      <button class="btn btn-primary" @click="router.push('/')">回到首页</button>
    </div>
  </div>
</template>

<style scoped>
.not-found { padding: 40px 0 80px; }
.code {
  display: block;
  font-family: var(--font-serif);
  font-size: 56px;
  line-height: 1;
  color: var(--gold);
  opacity: 0.6;
  margin-bottom: 14px;
}
</style>
