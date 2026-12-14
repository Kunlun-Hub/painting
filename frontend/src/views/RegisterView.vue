<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';
import AuthShell from '@/components/AuthShell.vue';

const router = useRouter();
const nickname = ref('');
const email = ref('');
const password = ref('');
const password2 = ref('');
const busy = ref(false);
const error = ref('');

async function submit(): Promise<void> {
  const nick = nickname.value.trim();
  if (nick.length < 2 || nick.length > 20) {
    error.value = '昵称需 2-20 个字符';
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) {
    error.value = '邮箱格式不正确';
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
    const res = await api.register({
      email: email.value.trim(),
      nickname: nick,
      password: password.value,
    });
    toast(res.message || '申请已提交，请等待审核');
    void router.push('/login');
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '网络异常，请稍后再试';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell title="申请注册" subtitle="提交后需管理员审核，通过即可浏览与发布。">
    <div class="field">
      <label>昵称</label>
      <input v-model="nickname" type="text" placeholder="2-20 个字符，展示在作品署名处" autocomplete="off" />
    </div>
    <div class="field">
      <label>邮箱</label>
      <input v-model="email" type="email" placeholder="you@example.com" autocomplete="off" />
    </div>
    <div class="field">
      <label>密码</label>
      <input v-model="password" type="password" placeholder="至少 8 位，含字母与数字" autocomplete="new-password" />
    </div>
    <div class="field">
      <label>确认密码</label>
      <input v-model="password2" type="password" placeholder="再次输入密码" autocomplete="new-password" @keyup.enter="submit" />
    </div>

    <p v-if="error" class="alert error">{{ error }}</p>

    <button class="btn btn-primary full" :disabled="busy" @click="submit">
      {{ busy ? '提交中…' : '提交注册申请' }}
    </button>

    <div class="auth-switch">已有账号？<RouterLink to="/login">直接登录</RouterLink></div>
  </AuthShell>
</template>
