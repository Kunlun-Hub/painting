<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';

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
  <div class="wrap view">
    <div class="panel">
      <h1>申请注册</h1>
      <p class="muted">注册后进入管理员审核队列，通过后才能浏览作品墙。</p>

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

      <p v-if="error" class="error">{{ error }}</p>

      <button class="btn btn-primary full" :disabled="busy" @click="submit">
        {{ busy ? '提交中…' : '提交注册申请' }}
      </button>

      <div class="switch">已有账号？<RouterLink to="/login">直接登录</RouterLink></div>

      <div class="notice">
        为防止撞库与骚扰，注册与找回密码都有频率限制；同一邮箱重复提交不会提示"已存在"。
      </div>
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
  color: var(--muted);
  margin-top: 16px;
}

.notice {
  font-size: 12px;
  color: var(--muted);
  background: rgba(124, 92, 255, 0.09);
  border: 1px solid rgba(124, 92, 255, 0.25);
  border-radius: 10px;
  padding: 10px 12px;
  margin-top: 16px;
  line-height: 1.6;
}
</style>
