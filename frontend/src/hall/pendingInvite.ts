/**
 * 邀请 token 暂存：未登录访问 /hall/visit#token 时，token 不能进入登录跳转的 query
 * （会留在地址栏、浏览器历史，刷新时还会写进服务端/Nginx 日志）。
 * 这里只在 sessionStorage 里暂存，登录成功后由 LoginView 取回拼到目标地址。
 */
const KEY = 'and888-hall-invite';

interface PendingInvite {
  path: string;
  hash: string;
}

function normalizeHash(hash: string): string {
  if (!hash) return '';
  return hash.startsWith('#') ? hash : `#${hash}`;
}

export function stashHallInvite(path: string, hash: string): void {
  if (!hash) return;
  try {
    const value: PendingInvite = { path, hash: normalizeHash(hash) };
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // 隐私模式下 sessionStorage 不可用，忽略即可
  }
}

/** 取回与目标路径匹配的暂存邀请 token；取到即清除 */
export function takeHallInvite(nextPath: string): string {
  const pathOnly = nextPath.split(/[?#]/, 1)[0];
  if (!pathOnly.startsWith('/hall/visit')) return '';
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return '';
    sessionStorage.removeItem(KEY);
    const value = JSON.parse(raw) as Partial<PendingInvite>;
    if (value.path !== pathOnly || typeof value.hash !== 'string') return '';
    return normalizeHash(value.hash);
  } catch {
    return '';
  }
}
