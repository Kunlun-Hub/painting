// 当前登录用户状态：全局单例，启动时拉一次 /api/auth/me
import { reactive } from 'vue';
import { api, HttpError, type PublicUser } from '@/api/client';

export const authState = reactive({
  user: null as PublicUser | null,
  loaded: false,
});

/** 已登录且可浏览/发布 */
export function isActive(): boolean {
  return authState.user?.status === 'active';
}

export function isAdmin(): boolean {
  return authState.user?.role === 'admin';
}

/** 拉取当前用户；401 视为未登录，不抛错 */
export async function refreshMe(): Promise<PublicUser | null> {
  try {
    const res = await api.me();
    authState.user = res.user;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      authState.user = null;
    } else {
      authState.user = null;
      console.warn('获取登录态失败', error);
    }
  } finally {
    authState.loaded = true;
  }
  return authState.user;
}

export function setUser(user: PublicUser | null): void {
  authState.user = user;
  authState.loaded = true;
}

export async function logout(): Promise<void> {
  try {
    await api.logout();
  } finally {
    authState.user = null;
  }
}
