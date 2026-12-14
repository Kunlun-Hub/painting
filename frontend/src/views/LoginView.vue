<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { takeHallInvite } from '@/hall/pendingInvite';
import { setUser, authState, refreshMe } from '@/state/auth';
import { toast } from '@/ui/toast';
import AuthShell from '@/components/AuthShell.vue';

const router = useRouter();
const route = useRoute();
const email = ref('');
const password = ref('');
const remember = ref(false);
const busy = ref(false);
const error = ref('');

/** 登录后的目标地址：邀请 token 从 sessionStorage 取回，不留在 login 的 query 里 */
function nextPath(fallback: string): string {
  const next = typeof route.query.next === 'string' ? route.query.next : fallback;
  if (next.includes('#')) return next;
  const hash = takeHallInvite(next);
  return hash ? `${next}${hash}` : next;
}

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
    void router.push(nextPath('/'));
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.code === 'PENDING_REVIEW') {
        // pending 用户后端已下发会话，可先创作；刷新登录态后进入创作台
        const me = await refreshMe().catch(() => null);
        if (me) {
          toast('账号审核中，可先使用创作台');
          void router.push(nextPath('/studio'));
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
  <AuthShell title="登录" subtitle="使用注册邮箱登录，继续你的创作。">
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

    <p v-if="error" class="alert error">{{ error }}</p>

    <button class="btn btn-primary full" :disabled="busy" @click="submit">
      {{ busy ? '登录中…' : '登录' }}
    </button>

    <p v-if="authState.user" class="current muted">
      当前已登录：{{ authState.user.nickname }}（{{ authState.user.status }}）
    </p>

    <div class="auth-switch">
      还没有账号？<RouterLink to="/register">申请注册</RouterLink>
    </div>
  </AuthShell>
</template>

<style scoped>
.remember {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 16px;
  cursor: pointer;
}
.remember input { accent-color: var(--accent); }
.current { font-size: 12px; margin-top: 14px; }
</style>
