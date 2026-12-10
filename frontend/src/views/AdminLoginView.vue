<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { setUser } from '@/state/auth';
import { toast } from '@/ui/toast';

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
  <div class="wrap view">
    <div class="panel">
      <h1>管理员登录</h1>
      <p class="muted">后台入口。普通账号登录会进入普通站点。</p>

      <div class="field">
        <label>邮箱</label>
        <input v-model="email" type="email" placeholder="admin@and888.cn" autocomplete="username" />
      </div>
      <div class="field">
        <label>密码</label>
        <input v-model="password" type="password" placeholder="密码" autocomplete="current-password" @keyup.enter="submit" />
      </div>

      <p v-if="error" class="error">{{ error }}</p>

      <button class="btn btn-primary full" :disabled="busy" @click="submit">
        {{ busy ? '登录中…' : '登录后台' }}
      </button>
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

.full {
  width: 100%;
}
</style>
