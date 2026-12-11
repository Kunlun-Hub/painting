<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { setUser } from '@/state/auth';
import { toast } from '@/ui/toast';
import AuthShell from '@/components/AuthShell.vue';

const router = useRouter();
const route = useRoute();
const email = ref('');
const password = ref('');
const busy = ref(false);
const error = ref('');

async function submit(): Promise<void> {
  if (!email.value.trim() || !password.value) {
    error.value = '请填写邮箱和密码';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const res = await api.login({ email: email.value.trim(), password: password.value });
    setUser(res.user);
    if (res.user.role !== 'admin') {
      error.value = '该账号不是管理员';
      return;
    }
    toast('管理员登录成功');
    const next = typeof route.query.next === 'string' ? route.query.next : '/admin';
    void router.push(next);
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '网络异常，请稍后再试';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell title="管理员登录" eyebrow="AND888 · 后台" subtitle="仅限管理员账号。">
    <div class="field">
      <label>邮箱</label>
      <input v-model="email" type="email" placeholder="admin@and888.cn" autocomplete="username" />
    </div>
    <div class="field">
      <label>密码</label>
      <input v-model="password" type="password" placeholder="密码" autocomplete="current-password" @keyup.enter="submit" />
    </div>

    <p v-if="error" class="alert error">{{ error }}</p>

    <button class="btn btn-primary full" :disabled="busy" @click="submit">
      {{ busy ? '登录中…' : '登录后台' }}
    </button>
  </AuthShell>
</template>
