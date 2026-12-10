<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';

const router = useRouter();
const email = ref('');
const busy = ref(false);
const sent = ref(false);
const error = ref('');

async function submit(): Promise<void> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) {
    error.value = '邮箱格式不正确';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const res = await api.forgot(email.value.trim());
    sent.value = true;
    toast(res.message);
    void router.push({ path: '/reset', query: { email: email.value.trim() } });
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '网络异常，请稍后再试';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wrap view">
    <div class="panel">
      <h1>找回密码</h1>
      <p class="muted">输入注册邮箱，我们会发送 6 位验证码（10 分钟内有效）。</p>

      <div class="field">
        <label>邮箱</label>
        <input v-model="email" type="email" placeholder="you@example.com" @keyup.enter="submit" />
      </div>

      <p v-if="error" class="error">{{ error }}</p>
      <p v-if="sent" class="ok">如果该邮箱已注册，验证码已发送。</p>

      <button class="btn btn-primary full" :disabled="busy" @click="submit">
        {{ busy ? '发送中…' : '发送验证码' }}
      </button>

      <div class="switch"><RouterLink to="/login">返回登录</RouterLink></div>
    </div>
  </div>
</template>

<style scoped>
.view {
  padding: 64px 0;
}
.panel {
  max-width: 420px;
  margin: 0 auto;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.025);
  padding: 32px;
}
h1 {
  font-size: 26px;
  margin-bottom: 8px;
}
.muted {
  color: var(--muted);
  font-size: 13px;
  margin-bottom: 20px;
}
.error {
  font-size: 13px;
  color: #ff9b8a;
  background: rgba(232, 115, 74, 0.1);
  border: 1px solid rgba(232, 115, 74, 0.3);
  border-radius: 10px;
  padding: 9px 12px;
  margin-bottom: 14px;
}
.ok {
  font-size: 13px;
  color: #a8e9c6;
  background: rgba(77, 208, 138, 0.08);
  border: 1px solid rgba(77, 208, 138, 0.3);
  border-radius: 10px;
  padding: 9px 12px;
  margin-bottom: 14px;
}
.full {
  width: 100%;
}
.switch {
  text-align: center;
  font-size: 13px;
  margin-top: 16px;
}
</style>
