import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'and888-town-routes-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.UPLOADS_DIR = path.join(tempDir, 'uploads');
process.env.NODE_ENV = 'test';

let app: FastifyInstance;
let getDb: typeof import('../db.js').getDb;
let closeDb: typeof import('../db.js').closeDb;
let createSession: typeof import('../lib/session.js').createSession;
let beijingDayKey: typeof import('../lib/townCatalog.js').beijingDayKey;

const CSRF_TOKEN = 'test-csrf-token-123456';

function applyMigrations(): void {
  const db = getDb();
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrationsDir = path.resolve(here, '../../migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en'));
  for (const name of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, name), 'utf8'));
  }
}

function createUserWithSession(
  nickname: string,
  email: string,
  role: 'user' | 'admin' = 'user',
): { id: number; cookie: string } {
  const db = getDb();
  const ts = Date.now();
  const res = db
    .prepare(
      `INSERT INTO users (email, password_hash, nickname, role, status, created_at, updated_at)
       VALUES (?, 'hash', ?, ?, 'active', ?, ?)`,
    )
    .run(email, nickname, role, ts, ts);
  const id = Number(res.lastInsertRowid);
  const { token } = createSession(id, {});
  return { id, cookie: `sid=${token}; csrf=${CSRF_TOKEN}` };
}

async function makeSamplePngBase64(): Promise<string> {
  const buf = await sharp({
    create: { width: 32, height: 24, channels: 4, background: { r: 232, g: 115, b: 74, alpha: 1 } },
  })
    .png()
    .toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

before(async () => {
  ({ getDb, closeDb } = await import('../db.js'));
  ({ createSession } = await import('../lib/session.js'));
  ({ beijingDayKey } = await import('../lib/townCatalog.js'));
  applyMigrations();
  const { buildServer } = await import('../server.js');
  app = await buildServer();
});

after(async () => {
  await app.close();
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('2D 像素艺术街区全栈路由', () => {
  it('游客免登录可访问 bootstrap 并自动初始化 18 块广告位', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/town/bootstrap' });
    assert.equal(res.statusCode, 200);
    const body = res.json() as {
      ok: boolean;
      slots: Array<{ id: string }>;
      jobs: Array<{ key: string }>;
      cosmetics: Array<{ key: string }>;
      tracks: Array<{ id: string }>;
    };
    assert.equal(body.ok, true);
    assert.equal(body.slots.length, 18);
    assert.equal(body.jobs.length, 4);
    assert.ok(body.cosmetics.length >= 16);
    assert.equal(body.tracks.length, 6);
  });

  it('管理员直投带图广告后，游客可免登录读取图片并统计防刷曝光/点击', async () => {
    const admin = createUserWithSession('TownAdmin', 'town-admin@example.com', 'admin');
    const imgBase64 = await makeSamplePngBase64();

    const directRes = await app.inject({
      method: 'POST',
      url: '/api/admin/town/billboards/plaza-mega-west/direct',
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {
        content_type: 'custom',
        title: '春季像素艺术节',
        subtitle: '全街区免费开放',
        badge: '官方活动',
        link_url: 'https://and888.cn/hall',
        duration_days: 7,
        image_base64: imgBase64,
      },
    });
    assert.equal(directRes.statusCode, 200);
    const directBody = directRes.json() as {
      ok: boolean;
      order: { id: number; status: string; image_url: string };
    };
    assert.equal(directBody.order.status, 'active');
    assert.match(directBody.order.image_url, /^\/api\/town\/billboards\/orders\/\d+\/image\?v=/);

    // 游客无 cookie 读取生效广告图片
    const imgRes = await app.inject({ method: 'GET', url: directBody.order.image_url });
    assert.equal(imgRes.statusCode, 200);
    assert.equal(imgRes.headers['content-type'], 'image/webp');
    assert.equal(imgRes.headers['cache-control'], 'public, max-age=300');

    // 曝光上报：首次计入，短时间重复同 IP+点位被限流不再重复计入
    const imp1 = await app.inject({
      method: 'POST',
      url: '/api/town/billboards/plaza-mega-west/impression',
      remoteAddress: '10.0.0.88',
    });
    assert.equal(imp1.statusCode, 200);
    assert.equal((imp1.json() as { counted: boolean }).counted, true);

    const imp2 = await app.inject({
      method: 'POST',
      url: '/api/town/billboards/plaza-mega-west/impression',
      remoteAddress: '10.0.0.88',
    });
    assert.equal(imp2.statusCode, 200);
    assert.equal((imp2.json() as { counted: boolean }).counted, false);

    // 点击上报
    const clk = await app.inject({
      method: 'POST',
      url: '/api/town/billboards/plaza-mega-west/click',
      remoteAddress: '10.0.0.88',
    });
    assert.equal(clk.statusCode, 200);
    assert.equal((clk.json() as { counted: boolean }).counted, true);

    const boot = await app.inject({ method: 'GET', url: '/api/town/bootstrap' });
    const slot = (boot.json() as { slots: Array<{ id: string; order: { impressions: number; clicks: number } | null }> }).slots.find(
      (s) => s.id === 'plaza-mega-west',
    );
    assert.equal(slot?.order?.impressions, 1);
    assert.equal(slot?.order?.clicks, 1);
  });

  it('登录用户打卡防双领、打工冷却与每日上限、商店购买与穿戴', async () => {
    const user = createUserWithSession('CitizenA', 'citizen-a@example.com');

    // 初始钱包送 100 币
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/town/me',
      headers: { cookie: user.cookie },
    });
    assert.equal(meRes.statusCode, 200);
    assert.equal((meRes.json() as { wallet: { coins: number } }).wallet.coins, 100);

    // 每日连签打卡：第 1 天 60 币，同日二次打卡拒绝
    const ck1 = await app.inject({
      method: 'POST',
      url: '/api/town/checkin',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(ck1.statusCode, 200);
    assert.equal((ck1.json() as { reward: number; coins: number }).reward, 60);
    assert.equal((ck1.json() as { coins: number }).coins, 160);

    const ck2 = await app.inject({
      method: 'POST',
      url: '/api/town/checkin',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(ck2.statusCode, 409);

    // 打工赚币 & 冷却校验
    const w1 = await app.inject({
      method: 'POST',
      url: '/api/town/work',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { job_key: 'gallery_guide' },
    });
    assert.equal(w1.statusCode, 200);
    assert.equal((w1.json() as { reward: number; coins: number }).reward, 35);
    assert.equal((w1.json() as { coins: number }).coins, 195);

    const w2 = await app.inject({
      method: 'POST',
      url: '/api/town/work',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { job_key: 'gallery_guide' },
    });
    assert.equal(w2.statusCode, 429);

    // 写入剩余 11 条今日打工记录测试每日 12 次总上限
    const db = getDb();
    const today = beijingDayKey();
    const pastTs = Date.now() - 600_000;
    const ins = db.prepare(
      `INSERT INTO town_work_logs (user_id, job_key, day_key, reward_coins, created_at)
       VALUES (?, 'flyer_runner', ?, 25, ?)`,
    );
    for (let i = 0; i < 11; i += 1) ins.run(user.id, today, pastTs);

    const wLimit = await app.inject({
      method: 'POST',
      url: '/api/town/work',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { job_key: 'pixel_barista' },
    });
    assert.equal(wLimit.statusCode, 409);

    // 买装扮 & 穿戴（未买不能穿戴）
    const unowned = await app.inject({
      method: 'POST',
      url: '/api/town/avatar/equip',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { hat: 'hat_beret' },
    });
    assert.equal(unowned.statusCode, 403);

    const buy = await app.inject({
      method: 'POST',
      url: '/api/town/shop/buy',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { item_key: 'hat_sprout' },
    });
    assert.equal(buy.statusCode, 200);
    assert.equal((buy.json() as { coins: number }).coins, 135);

    const equip = await app.inject({
      method: 'POST',
      url: '/api/town/avatar/equip',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { hat: 'hat_sprout', avatar_color: '#4ea8de' },
    });
    assert.equal(equip.statusCode, 200);
    assert.equal((equip.json() as { equipped: { hat: string } }).equipped.hat, 'hat_sprout');
  });

  it('广告位申请拦截非法外链、管理员驳回自动全额退币、管理员通过上架生效', async () => {
    const user = createUserWithSession('Advertiser', 'adv@example.com');
    const admin = createUserWithSession('Reviewer', 'rev@example.com', 'admin');

    // 给用户加够虚拟币（park-1 需要 120 币）
    const db = getDb();
    const ts = Date.now();
    db.prepare(
      `INSERT INTO town_wallets (user_id, coins, total_earned, updated_at)
       VALUES (?, 500, 500, ?)`,
    ).run(user.id, ts);

    // 1. 拦截 javascript: 非法外链
    const badLink = await app.inject({
      method: 'POST',
      url: '/api/town/billboards/park-1/apply',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {
        content_type: 'custom',
        title: '非法链接测试',
        link_url: 'javascript:alert(1)',
      },
    });
    assert.equal(badLink.statusCode, 400);

    // 2. 合法提交扣币并进入待审核
    const apply1 = await app.inject({
      method: 'POST',
      url: '/api/town/billboards/park-1/apply',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {
        content_type: 'custom',
        title: '第一条待驳回广告',
        link_url: '/hall',
      },
    });
    assert.equal(apply1.statusCode, 200);
    const body1 = apply1.json() as { order: { id: number; status: string }; coins: number };
    assert.equal(body1.order.status, 'pending');
    assert.equal(body1.coins, 380); // 500 - 120

    // 3. 管理员驳回自动全额退币
    const rej = await app.inject({
      method: 'POST',
      url: `/api/admin/town/orders/${body1.order.id}/reject`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { note: '文案需要微调' },
    });
    assert.equal(rej.statusCode, 200);
    assert.equal((rej.json() as { refunded: number }).refunded, 120);

    const walletAfterReject = db
      .prepare('SELECT coins FROM town_wallets WHERE user_id = ?')
      .get(user.id) as { coins: number };
    assert.equal(walletAfterReject.coins, 500);

    // 4. 绑定本人已发布作品再次申请并由管理员审核通过
    const uploadsArtDir = path.join(process.env.UPLOADS_DIR!, 'artworks');
    fs.mkdirSync(uploadsArtDir, { recursive: true });
    const artFile = path.join(uploadsArtDir, 'sample.webp');
    await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 60, g: 160, b: 220, alpha: 1 } },
    })
      .webp()
      .toFile(artFile);

    const artRes = db
      .prepare(
        `INSERT INTO artworks (user_id, title, image_path, thumb_path, status, created_at, updated_at)
         VALUES (?, '公园小猫', 'artworks/sample.webp', 'artworks/sample.webp', 'published', ?, ?)`,
      )
      .run(user.id, ts, ts);
    const artworkId = Number(artRes.lastInsertRowid);

    const apply2 = await app.inject({
      method: 'POST',
      url: '/api/town/billboards/park-1/apply',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {
        content_type: 'artwork',
        artwork_id: artworkId,
        title: '来看我的公园小猫',
      },
    });
    assert.equal(apply2.statusCode, 200);
    const order2Id = (apply2.json() as { order: { id: number } }).order.id;

    // 审核前游客不能访问待审订单图片
    const pendingImg = await app.inject({
      method: 'GET',
      url: `/api/town/billboards/orders/${order2Id}/image`,
    });
    assert.equal(pendingImg.statusCode, 404);

    // 管理员审核通过
    const appRes = await app.inject({
      method: 'POST',
      url: `/api/admin/town/orders/${order2Id}/approve`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(appRes.statusCode, 200);
    assert.equal((appRes.json() as { order: { status: string } }).order.status, 'active');

    // 上架后游客可免登录读取绑定作品图片
    const activeImg = await app.inject({
      method: 'GET',
      url: `/api/town/billboards/orders/${order2Id}/image`,
    });
    assert.equal(activeImg.statusCode, 200);
    assert.equal(activeImg.headers['content-type'], 'image/webp');
  });

  it('点歌台扣币排队、便利贴发布与管理员清理、后台概览统计', async () => {
    const user = createUserWithSession('DjUser', 'dj@example.com');
    const admin = createUserWithSession('OverviewAdmin', 'ov-admin@example.com', 'admin');

    const jb = await app.inject({
      method: 'POST',
      url: '/api/town/jukebox/request',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { track_id: 'neon-rain', message: '夜色真美' },
    });
    assert.equal(jb.statusCode, 200);
    assert.equal((jb.json() as { coins: number }).coins, 80); // 100 - 20

    const noteRes = await app.inject({
      method: 'POST',
      url: '/api/town/notices',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { content: '欢迎来广场看画！', color: '#dbeafe' },
    });
    assert.equal(noteRes.statusCode, 200);
    const noticeId = (noteRes.json() as { notice: { id: number } }).notice.id;

    const overview = await app.inject({
      method: 'GET',
      url: '/api/admin/town/overview',
      headers: { cookie: admin.cookie },
    });
    assert.equal(overview.statusCode, 200);
    const ovBody = overview.json() as {
      stats: { totalSlots: number; activeSlots: number };
      notices: Array<{ id: number }>;
    };
    assert.equal(ovBody.stats.totalSlots, 18);
    assert.ok(ovBody.stats.activeSlots >= 2);
    assert.ok(ovBody.notices.some((n) => n.id === noticeId));

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/admin/town/notices/${noticeId}`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
    });
    assert.equal(del.statusCode, 200);
  });

  it('管理员钱包管理：列表/搜索（含未初始化用户）、加扣币、防负防非法、鉴权与流水倒序', async () => {
    const admin = createUserWithSession('WalletAdmin', 'wallet-admin@example.com', 'admin');
    const freshUser = createUserWithSession('FreshResident', 'fresh-res@example.com');
    const otherUser = createUserWithSession('OtherResident', 'other-res@example.com');

    // 1. 非管理员调用返回 403
    const forbiddenList = await app.inject({
      method: 'GET',
      url: '/api/admin/town/wallets',
      headers: { cookie: freshUser.cookie },
    });
    assert.equal(forbiddenList.statusCode, 403);

    const forbiddenLedger = await app.inject({
      method: 'GET',
      url: `/api/admin/town/wallets/${freshUser.id}/ledger`,
      headers: { cookie: freshUser.cookie },
    });
    assert.equal(forbiddenLedger.statusCode, 403);

    const forbiddenAdjust = await app.inject({
      method: 'POST',
      url: `/api/admin/town/wallets/${freshUser.id}/adjust`,
      headers: { cookie: freshUser.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { delta: 100, note: '越权测试' },
    });
    assert.equal(forbiddenAdjust.statusCode, 403);

    // 2. 管理员查询与搜索钱包列表（含未初始化钱包用户）
    const listAll = await app.inject({
      method: 'GET',
      url: '/api/admin/town/wallets?page=1&size=50',
      headers: { cookie: admin.cookie },
    });
    assert.equal(listAll.statusCode, 200);
    const listAllBody = listAll.json() as {
      ok: boolean;
      total: number;
      items: Array<{
        user_id: number;
        nickname: string;
        email: string;
        coins: number;
        total_earned: number;
        wallet_initialized: boolean;
      }>;
    };
    assert.equal(listAllBody.ok, true);
    const freshEntry = listAllBody.items.find((u) => u.user_id === freshUser.id);
    assert.ok(freshEntry);
    assert.equal(freshEntry.coins, 100);
    assert.equal(freshEntry.total_earned, 100);
    assert.equal(freshEntry.wallet_initialized, false);

    // 按昵称搜索
    const searchNick = await app.inject({
      method: 'GET',
      url: '/api/admin/town/wallets?q=FreshResident',
      headers: { cookie: admin.cookie },
    });
    assert.equal(searchNick.statusCode, 200);
    const searchNickBody = searchNick.json() as { total: number; items: Array<{ user_id: number }> };
    assert.equal(searchNickBody.total, 1);
    assert.equal(searchNickBody.items[0].user_id, freshUser.id);

    // 按邮箱模糊搜索
    const searchEmail = await app.inject({
      method: 'GET',
      url: '/api/admin/town/wallets?q=other-res@',
      headers: { cookie: admin.cookie },
    });
    assert.equal(searchEmail.statusCode, 200);
    assert.equal((searchEmail.json() as { items: Array<{ user_id: number }> }).items[0].user_id, otherUser.id);

    // 按数字 ID 精确搜索
    const searchId = await app.inject({
      method: 'GET',
      url: `/api/admin/town/wallets?q=${freshUser.id}`,
      headers: { cookie: admin.cookie },
    });
    assert.equal(searchId.statusCode, 200);
    assert.ok(
      (searchId.json() as { items: Array<{ user_id: number }> }).items.some(
        (u) => u.user_id === freshUser.id,
      ),
    );

    // 3. 非法 delta（0、小数、超界、非数字）全部被 400 拒绝
    for (const badDelta of [0, 12.5, -0.1, 1_000_001, -1_000_001, '100', null]) {
      const badRes = await app.inject({
        method: 'POST',
        url: `/api/admin/town/wallets/${freshUser.id}/adjust`,
        headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
        payload: { delta: badDelta },
      });
      assert.equal(badRes.statusCode, 400, `delta=${String(badDelta)} 应返回 400`);
    }

    // 4. 扣至负数被 400 拒绝且不会误建钱包（事务回滚）
    const overDeduct = await app.inject({
      method: 'POST',
      url: `/api/admin/town/wallets/${freshUser.id}/adjust`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { delta: -150, note: '尝试扣成负数' },
    });
    assert.equal(overDeduct.statusCode, 400);

    const db = getDb();
    const stillNoWallet = db
      .prepare('SELECT user_id FROM town_wallets WHERE user_id = ?')
      .get(freshUser.id);
    assert.equal(stillNoWallet, undefined);

    // 5. 管理员加币：自动初始化钱包、coins 与 total_earned 递增、写入 town_ledger 与 audit_logs
    const addRes = await app.inject({
      method: 'POST',
      url: `/api/admin/town/wallets/${freshUser.id}/adjust`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { delta: 500, note: '  活动奖励  ' },
    });
    assert.equal(addRes.statusCode, 200);
    const addBody = addRes.json() as {
      ok: boolean;
      before_coins: number;
      coins: number;
      delta: number;
      note: string;
      wallet: { coins: number; total_earned: number; wallet_initialized: boolean };
    };
    assert.equal(addBody.ok, true);
    assert.equal(addBody.before_coins, 100);
    assert.equal(addBody.coins, 600);
    assert.equal(addBody.delta, 500);
    assert.equal(addBody.note, '活动奖励');
    assert.equal(addBody.wallet.coins, 600);
    assert.equal(addBody.wallet.total_earned, 600);
    assert.equal(addBody.wallet.wallet_initialized, true);

    const auditRow = db
      .prepare(
        `SELECT actor_id, action, target_type, target_id, detail
           FROM audit_logs
          WHERE action = 'admin.town.wallet.adjust' AND target_id = ?
          ORDER BY id DESC
          LIMIT 1`,
      )
      .get(String(freshUser.id)) as
      | { actor_id: number; action: string; target_type: string; target_id: string; detail: string }
      | undefined;
    assert.ok(auditRow);
    assert.equal(auditRow.actor_id, admin.id);
    assert.equal(auditRow.target_type, 'town_wallet');
    const detail = JSON.parse(auditRow.detail) as {
      beforeCoins: number;
      afterCoins: number;
      delta: number;
      note: string;
    };
    assert.equal(detail.beforeCoins, 100);
    assert.equal(detail.afterCoins, 600);
    assert.equal(detail.delta, 500);
    assert.equal(detail.note, '活动奖励');

    // 6. 管理员扣币成功（coins 减少，total_earned 不变），再次超扣被拒
    const subRes = await app.inject({
      method: 'POST',
      url: `/api/admin/town/wallets/${freshUser.id}/adjust`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { delta: -250, note: '违规扣回' },
    });
    assert.equal(subRes.statusCode, 200);
    const subBody = subRes.json() as {
      before_coins: number;
      coins: number;
      wallet: { coins: number; total_earned: number };
    };
    assert.equal(subBody.before_coins, 600);
    assert.equal(subBody.coins, 350);
    assert.equal(subBody.wallet.total_earned, 600);

    const overDeduct2 = await app.inject({
      method: 'POST',
      url: `/api/admin/town/wallets/${freshUser.id}/adjust`,
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { delta: -351 },
    });
    assert.equal(overDeduct2.statusCode, 400);

    // 7. 查询用户流水：按 created_at DESC, id DESC 倒序返回，包含最新扣币、加币与欢迎礼
    const ledgerRes = await app.inject({
      method: 'GET',
      url: `/api/admin/town/wallets/${freshUser.id}/ledger?limit=20`,
      headers: { cookie: admin.cookie },
    });
    assert.equal(ledgerRes.statusCode, 200);
    const ledgerBody = ledgerRes.json() as {
      ok: boolean;
      wallet: { user_id: number; coins: number; total_earned: number; wallet_initialized: boolean };
      items: Array<{
        id: number;
        delta: number;
        balance_after: number;
        reason: string;
        ref_id: string | null;
        created_at: number;
      }>;
    };
    assert.equal(ledgerBody.ok, true);
    assert.equal(ledgerBody.wallet.coins, 350);
    assert.equal(ledgerBody.wallet.total_earned, 600);
    assert.equal(ledgerBody.wallet.wallet_initialized, true);
    assert.equal(ledgerBody.items.length, 3);

    // 校验倒序排列
    assert.equal(ledgerBody.items[0].reason, 'admin_adjust');
    assert.equal(ledgerBody.items[0].delta, -250);
    assert.equal(ledgerBody.items[0].balance_after, 350);
    assert.equal(ledgerBody.items[0].ref_id, `admin:${admin.id} | 违规扣回`);

    assert.equal(ledgerBody.items[1].reason, 'admin_adjust');
    assert.equal(ledgerBody.items[1].delta, 500);
    assert.equal(ledgerBody.items[1].balance_after, 600);
    assert.equal(ledgerBody.items[1].ref_id, `admin:${admin.id} | 活动奖励`);

    assert.equal(ledgerBody.items[2].reason, 'welcome_bonus');
    assert.equal(ledgerBody.items[2].delta, 100);
    assert.equal(ledgerBody.items[2].balance_after, 100);
    assert.ok(ledgerBody.items[0].id > ledgerBody.items[1].id);
    assert.ok(ledgerBody.items[1].id > ledgerBody.items[2].id);

    // 不存在用户返回 404
    const missingLedger = await app.inject({
      method: 'GET',
      url: '/api/admin/town/wallets/999999/ledger',
      headers: { cookie: admin.cookie },
    });
    assert.equal(missingLedger.statusCode, 404);
  });
});
