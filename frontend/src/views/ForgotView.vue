<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';
import AuthShell from '@/components/AuthShell.vue';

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
  <AuthShell title="找回密码" subtitle="输入注册邮箱，我们会发送 6 位验证码。">
    <div class="field">
      <label>邮箱</label>
      <input v-model="email" type="email" placeholder="you@example.com" @keyup.enter="submit" />
    </div>

    <p v-if="error" class="alert error">{{ error }}</p>
    <p v-if="sent" class="alert ok">如果该邮箱已注册，验证码已发送。</p>

    <button class="btn btn-primary full" :disabled="busy" @click="submit">
      {{ busy ? '发送中…' : '发送验证码' }}
    </button>

    <div class="auth-switch"><RouterLink to="/login">返回登录</RouterLink></div>
  </AuthShell>
</template>
