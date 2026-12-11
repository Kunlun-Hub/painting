// CSRF 防护：SameSite=Lax 之外，对写操作再校验 Origin/Referer
// 双提交 token 由前端读取非 httpOnly 的 csrf cookie 带回请求头，二者其一不满足即拒
import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { APP_ORIGIN, IS_PROD } from '../config.js';
import { ApiError } from './errors.js';

export const CSRF_COOKIE = 'csrf';
export const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

/** 去掉路径，只保留 scheme + host + port */
function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
}

function collectOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => normalizeOrigin(item))
    .filter((item): item is string => Boolean(item));
}

/**
 * 允许的来源，启动时解析一次。
 * APP_ORIGIN 是站点主地址；APP_ORIGINS 仅用于额外域名（可选，逗号分隔）。
 */
const ALLOWED_ORIGINS: readonly string[] = (() => {
  const list = new Set<string>(collectOrigins(APP_ORIGIN));
  for (const origin of collectOrigins(process.env.APP_ORIGINS)) list.add(origin);
  if (!IS_PROD) {
    for (const origin of DEV_ORIGINS) list.add(origin);
  } else {
    list.add('https://and888.cn');
    list.add('https://www.and888.cn');
  }
  return [...list];
})();

/** 给会话下发一个 csrf cookie（非 httpOnly，供前端读取） */
export function issueCsrf(reply: FastifyReply): string {
  const token = crypto.randomBytes(24).toString('hex');
  reply.setCookie(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: 'lax',
    secure: IS_PROD,
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return token;
}

/**
 * 校验来源：Origin 优先，其次 Referer。
 * 只比对 origin（scheme+host+port），不比对完整路径。
 * 导出给 WebSocket 握手复用（Cookie 会自动随跨站 WS 发送，必须校验来源）。
 */
export function isRequestOriginAllowed(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (typeof origin === 'string' && origin !== 'null') {
    return ALLOWED_ORIGINS.includes(origin);
  }

  const referer = request.headers.referer;
  if (typeof referer === 'string') {
    try {
      return ALLOWED_ORIGINS.includes(new URL(referer).origin);
    } catch {
      return false;
    }
  }

  // 两个头都没有：非浏览器客户端（curl）在开发环境放行，生产拒绝
  return !IS_PROD;
}

/** 写操作统一调用；失败抛 403 */
export function assertCsrf(request: FastifyRequest): void {
  if (SAFE_METHODS.has(request.method)) return;

  // 1) Origin/Referer 白名单
  if (!isRequestOriginAllowed(request)) {
    throw new ApiError(403, 'CSRF_FAILED', '请求来源不合法');
  }

  // 2) 双提交 token：cookie 与请求头必须一致
  const cookieToken = request.cookies?.[CSRF_COOKIE];
  const headerToken = request.headers[CSRF_HEADER];

  if (!cookieToken || typeof headerToken !== 'string' || headerToken !== cookieToken) {
    throw new ApiError(403, 'CSRF_FAILED', '请刷新页面后重试');
  }
}
