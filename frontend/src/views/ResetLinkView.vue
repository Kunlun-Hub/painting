<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';

const route = useRoute();
const router = useRouter();
const token = typeof route.query.token === 'string' ? route.query.token : '';
const email = ref('');
const nickname = ref('');
const password = ref('');
const password2 = ref('');
const checking = ref(true);
const valid = ref(false);
const busy = ref(false);
const error = ref('');

onMounted(async () => {
  if (!token) {
    checking.value = false;
    error.value = '链接缺少令牌';
    return;
  }
  try {
    const res = await api.resetLinkCheck(token);
    email.value = res.email;
    nickname.value = res.nickname;
    valid.value = true;
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '链接无效';
  } finally {
    checking.value = false;
  }
});

async function submit(): Promise<void> {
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
    const res = await api.resetLinkSubmit(token, password.value);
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
      <h1>设置新密码</h1>
      <p v-if="checking" class="muted">正在校验链接…</p>
      <p v-else-if="!valid" class="muted">{{ error || '链接无效或已过期' }}</p>
      <template v-else>
        <p class="muted">为 {{ nickname }}（{{ email }}）设置新密码。提交后所有旧会话立即失效。</p>

        <div class="field">
          <label>新密码</label>
          <input v-model="password" type="password" placeholder="至少 8 位，含字母与数字" />
        </div>
        <div class="field">
          <label>确认新密码</label>
          <input v-model="password2" type="password" placeholder="再次输入" @keyup.enter="submit" />
        </div>

        <p v-if="error" class="error">{{ error }}</p>

        <button class="btn btn-primary full" :disabled="busy" @click="submit">
          {{ busy ? '提交中…' : '确认修改' }}
        </button>
      </template>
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
  font-size: 24px;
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
