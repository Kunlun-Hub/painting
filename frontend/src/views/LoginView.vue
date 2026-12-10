<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { setUser, authState, refreshMe } from '@/state/auth';
import { toast } from '@/ui/toast';

const router = useRouter();
const route = useRoute();
const email = ref('');
const password = ref('');
const remember = ref(false);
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
    const res = await api.login({
      email: email.value.trim(),
      password: password.value,
      remember: remember.value,
    });
    setUser(res.user);
    toast(`欢迎回来，${res.user.nickname}`);
    const next = typeof route.query.next === 'string' ? route.query.next : '/';
    void router.push(next);
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.code === 'PENDING_REVIEW') {
        // pending 用户后端已下发会话，可先创作；刷新登录态后进入创作台
        const me = await refreshMe().catch(() => null);
        if (me) {
          toast('账号审核中，可先使用创作台');
          const next = typeof route.query.next === 'string' ? route.query.next : '/studio';
          void router.push(next);
        } else {
          error.value = '账号正在审核中，请等待管理员通过';
        }
      } else if (err.code === 'REJECTED') {
        const note = typeof err.payload.review_note === 'string' ? err.payload.review_note : '';
        error.value = note ? `审核未通过：${note}` : '账号审核未通过';
      } else if (err.code === 'BANNED') error.value = '账号已被封禁';
      else error.value = err.message;
    } else {
      error.value = '网络异常，请稍后再试';
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wrap view">
    <div class="panel">
      <h1>登录</h1>
      <p class="muted">登录后可进入创作台；作品墙仅对审核通过的账号开放。</p>

      <div class="field">
        <label>邮箱</label>
        <input v-model="email" type="email" placeholder="you@example.com" autocomplete="username" />
      </div>
      <div class="field">
        <label>密码</label>
        <input v-model="password" type="password" placeholder="密码" autocomplete="current-password" @keyup.enter="submit" />
      </div>
      <label class="remember">
        <input v-model="remember" type="checkbox" />
        记住我（30 天）
      </label>

      <p v-if="error" class="error">{{ error }}</p>

      <button class="btn btn-primary full" :disabled="busy" @click="submit">
        {{ busy ? '登录中…' : '登录' }}
      </button>

      <p v-if="authState.user" class="muted small">
        当前已登录：{{ authState.user.nickname }}（{{ authState.user.status }}）
      </p>

      <div class="switch">
        还没有账号？<RouterLink to="/register">申请注册</RouterLink>
      </div>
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

.small {
  font-size: 12px;
  margin-top: 14px;
}

.remember {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 16px;
  cursor: pointer;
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
  color: var(--muted);
  margin-top: 16px;
}
</style>
