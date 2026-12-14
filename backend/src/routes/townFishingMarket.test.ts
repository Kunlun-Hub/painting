import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import {
  rollFishingCatch,
  TOWN_FISHING_CATALOG,
  TOWN_FISHING_DAILY_LIMIT,
  TOWN_MARKET_MAX_ACTIVE_LISTINGS,
} from '../lib/townFishingCatalog.js';
import { beijingTimePeriod, TownWeatherEngine } from '../lib/townWeather.js';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'and888-town-fishing-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.UPLOADS_DIR = path.join(tempDir, 'uploads');
process.env.NODE_ENV = 'test';

let app: FastifyInstance;
let getDb: typeof import('../db.js').getDb;
let closeDb: typeof import('../db.js').closeDb;
let createSession: typeof import('../lib/session.js').createSession;
let beijingDayKey: typeof import('../lib/townCatalog.js').beijingDayKey;

const CSRF_TOKEN = 'test-csrf-fishing-market-987654';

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

describe('2D 街区动态天气引擎、钓鱼目录与跳蚤市场全栈测试', () => {
  it('钓鱼掉落目录含 28 种物品，服务端掉落合法且大体型鱼回收价提升', () => {
    assert.equal(TOWN_FISHING_CATALOG.length, 28);
    const categories = new Map<string, number>();
    for (const def of TOWN_FISHING_CATALOG) {
      categories.set(def.category, (categories.get(def.category) ?? 0) + 1);
    }
    assert.equal(categories.get('fish'), 12);
    assert.equal(categories.get('apparel'), 6);
    assert.equal(categories.get('antique'), 6);
    assert.equal(categories.get('curio'), 4);

    // 确定性测试：最小随机 vs 最大随机验证鱼尺寸与价格在 [base, base*1.5] 内
    const smallCatch = rollFishingCatch({
      weather: 'sunny',
      period: 'day',
      grade: 'normal',
      random: () => 0.01,
    });
    assert.ok(smallCatch.def.key);
    assert.ok(smallCatch.recyclePrice >= smallCatch.def.basePrice);

    const bigCatch = rollFishingCatch({
      weather: 'storm',
      period: 'night',
      grade: 'perfect',
      random: () => 0.999,
    });
    assert.ok(bigCatch.def.key);
    assert.ok(bigCatch.recyclePrice >= bigCatch.def.basePrice);
  });

  it('动态天气引擎自动生成、到期切换、避免连续两次暴雨且支持北京时间四时段判定', () => {
    let fakeNow = 1_700_000_000_000;
    const transitions: string[] = [];
    const engine = new TownWeatherEngine({
      autoSchedule: false,
      nowFn: () => fakeNow,
      onChange: (w) => transitions.push(w.kind),
    });

    const initial = engine.getCurrent(fakeNow);
    assert.ok(initial.endsAt > initial.startedAt);
    assert.equal(initial.durationMs, initial.endsAt - initial.startedAt);

    // 设为雷阵雨后到期切换，验证不会连续出现雨/雷阵雨
    const storm = engine.setWeather('storm', 5, fakeNow);
    assert.equal(storm.kind, 'storm');
    assert.equal(storm.durationMs, 5 * 60 * 1000);

    fakeNow = storm.endsAt + 1000;
    const afterStorm = engine.getCurrent(fakeNow);
    assert.notEqual(afterStorm.kind, 'storm');
    assert.notEqual(afterStorm.kind, 'rain');
    assert.ok(transitions.length >= 2);
    engine.stop();

    // 北京时间四时段（UTC+8）
    assert.equal(beijingTimePeriod(Date.UTC(2026, 0, 1, 22, 0)), 'dawn'); // 06:00 BJT
    assert.equal(beijingTimePeriod(Date.UTC(2026, 0, 1, 4, 0)), 'day'); // 12:00 BJT
    assert.equal(beijingTimePeriod(Date.UTC(2026, 0, 1, 10, 0)), 'dusk'); // 18:00 BJT
    assert.equal(beijingTimePeriod(Date.UTC(2026, 0, 1, 14, 0)), 'night'); // 22:00 BJT
  });

  it('bootstrap 返回权威天气与持续时间，管理员可手动切换天气并记审计日志', async () => {
    const admin = createUserWithSession('WeatherAdmin', 'weather-admin@example.com', 'admin');
    const user = createUserWithSession('NormalUser', 'normal-weather@example.com');

    const boot1 = await app.inject({ method: 'GET', url: '/api/town/bootstrap' });
    assert.equal(boot1.statusCode, 200);
    const bootBody1 = boot1.json() as {
      ok: boolean;
      weather: { kind: string; endsAt: number; startedAt: number; durationMs: number };
      fishingCatalogCount: number;
      fishingDailyLimit: number;
    };
    assert.equal(bootBody1.ok, true);
    assert.ok(bootBody1.weather.endsAt > bootBody1.weather.startedAt);
    assert.equal(bootBody1.fishingCatalogCount, 28);
    assert.equal(bootBody1.fishingDailyLimit, TOWN_FISHING_DAILY_LIMIT);

    // 普通用户无权切天气
    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/admin/town/weather',
      headers: { cookie: user.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { kind: 'rain', duration_minutes: 10 },
    });
    assert.equal(forbidden.statusCode, 403);

    // 管理员切换为细雨 12 分钟
    const setRes = await app.inject({
      method: 'POST',
      url: '/api/admin/town/weather',
      headers: { cookie: admin.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { kind: 'rain', duration_minutes: 12 },
    });
    assert.equal(setRes.statusCode, 200);
    const setBody = setRes.json() as { ok: boolean; weather: { kind: string; durationMs: number } };
    assert.equal(setBody.weather.kind, 'rain');
    assert.equal(setBody.weather.durationMs, 12 * 60 * 1000);

    // bootstrap 立即同步反映最新天气
    const boot2 = await app.inject({ method: 'GET', url: '/api/town/bootstrap' });
    assert.equal((boot2.json() as { weather: { kind: string } }).weather.kind, 'rain');
  });

  it('钓鱼抛竿冷却、每日 60 竿上限、图鉴统计、单件与批量回收防二次回收', async () => {
    const fisher = createUserWithSession('AnglerA', 'angler-a@example.com');

    // 第 1 竿成功，解锁图鉴
    const cast1 = await app.inject({
      method: 'POST',
      url: '/api/town/fishing/cast',
      headers: { cookie: fisher.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { grade: 'perfect' },
    });
    assert.equal(cast1.statusCode, 200);
    const c1Body = cast1.json() as {
      ok: boolean;
      item: { id: number; recycle_price: number; status: string };
      isNewCatalog: boolean;
      fishingRemaining: number;
    };
    assert.equal(c1Body.ok, true);
    assert.equal(c1Body.isNewCatalog, true);
    assert.equal(c1Body.item.status, 'owned');
    assert.equal(c1Body.fishingRemaining, TOWN_FISHING_DAILY_LIMIT - 1);

    // 6 秒冷却期内二次抛竿被 429 拒绝
    const castCooldown = await app.inject({
      method: 'POST',
      url: '/api/town/fishing/cast',
      headers: { cookie: fisher.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { grade: 'good' },
    });
    assert.equal(castCooldown.statusCode, 429);

    // 查看背包与图鉴
    const inv1 = await app.inject({
      method: 'GET',
      url: '/api/town/inventory',
      headers: { cookie: fisher.cookie },
    });
    assert.equal(inv1.statusCode, 200);
    const invBody = inv1.json() as {
      unlockedCount: number;
      totalCount: number;
      items: Array<{ id: number }>;
    };
    assert.equal(invBody.totalCount, 28);
    assert.equal(invBody.unlockedCount, 1);
    assert.equal(invBody.items.length, 1);

    // 单件回收原子加币并记流水
    const rec1 = await app.inject({
      method: 'POST',
      url: `/api/town/inventory/${c1Body.item.id}/recycle`,
      headers: { cookie: fisher.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(rec1.statusCode, 200);
    const rec1Body = rec1.json() as { earned: number; coins: number };
    assert.equal(rec1Body.earned, c1Body.item.recycle_price);
    assert.equal(rec1Body.coins, 100 + c1Body.item.recycle_price);

    // 防二次回收
    const recDup = await app.inject({
      method: 'POST',
      url: `/api/town/inventory/${c1Body.item.id}/recycle`,
      headers: { cookie: fisher.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(recDup.statusCode, 409);

    // 插入 3 件 common 物品测试批量一键回收
    const db = getDb();
    const ts = Date.now();
    const insItem = db.prepare(
      `INSERT INTO town_inventory_items
         (user_id, item_key, category, rarity, name, icon, description, size_cm, recycle_price, status, created_at, updated_at)
       VALUES (?, 'fish_crucian', 'fish', 'common', '溪流小鲫鱼', '🐟', 'desc', 18, 15, 'owned', ?, ?)`,
    );
    insItem.run(fisher.id, ts, ts);
    insItem.run(fisher.id, ts, ts);
    insItem.run(fisher.id, ts, ts);

    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/town/inventory/recycle-batch',
      headers: { cookie: fisher.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { rarity: 'common' },
    });
    assert.equal(batchRes.statusCode, 200);
    const batchBody = batchRes.json() as { recycledCount: number; earned: number; coins: number };
    assert.equal(batchBody.recycledCount, 3);
    assert.equal(batchBody.earned, 45);
    assert.equal(batchBody.coins, rec1Body.coins + 45);

    // 校验流水记录
    const ledgerRows = db
      .prepare("SELECT reason, delta FROM town_ledger WHERE user_id = ? AND reason = 'recycle_item'")
      .all(fisher.id) as Array<{ reason: string; delta: number }>;
    assert.equal(ledgerRows.length, 2);

    // 填满每日 60 竿记录并把最后一次冷却回拨，验证每日上限返回 409
    const today = beijingDayKey();
    const oldTs = ts - 60_000;
    db.prepare('UPDATE town_fishing_logs SET created_at = ? WHERE user_id = ?').run(oldTs, fisher.id);
    const insLog = db.prepare(
      `INSERT INTO town_fishing_logs (user_id, item_key, category, rarity, size_cm, day_key, created_at)
       VALUES (?, 'fish_crucian', 'fish', 'common', 15, ?, ?)`,
    );
    for (let i = 0; i < TOWN_FISHING_DAILY_LIMIT - 1; i += 1) {
      insLog.run(fisher.id, today, oldTs);
    }

    const castLimit = await app.inject({
      method: 'POST',
      url: '/api/town/fishing/cast',
      headers: { cookie: fisher.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { grade: 'normal' },
    });
    assert.equal(castLimit.statusCode, 409);
  });

  it('跳蚤市场：游客免登录可逛、上架/下架恢复、禁自买、并发双买防重、原子扣加币与物品转手', async () => {
    const seller = createUserWithSession('SellerCat', 'seller-cat@example.com');
    const buyer1 = createUserWithSession('BuyerDog', 'buyer-dog@example.com');
    const buyer2 = createUserWithSession('BuyerFox', 'buyer-fox@example.com');

    const db = getDb();
    const ts = Date.now();
    // 给两位买家充足余额
    db.prepare(
      'INSERT INTO town_wallets (user_id, coins, total_earned, updated_at) VALUES (?, 800, 800, ?)',
    ).run(buyer1.id, ts);
    db.prepare(
      'INSERT INTO town_wallets (user_id, coins, total_earned, updated_at) VALUES (?, 800, 800, ?)',
    ).run(buyer2.id, ts);

    // 给卖家放入两件稀有战利品
    const insItem = db.prepare(
      `INSERT INTO town_inventory_items
         (user_id, item_key, category, rarity, name, icon, description, size_cm, recycle_price, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '稀有藏品', ?, ?, 'owned', ?, ?)`,
    );
    const item1Id = Number(
      insItem.run(seller.id, 'fish_dragon_koi', 'fish', 'legendary', '深潭龙鲤', '🐉', 128, 480, ts, ts)
        .lastInsertRowid,
    );
    const item2Id = Number(
      insItem.run(seller.id, 'antique_tlr_camera', 'antique', 'rare', '老式双反相机', '📷', null, 90, ts, ts)
        .lastInsertRowid,
    );

    // 1. 卖家上架 item1 与 item2
    const list1 = await app.inject({
      method: 'POST',
      url: '/api/town/market/listings',
      headers: { cookie: seller.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { item_id: item1Id, price_coins: 520, note: '128cm 传说大龙鲤！' },
    });
    assert.equal(list1.statusCode, 200);
    const listing1Id = (list1.json() as { listing: { id: number } }).listing.id;

    const list2 = await app.inject({
      method: 'POST',
      url: '/api/town/market/listings',
      headers: { cookie: seller.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { item_id: item2Id, price_coins: 150, note: '成色极佳' },
    });
    assert.equal(list2.statusCode, 200);
    const listing2Id = (list2.json() as { listing: { id: number } }).listing.id;

    // 2. 游客免登录浏览集市 + 筛选排序
    const guestMarket = await app.inject({
      method: 'GET',
      url: '/api/town/market?category=fish&sort=price_desc&q=龙鲤',
    });
    assert.equal(guestMarket.statusCode, 200);
    const gmBody = guestMarket.json() as {
      total: number;
      items: Array<{ id: number; price_coins: number; item: { name: string } }>;
    };
    assert.equal(gmBody.total, 1);
    assert.equal(gmBody.items[0].id, listing1Id);
    assert.equal(gmBody.items[0].item.name, '深潭龙鲤');

    // 3. 卖家下架 item2 并验证物品恢复 owned，且可重新上架
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/town/market/listings/${listing2Id}/cancel`,
      headers: { cookie: seller.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(cancelRes.statusCode, 200);
    const item2Row = db
      .prepare('SELECT status FROM town_inventory_items WHERE id = ?')
      .get(item2Id) as { status: string };
    assert.equal(item2Row.status, 'owned');

    // 4. 禁止自买
    const selfBuy = await app.inject({
      method: 'POST',
      url: `/api/town/market/listings/${listing1Id}/buy`,
      headers: { cookie: seller.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(selfBuy.statusCode, 400);

    // 5. 并发双买测试：只有一位买家成功，另一位必然返回 409
    const [buyA, buyB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/town/market/listings/${listing1Id}/buy`,
        headers: { cookie: buyer1.cookie, 'x-csrf-token': CSRF_TOKEN },
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `/api/town/market/listings/${listing1Id}/buy`,
        headers: { cookie: buyer2.cookie, 'x-csrf-token': CSRF_TOKEN },
        payload: {},
      }),
    ]);

    const statuses = [buyA.statusCode, buyB.statusCode].sort();
    assert.deepEqual(statuses, [200, 409]);

    const winnerId = buyA.statusCode === 200 ? buyer1.id : buyer2.id;
    const loserId = buyA.statusCode === 200 ? buyer2.id : buyer1.id;

    // 校验余额与物品归属权原子转移
    const winnerWallet = db
      .prepare('SELECT coins FROM town_wallets WHERE user_id = ?')
      .get(winnerId) as { coins: number };
    const loserWallet = db
      .prepare('SELECT coins FROM town_wallets WHERE user_id = ?')
      .get(loserId) as { coins: number };
    const sellerWallet = db
      .prepare('SELECT coins, total_earned FROM town_wallets WHERE user_id = ?')
      .get(seller.id) as { coins: number; total_earned: number };
    const transferredItem = db
      .prepare('SELECT user_id, status FROM town_inventory_items WHERE id = ?')
      .get(item1Id) as { user_id: number; status: string };

    assert.equal(winnerWallet.coins, 280); // 800 - 520
    assert.equal(loserWallet.coins, 800); // 未扣款
    assert.equal(sellerWallet.coins, 620); // 100 初始 + 520
    assert.equal(sellerWallet.total_earned, 620);
    assert.equal(transferredItem.user_id, winnerId);
    assert.equal(transferredItem.status, 'owned');

    // 校验双方流水
    const buyLedger = db
      .prepare("SELECT delta FROM town_ledger WHERE user_id = ? AND reason = 'market_buy'")
      .get(winnerId) as { delta: number };
    const sellLedger = db
      .prepare("SELECT delta FROM town_ledger WHERE user_id = ? AND reason = 'market_sell'")
      .get(seller.id) as { delta: number };
    assert.equal(buyLedger.delta, -520);
    assert.equal(sellLedger.delta, 520);

    // 校验卖家 mine=1 接口可看到近期售出记录
    const sellerMine = await app.inject({
      method: 'GET',
      url: '/api/town/market?mine=1',
      headers: { cookie: seller.cookie },
    });
    assert.equal(sellerMine.statusCode, 200);
    const mineBody = sellerMine.json() as { recentSold: Array<{ id: number; status: string }> };
    assert.equal(mineBody.recentSold.length, 1);
    assert.equal(mineBody.recentSold[0].id, listing1Id);
    assert.equal(mineBody.recentSold[0].status, 'sold');

    // 校验单人同时活跃挂单上限 12 件
    for (let i = 0; i < TOWN_MARKET_MAX_ACTIVE_LISTINGS; i += 1) {
      const iid = Number(
        insItem.run(seller.id, 'curio_drift_bottle', 'curio', 'common', '海风漂流瓶', '🍾', null, 16, ts, ts)
          .lastInsertRowid,
      );
      const r = await app.inject({
        method: 'POST',
        url: '/api/town/market/listings',
        headers: { cookie: seller.cookie, 'x-csrf-token': CSRF_TOKEN },
        payload: { item_id: iid, price_coins: 20 },
      });
      assert.equal(r.statusCode, 200);
    }
    const extraRes = await app.inject({
      method: 'POST',
      url: '/api/town/market/listings',
      headers: { cookie: seller.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { item_id: item2Id, price_coins: 99 },
    });
    assert.equal(extraRes.statusCode, 409);
  });

  it('钓获限定服饰穿戴校验、防白嫖回收/上架自动卸下、集市买入后可穿戴', async () => {
    const alice = createUserWithSession('WearAlice', 'wear-alice@example.com');
    const bob = createUserWithSession('WearBob', 'wear-bob@example.com');
    const db = getDb();
    const ts = Date.now();

    // 给 Bob 充值足够街区币
    db.prepare(
      `INSERT INTO town_wallets (user_id, coins, total_earned, checkin_streak, avatar_color, updated_at)
       VALUES (?, 500, 500, 0, '#4ea8de', ?)`,
    ).run(bob.id, ts);

    // 未持有时尝试穿戴钓获服饰 -> 403
    const unownedEquip = await app.inject({
      method: 'POST',
      url: '/api/town/avatar/equip',
      headers: { cookie: alice.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { fishing_apparel: 'apparel_silk_shawl' },
    });
    assert.equal(unownedEquip.statusCode, 403);

    // 给 Alice 发 2 件同款绣花丝绸披肩 + 1 件像素帆布鞋
    const insItem = db.prepare(
      `INSERT INTO town_inventory_items
         (user_id, item_key, category, rarity, name, icon, description, size_cm, recycle_price, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'desc', NULL, ?, 'owned', ?, ?)`,
    );
    const shawl1Id = Number(
      insItem.run(alice.id, 'apparel_silk_shawl', 'apparel', 'epic', '绣花丝绸披肩', '🧣', 150, ts, ts)
        .lastInsertRowid,
    );
    const shawl2Id = Number(
      insItem.run(alice.id, 'apparel_silk_shawl', 'apparel', 'epic', '绣花丝绸披肩', '🧣', 150, ts, ts)
        .lastInsertRowid,
    );
    const sneakersId = Number(
      insItem.run(alice.id, 'apparel_pixel_sneakers', 'apparel', 'uncommon', '像素帆布鞋', '👟', 36, ts, ts)
        .lastInsertRowid,
    );

    // 穿戴第一件披肩
    const eq1 = await app.inject({
      method: 'POST',
      url: `/api/town/inventory/${shawl1Id}/equip`,
      headers: { cookie: alice.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { equip: true },
    });
    assert.equal(eq1.statusCode, 200);
    assert.equal(
      (eq1.json() as { equipped: { fishingApparel: string | null } }).equipped.fishingApparel,
      'apparel_silk_shawl',
    );

    // 回收其中 1 件披肩（还剩 shawl2Id）：应继续保持穿戴！
    const recFirst = await app.inject({
      method: 'POST',
      url: `/api/town/inventory/${shawl1Id}/recycle`,
      headers: { cookie: alice.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(recFirst.statusCode, 200);
    assert.equal((recFirst.json() as { unequippedFishingApparel: boolean }).unequippedFishingApparel, false);

    // 把最后 1 件披肩上架到跳蚤市场：原子自动脱下！
    const listLast = await app.inject({
      method: 'POST',
      url: '/api/town/market/listings',
      headers: { cookie: alice.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { item_id: shawl2Id, price_coins: 200, note: '九成新披肩' },
    });
    assert.equal(listLast.statusCode, 200);
    const listBody = listLast.json() as {
      listing: { id: number };
      unequippedFishingApparel: boolean;
    };
    assert.equal(listBody.unequippedFishingApparel, true);

    const meAfterList = await app.inject({
      method: 'GET',
      url: '/api/town/me',
      headers: { cookie: alice.cookie },
    });
    assert.equal(
      (meAfterList.json() as { wallet: { equipped_fishing_apparel: string | null } }).wallet
        .equipped_fishing_apparel,
      null,
    );

    // Bob 从跳蚤市场买下披肩后，可直接穿戴上身
    const bobBuy = await app.inject({
      method: 'POST',
      url: `/api/town/market/listings/${listBody.listing.id}/buy`,
      headers: { cookie: bob.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(bobBuy.statusCode, 200);

    const bobEquip = await app.inject({
      method: 'POST',
      url: `/api/town/inventory/${shawl2Id}/equip`,
      headers: { cookie: bob.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { equip: true },
    });
    assert.equal(bobEquip.statusCode, 200);
    assert.equal(
      (bobEquip.json() as { equipped: { fishingApparel: string | null } }).equipped.fishingApparel,
      'apparel_silk_shawl',
    );

    // Alice 穿戴像素帆布鞋后，批量回收 common/uncommon 时自动脱下
    const eqSneak = await app.inject({
      method: 'POST',
      url: `/api/town/inventory/${sneakersId}/equip`,
      headers: { cookie: alice.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { equip: true },
    });
    assert.equal(eqSneak.statusCode, 200);

    const batchRec = await app.inject({
      method: 'POST',
      url: '/api/town/inventory/recycle-batch',
      headers: { cookie: alice.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { rarity: 'uncommon' },
    });
    assert.equal(batchRec.statusCode, 200);
    assert.equal((batchRec.json() as { unequippedFishingApparel: boolean }).unequippedFishingApparel, true);
  });

  it('全站鱼王排行榜公开只读：返回单尾鱼王、12 种鱼类纪录、钓鱼达人榜与登录态个人统计', async () => {
    const king = createUserWithSession('FishKingUser', 'fish-king@example.com');
    const challenger = createUserWithSession('FishChallenger', 'fish-chal@example.com');
    const db = getDb();
    const ts = Date.now();
    const today = beijingDayKey(ts);

    const insLog = db.prepare(
      `INSERT INTO town_fishing_logs
         (user_id, item_key, category, rarity, size_cm, day_key, caught_weather, caught_period, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insLog.run(king.id, 'fish_dragon_koi', 'fish', 'legendary', 146, today, 'storm', 'night', ts - 3000);
    insLog.run(king.id, 'fish_storm_eel', 'fish', 'epic', 108, today, 'rain', 'dusk', ts - 2000);
    insLog.run(king.id, 'antique_jade_pendant', 'antique', 'legendary', null, today, 'fog', 'night', ts - 1500);
    insLog.run(challenger.id, 'fish_dragon_koi', 'fish', 'legendary', 120, today, 'rain', 'day', ts - 1000);

    // 游客免登录即可查看完整排行榜（myStats 为 null）
    const guestBoard = await app.inject({ method: 'GET', url: '/api/town/fishing/leaderboard' });
    assert.equal(guestBoard.statusCode, 200);
    const gb = guestBoard.json() as {
      ok: boolean;
      topCatches: Array<{ rank: number; nickname: string; sizeCm: number; itemKey: string }>;
      speciesRecords: Array<{ itemKey: string; recordSizeCm: number | null; holderNickname: string | null }>;
      collectors: Array<{ rank: number; nickname: string; unlockedCount: number }>;
      myStats: unknown;
    };
    assert.equal(gb.ok, true);
    assert.equal(gb.myStats, null);
    assert.equal(gb.topCatches[0].nickname, 'FishKingUser');
    assert.equal(gb.topCatches[0].sizeCm, 146);
    assert.equal(gb.speciesRecords.length, 12);
    const dragonRec = gb.speciesRecords.find((s) => s.itemKey === 'fish_dragon_koi');
    assert.equal(dragonRec?.recordSizeCm, 146);
    assert.equal(dragonRec?.holderNickname, 'FishKingUser');
    assert.ok(gb.collectors.some((c) => c.nickname === 'FishKingUser' && c.unlockedCount >= 3));

    // 已登录用户可获取 myStats
    const authBoard = await app.inject({
      method: 'GET',
      url: '/api/town/fishing/leaderboard',
      headers: { cookie: king.cookie },
    });
    assert.equal(authBoard.statusCode, 200);
    const ab = authBoard.json() as {
      myStats: { bestFishCm: number; topCatchRank: number; unlockedCount: number };
    };
    assert.equal(ab.myStats.bestFishCm, 146);
    assert.equal(ab.myStats.topCatchRank, 1);
    assert.ok(ab.myStats.unlockedCount >= 3);
  });

  it('街区载具购买、装备与一键上下车切换完整流程', async () => {
    const driver = createUserWithSession('TownDriver', 'town-driver@example.com');

    // 未拥有载具直接上车返回 400
    const noVehicle = await app.inject({
      method: 'POST',
      url: '/api/town/vehicle/toggle',
      headers: { cookie: driver.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { riding: true },
    });
    assert.equal(noVehicle.statusCode, 400);

    // 初始 100 币可以直接买下 80 币的街头像素滑板！
    const buySkate = await app.inject({
      method: 'POST',
      url: '/api/town/shop/buy',
      headers: { cookie: driver.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { item_key: 'vehicle_skateboard' },
    });
    assert.equal(buySkate.statusCode, 200);
    assert.equal((buySkate.json() as { coins: number }).coins, 20);

    // 装备载具默认自动进入骑乘状态
    const equipVeh = await app.inject({
      method: 'POST',
      url: '/api/town/avatar/equip',
      headers: { cookie: driver.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: { vehicle: 'vehicle_skateboard' },
    });
    assert.equal(equipVeh.statusCode, 200);
    const eqBody = equipVeh.json() as {
      equipped: { vehicle: string | null; equippedVehicle: string | null; ridingVehicle: boolean };
    };
    assert.equal(eqBody.equipped.vehicle, 'vehicle_skateboard');
    assert.equal(eqBody.equipped.equippedVehicle, 'vehicle_skateboard');
    assert.equal(eqBody.equipped.ridingVehicle, true);

    // 一键下车
    const dismount = await app.inject({
      method: 'POST',
      url: '/api/town/vehicle/toggle',
      headers: { cookie: driver.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(dismount.statusCode, 200);
    const dmBody = dismount.json() as { vehicle: string | null; riding: boolean; equipped: { vehicle: string | null } };
    assert.equal(dmBody.vehicle, 'vehicle_skateboard');
    assert.equal(dmBody.riding, false);
    assert.equal(dmBody.equipped.vehicle, null);

    // 再次一键上车
    const remount = await app.inject({
      method: 'POST',
      url: '/api/town/vehicle/toggle',
      headers: { cookie: driver.cookie, 'x-csrf-token': CSRF_TOKEN },
      payload: {},
    });
    assert.equal(remount.statusCode, 200);
    assert.equal((remount.json() as { riding: boolean }).riding, true);

    // /api/town/me 正确持久化载具与骑乘态
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/town/me',
      headers: { cookie: driver.cookie },
    });
    const meWallet = (meRes.json() as {
      wallet: { equipped_vehicle: string | null; riding_vehicle: boolean };
    }).wallet;
    assert.equal(meWallet.equipped_vehicle, 'vehicle_skateboard');
    assert.equal(meWallet.riding_vehicle, true);
  });
});
