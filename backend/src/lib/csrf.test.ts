import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

// 在导入模块前固定环境：生产模式 + 主域名 + 一个额外域名
process.env.NODE_ENV = 'production';
process.env.APP_ORIGIN = 'https://and888.cn';
process.env.APP_ORIGINS = 'https://staging.example.com';

type AssertCsrf = typeof import('./csrf.js').assertCsrf;
let assertCsrf: AssertCsrf;

before(async () => {
  ({ assertCsrf } = await import('./csrf.js'));
});

interface FakeRequestInit {
  method?: string;
  origin?: string;
  referer?: string;
  cookie?: string;
  header?: string;
}

function fakeRequest(init: FakeRequestInit = {}): unknown {
  const headers: Record<string, string> = {};
  if (init.origin) headers.origin = init.origin;
  if (init.referer) headers.referer = init.referer;
  if (init.header) headers['x-csrf-token'] = init.header;

  const cookies: Record<string, string> = {};
  if (init.cookie) cookies.csrf = init.cookie;

  return { method: init.method ?? 'POST', headers, cookies };
}

function codeOf(fn: () => void): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'UNKNOWN';
  }
}

describe('assertCsrf', () => {
  it('放行安全方法', () => {
    assert.equal(codeOf(() => assertCsrf(fakeRequest({ method: 'GET' }))), null);
  });

  it('放行主域名 + 双提交 token 一致的写请求', () => {
    const request = fakeRequest({
      origin: 'https://and888.cn',
      cookie: 'abc123',
      header: 'abc123',
    });
    assert.equal(codeOf(() => assertCsrf(request)), null);
  });

  it('放行 APP_ORIGINS 里配置的额外域名', () => {
    const request = fakeRequest({
      origin: 'https://staging.example.com',
      cookie: 'abc123',
      header: 'abc123',
    });
    assert.equal(codeOf(() => assertCsrf(request)), null);
  });

  it('拒绝未知来源', () => {
    const request = fakeRequest({
      origin: 'https://evil.example.com',
      cookie: 'abc123',
      header: 'abc123',
    });
    assert.equal(codeOf(() => assertCsrf(request)), 'CSRF_FAILED');
  });

  it('拒绝缺少双提交 token 的写请求', () => {
    const request = fakeRequest({ origin: 'https://and888.cn', cookie: 'abc123' });
    assert.equal(codeOf(() => assertCsrf(request)), 'CSRF_FAILED');
  });

  it('拒绝 cookie 与请求头不一致', () => {
    const request = fakeRequest({
      origin: 'https://and888.cn',
      cookie: 'abc123',
      header: 'other',
    });
    assert.equal(codeOf(() => assertCsrf(request)), 'CSRF_FAILED');
  });
});