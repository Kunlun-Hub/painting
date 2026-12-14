// 通用校验：邮箱、昵称、密码、验证码
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// 密码：至少 8 位，且必须同时含字母和数字
export const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

/** 邮箱归一化：去空格 + 小写，避免大小写绕过唯一约束 */
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PASSWORD_LENGTH = 128;

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim().toLowerCase();
  if (value.length > MAX_EMAIL_LENGTH) return null;
  return EMAIL_RE.test(value) ? value : null;
}

export function validNickname(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  // 2-20 字，去掉控制字符
  if (value.length < 2 || value.length > 20) return null;
  // 这里就是要检测控制字符，属于特例
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

export function validPassword(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  // 上限 128：避免把超长字符串交给 Argon2 做无意义的高成本哈希
  if (input.length > MAX_PASSWORD_LENGTH) return null;
  return PASSWORD_RE.test(input) ? input : null;
}

/** 6 位数字验证码 */
export function validCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  return /^\d{6}$/.test(input) ? input : null;
}

/** 截断用户代理，避免超长写库 */
export function clipUserAgent(ua: string | undefined): string | null {
  if (!ua) return null;
  return ua.slice(0, 255);
}
