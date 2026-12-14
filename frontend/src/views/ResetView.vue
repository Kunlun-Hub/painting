<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';
import { setUser } from '@/state/auth';
import AuthShell from '@/components/AuthShell.vue';

const route = useRoute();
const router = useRouter();
const email = ref(typeof route.query.email === 'string' ? route.query.email : '');
const code = ref('');
const password = ref('');
const password2 = ref('');
const busy = ref(false);
const error = ref('');

async function submit(): Promise<void> {
  if (!/^\d{6}$/.test(code.value.trim())) {
    error.value = '请输入 6 位数字验证码';
    return;
  }
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/.test(password.value)) {
    error.value = '密码需 8-128 位，且需同时包含字母和数字';
    return;
  }
  if (password.value !== password2.value) {
    error.value = '两次输入的密码不一致';
    return;
  }

  busy.value = true;
  error.value = '';
  try {
    const res = await api.reset({
      email: email.value.trim(),
      code: code.value.trim(),
      password: password.value,
    });
    setUser(null);
    toast(res.message);
    void router.push('/login');
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '网络异常，请稍后再试';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell title="重置密码" subtitle="输入邮箱收到的验证码，并设置新密码。">
    <div class="field">
      <label>邮箱</label>
      <input v-model="email" type="email" placeholder="you@example.com" />
    </div>
    <div class="field">
      <label>验证码</label>
      <input v-model="code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位数字" />
    </div>
    <div class="field">
      <label>新密码</label>
      <input v-model="password" type="password" placeholder="至少 8 位，含字母与数字" />
    </div>
    <div class="field">
      <label>确认新密码</label>
      <input v-model="password2" type="password" placeholder="再次输入新密码" @keyup.enter="submit" />
    </div>

    <p v-if="error" class="alert error">{{ error }}</p>

    <button class="btn btn-primary full" :disabled="busy" @click="submit">
      {{ busy ? '提交中…' : '重置密码' }}
    </button>

    <div class="auth-switch"><RouterLink to="/login">返回登录</RouterLink></div>
  </AuthShell>
</template>
