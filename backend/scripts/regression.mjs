// 端到端回归：按验收清单逐条打真实接口
// 用法：node backend/scripts/regression.mjs [baseUrl]
// 需要栈已启动（docker compose up -d），管理员密码默认 ChangeMe123
import zlib from 'node:zlib';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8080';
const ADMIN_PASS = process.env.ADMIN_INIT_PASSWORD ?? 'ChangeMe123';

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, actual, expected = true) {
  const good = expected === true ? Boolean(actual) : actual === expected;
  if (good) {
    pass += 1;
    console.log(`  ✅ ${name}${expected === true ? '' : ` (=${actual})`}`);
  } else {
    fail += 1;
    failures.push(`${name}：期望 ${expected}，实际 ${actual}`);
    console.log(`  ❌ ${name}：期望 ${expected}，实际 ${actual}`);
  }
}

// ---------- 极简 cookie jar ----------
class Jar {
  constructor() {
    this.cookies = new Map();
  }
  store(setCookieHeaders) {
    for (const line of setCookieHeaders ?? []) {
      const [pair] = line.split(';');
      const index = pair.indexOf('=');
      if (index > 0) this.cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  get(name) {
    return this.cookies.get(name);
  }
}

async function call(jar, method, path, body, { csrf = true } = {}) {
  const headers = { Origin: BASE };
  const cookie = jar.header();
  if (cookie) headers.Cookie = cookie;
  if (csrf) {
    const token = jar.get('csrf');
    if (token) headers['x-csrf-token'] = token;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';

  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  jar.store(res.headers.getSetCookie?.() ?? []);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, res };
}

// ---------- 生成合法 PNG ----------
function makePng(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const o = y * (width * 3 + 1) + 1 + x * 3;
      raw[o] = 232;
      raw[o + 1] = 115;
      raw[o + 2] = 74;
    }
  }
  const table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })();
  const crc = (buf) => {
    let c = -1;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4);
    cr.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const unique = Date.now();
const EMAIL = `regress-${unique}@example.com`;
const NICK = '回归用户';

async function main() {
  console.log(`基线：${BASE}\n`);

  console.log('== 1. 未登录门控 ==');
  const anon = new Jar();
  for (const path of ['/api/artworks', '/api/artworks/1', '/api/artworks/1/image']) {
    const r = await call(anon, 'GET', path);
    ok(`无 cookie ${path} → 401`, r.status, 401);
    ok(`  响应体不含作品数据`, !JSON.stringify(r.json ?? {}).includes('"title"'));
  }

  console.log('== 2. CSRF ==');
  const noOrigin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'x@y.com', password: 'Passw0rd123' }),
  });
  ok('无 Origin 写请求 → 403', noOrigin.status, 403);

  console.log('== 3. 管理员登录 ==');
  const admin = new Jar();
  await call(admin, 'GET', '/api/health', undefined, { csrf: false });
  const login = await call(admin, 'POST', '/api/auth/login', {
    email: 'admin@and888.cn',
    password: ADMIN_PASS,
  });
  ok('管理员登录 → 200', login.status, 200);
  ok('  角色为 admin', login.json?.user?.role, 'admin');

  console.log('== 4. 注册与防枚举 ==');
  const regBody = { email: EMAIL, nickname: NICK, password: 'Passw0rd123' };
  const reg1 = await call(admin, 'POST', '/api/auth/register', regBody);
  ok('注册 → 202', reg1.status, 202);
  const reg2 = await call(admin, 'POST', '/api/auth/register', regBody);
  ok('重复注册返回相同文案', reg2.json?.message, reg1.json?.message);

  console.log('== 5. pending 用户 ==');
  const users = await call(admin, 'GET', `/api/admin/users?q=${encodeURIComponent(EMAIL)}`);
  const target = users.json?.items?.[0];
  ok('能在待审列表找到', Boolean(target));
  if (target) {
    const userJar = new Jar();
    await call(userJar, 'GET', '/api/health', undefined, { csrf: false });
    const pendingLogin = await call(userJar, 'POST', '/api/auth/login', {
      email: EMAIL,
      password: 'Passw0rd123',
    });
    ok('pending 登录 → 403 PENDING_REVIEW', pendingLogin.json?.code, 'PENDING_REVIEW');
    // pending 用户按产品口径需要拿到会话（可进创作台）
    ok('pending 登录仍下发会话 cookie', Boolean(userJar.get('sid')));

    const forbidden = await call(userJar, 'POST', '/api/admin/users/1/approve', {});
    ok('普通用户打管理接口 → 403', forbidden.status, 403);

    const pendingWall = await call(userJar, 'GET', '/api/artworks');
    ok('pending 用户作品墙 → 403 PENDING_REVIEW', pendingWall.json?.code, 'PENDING_REVIEW');

    const pendingStudio = await call(userJar, 'GET', '/api/auth/me');
    ok('pending 用户能读自己的登录态', pendingStudio.json?.user?.status, 'pending');

    console.log('== 6. 审核流转 ==');
    const approve = await call(admin, 'POST', `/api/admin/users/${target.id}/approve`, { note: 'ok' });
    ok('approve → 200', approve.status, 200);
    const again = await call(admin, 'POST', `/api/admin/users/${target.id}/approve`, {});
    ok('重复 approve → 409', again.status, 409);

    console.log('== 7. active 用户 ==');
    const activeLogin = await call(userJar, 'POST', '/api/auth/login', {
      email: EMAIL,
      password: 'Passw0rd123',
    });
    ok('active 登录 → 200', activeLogin.status, 200);
    const gallery = await call(userJar, 'GET', '/api/artworks');
    ok('作品墙 → 200', gallery.status, 200);

    console.log('== 8. 作品创建与上传校验 ==');
    const png = makePng(1600, 1000);
    const created = await call(userJar, 'POST', '/api/artworks', {
      title: '回归作品',
      canvas_json: JSON.stringify({ version: 1, layers: [] }),
      image_base64: png.toString('base64'),
    });
    ok('创建作品 → 201', created.status, 201);

    const fake = await call(userJar, 'POST', '/api/artworks', {
      title: '假图',
      image_base64: Buffer.from('not a png').toString('base64'),
    });
    ok('伪造 PNG → 400', fake.status, 400);

    const big = await call(userJar, 'POST', '/api/artworks', {
      title: '大图',
      image_base64: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(6 * 1024 * 1024)]).toString('base64'),
    });
    ok('超过 5MB → 400', big.status, 400);

    if (created.json?.id) {
      const artId = created.json.id;
      const pub = await call(userJar, 'POST', `/api/artworks/${artId}/publish`, {});
      ok('发布 → 200', pub.status, 200);

      const imgAnon = await call(anon, 'GET', `/api/artworks/${artId}/image`);
      ok('无 cookie 取图 → 401', imgAnon.status, 401);

      const imgUser = await call(userJar, 'GET', `/api/artworks/${artId}/image`);
      ok('作者取图 → 200', imgUser.status, 200);
      ok('  Cache-Control 私有不缓存', imgUser.res.headers.get('cache-control'), 'private, no-store');

      const foreign = await call(admin, 'PUT', `/api/artworks/${artId}`, { title: '篡改' });
      ok('非作者改作品 → 404', foreign.status, 404);

      console.log('== 9. 管理员作品管理 ==');
      const remove = await call(admin, 'POST', `/api/admin/artworks/${artId}/remove`, { note: '回归测试' });
      ok('下架 → 200', remove.status, 200);
      const restore = await call(admin, 'POST', `/api/admin/artworks/${artId}/restore`, {});
      ok('恢复 → 200', restore.status, 200);
      const restoreAgain = await call(admin, 'POST', `/api/admin/artworks/${artId}/restore`, {});
      ok('重复恢复 → 409', restoreAgain.status, 409);
    }

    console.log('== 10. 一次性重置链接 ==');
    const link = await call(admin, 'POST', `/api/admin/users/${target.id}/reset-link`, {});
    ok('生成链接 → 200', link.status, 200);
    if (link.json?.url) {
      const token = new URL(link.json.url).searchParams.get('token');
      const check = await call(anon, 'GET', `/api/auth/reset-link?token=${token}`);
      ok('校验链接 → 200', check.status, 200);
      const submit = await call(userJar, 'POST', '/api/auth/reset-link', {
        token,
        password: 'NewPass456',
      });
      ok('使用链接改密 → 200', submit.status, 200);
      const reuse = await call(userJar, 'POST', '/api/auth/reset-link', {
        token,
        password: 'Another789',
      });
      ok('重复使用 → 400', reuse.status, 400);
      // 新会话必须先 GET 一次拿 csrf cookie，否则写请求会被 CSRF 拦
      const fresh = new Jar();
      await call(fresh, 'GET', '/api/health', undefined, { csrf: false });
      const relogin = await call(fresh, 'POST', '/api/auth/login', {
        email: EMAIL,
        password: 'NewPass456',
      });
      ok('新密码可登录 → 200', relogin.status, 200);
    }
  }

  console.log('== 11. 静态与配置 ==');
  ok('/uploads 直连 → 404', (await fetch(`${BASE}/uploads/x.png`)).status, 404);
  const robots = await fetch(`${BASE}/robots.txt`);
  ok('robots.txt → 200', robots.status, 200);
  ok('  robots 禁止 /api', (await robots.text()).includes('Disallow: /api'));
  ok('SPA /studio → 200', (await fetch(`${BASE}/studio`)).status, 200);
  ok('SPA /reset-link → 200', (await fetch(`${BASE}/reset-link`)).status, 200);

  console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
  if (fail > 0) {
    console.log('失败项：');
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('回归脚本异常：', error);
  process.exit(1);
});
