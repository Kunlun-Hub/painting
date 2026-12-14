<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { authModalState, closeAuth } from '@/ui/authModal';
import { toast } from '@/ui/toast';
import { api, HttpError } from '@/api/client';
import { setUser, refreshMe } from '@/state/auth';
import AppIcon from '@/components/AppIcon.vue';

const router = useRouter();

const isRegister = computed(() => authModalState.mode === 'register');
const nickname = ref('');
const email = ref('');
const password = ref('');
const password2 = ref('');
const busy = ref(false);
const error = ref('');

watch(
  () => authModalState.mode,
  () => {
    error.value = '';
  },
);

function switchMode(): void {
  authModalState.mode = isRegister.value ? 'login' : 'register';
  error.value = '';
}

function validate(): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) return '邮箱格式不正确';
  if (isRegister.value) {
    const nick = nickname.value.trim();
    if (nick.length < 2 || nick.length > 20) return '昵称需 2-20 个字符';
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/.test(password.value)) {
      return '密码需 8-128 位，且需同时包含字母和数字';
    }
    if (password.value !== password2.value) return '两次输入的密码不一致';
  } else if (!password.value) {
    return '请输入密码';
  }
  return null;
}

async function submit(): Promise<void> {
  const message = validate();
  if (message) {
    error.value = message;
    return;
  }

  busy.value = true;
  error.value = '';
  try {
    if (isRegister.value) {
      const res = await api.register({
        email: email.value.trim(),
        nickname: nickname.value.trim(),
        password: password.value,
      });
      toast(res.message || '申请已提交，请等待审核');
      closeAuth();
      return;
    }

    const res = await api.login({ email: email.value.trim(), password: password.value });
    setUser(res.user);
    toast(`欢迎回来，${res.user.nickname}`);
    closeAuth();
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.code === 'PENDING_REVIEW') {
        // 后端已下发会话：刷新登录态后进入创作台
        const me = await refreshMe().catch(() => null);
        if (me) {
          toast('账号审核中，可先使用创作台');
          closeAuth();
          void router.push('/studio');
        } else {
          error.value = '账号正在审核中，请等待管理员通过';
        }
      } else if (err.code === 'REJECTED') {
        const note = typeof err.payload.review_note === 'string' ? err.payload.review_note : '';
        error.value = note ? `审核未通过：${note}` : '账号审核未通过';
      } else if (err.code === 'BANNED') {
        error.value = '账号已被封禁';
      } else {
        error.value = err.message;
      }
    } else {
      error.value = '网络异常，请稍后再试';
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="authModalState.open" class="modal-mask" @click.self="closeAuth">
    <div class="modal-card auth-modal" role="dialog" aria-modal="true">
      <button class="modal-x" aria-label="关闭" @click="closeAuth">
        <AppIcon name="close" :size="16" />
      </button>
      <header class="modal-head">
        <span class="eyebrow">AND888 · 账户</span>
        <h3>{{ isRegister ? '申请注册' : '登录' }}</h3>
        <p class="hint">
          {{ isRegister ? '提交后需管理员审核。' : '继续你的创作。' }}
        </p>
      </header>

      <div v-if="isRegister" class="field">
        <label>昵称</label>
        <input v-model="nickname" type="text" placeholder="将展示在作品署名处" autocomplete="off" />
      </div>
      <div class="field">
        <label>邮箱</label>
        <input v-model="email" type="email" placeholder="you@example.com" autocomplete="off" />
      </div>
      <div class="field">
        <label>密码</label>
        <input v-model="password" type="password" placeholder="至少 8 位，含字母与数字" autocomplete="off" />
      </div>
      <div v-if="isRegister" class="field">
        <label>确认密码</label>
        <input v-model="password2" type="password" placeholder="再次输入密码" autocomplete="off" />
      </div>

      <p v-if="error" class="alert error">{{ error }}</p>

      <button class="btn btn-primary full" :disabled="busy" @click="submit">
        {{ busy ? '处理中…' : isRegister ? '提交注册申请' : '登录' }}
      </button>

      <div class="auth-switch">
        <template v-if="isRegister">已有账号？<a @click="switchMode">直接登录</a></template>
        <template v-else>还没有账号？<a @click="switchMode">申请注册</a></template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.auth-modal { max-width: 408px; padding: 30px; position: relative; }

.modal-x {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: none;
  color: var(--muted);
}
.modal-x:hover { color: var(--ink); border-color: var(--line-strong); background: var(--glass); }

.modal-head { margin-bottom: 20px; }
.modal-head h3 { margin: 8px 0 4px; }
.hint { font-size: 13px; color: var(--muted); }
</style>
