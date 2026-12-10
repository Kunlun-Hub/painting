// CSRF 防护：SameSite=Lax 之外，对写操作再校验 Origin/Referer
// 双提交 token 由前端读取非 httpOnly 的 csrf cookie 带回请求头，二者其一不满足即拒
import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { IS_PROD } from '../config.js';
import { ApiError } from './errors.js';

export const CSRF_COOKIE = 'csrf';
export const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** 允许的来源：生产域名 + 本地开发 */
function allowedOrigins(): string[] {
  const raw = process.env.APP_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080';
  const list = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (IS_PROD) list.push('https://and888.cn', 'https://www.and888.cn');
  return list;
}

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
 */
function originAllowed(request: FastifyRequest): boolean {
  const allowed = allowedOrigins();
  const origin = request.headers.origin;
  if (typeof origin === 'string' && origin !== 'null') {
    return allowed.includes(origin);
  }

  const referer = request.headers.referer;
  if (typeof referer === 'string') {
    try {
      return allowed.includes(new URL(referer).origin);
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
  if (!originAllowed(request)) {
    throw new ApiError(403, 'CSRF_FAILED', '请求来源不合法');
  }

  // 2) 双提交 token：cookie 与请求头必须一致
  const cookieToken = request.cookies?.[CSRF_COOKIE];
  const headerToken = request.headers[CSRF_HEADER];

  if (!cookieToken || typeof headerToken !== 'string' || headerToken !== cookieToken) {
    throw new ApiError(403, 'CSRF_FAILED', '请刷新页面后重试');
  }
}
