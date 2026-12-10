// 登录/注册弹窗的全局状态：任意页面都能唤起
import { reactive } from 'vue';

export type AuthMode = 'login' | 'register';

export const authModalState = reactive({
  open: false,
  mode: 'login' as AuthMode,
});

export function openAuth(mode: AuthMode = 'login'): void {
  authModalState.mode = mode;
  authModalState.open = true;
}

export function closeAuth(): void {
  authModalState.open = false;
}
