<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';
import { setUser } from '@/state/auth';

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
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password.value)) {
    error.value = '密码至少 8 位，且需同时包含字母和数字';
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
  <div class="wrap view">
    <div class="panel">
      <h1>重置密码</h1>
      <p class="muted">输入邮箱收到的验证码并设置新密码。成功后所有旧会话会立即失效。</p>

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

      <p v-if="error" class="error">{{ error }}</p>

      <button class="btn btn-primary full" :disabled="busy" @click="submit">
        {{ busy ? '提交中…' : '重置密码' }}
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
  max-width: 440px;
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
.full {
  width: 100%;
}
.switch {
  text-align: center;
  font-size: 13px;
  margin-top: 16px;
}
</style>
