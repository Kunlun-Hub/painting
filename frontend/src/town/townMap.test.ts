import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BUILDINGS,
  DEFAULT_BILLBOARD_SLOTS,
  FOUNTAIN,
  getBillboardCollider,
  getBillboardFrontSpot,
  INTERACTIVE_SPOTS,
  isWalkablePoint,
  moveWithCollision,
  PARK_POND,
  PLAYER_RADIUS,
  POND_FISHING_PIER,
  TELEPORT_LANDMARKS,
  TOWN_SPAWN,
} from './townMap.js';

describe('2D 街区碰撞体积与安全通路自检', () => {
  it('默认出生点、全部小地图快捷传送点、所有门前入口与广告牌前安全站位均无碰撞重叠', () => {
    assert.equal(
      isWalkablePoint(TOWN_SPAWN.x, TOWN_SPAWN.y),
      true,
      `出生点 (${TOWN_SPAWN.x}, ${TOWN_SPAWN.y}) 不应与碰撞体重叠`,
    );

    for (const lm of TELEPORT_LANDMARKS) {
      assert.equal(
        isWalkablePoint(lm.x, lm.y),
        true,
        `快捷传送点 ${lm.name} (${lm.x}, ${lm.y}) 与实体碰撞重叠`,
      );
    }

    for (const spot of INTERACTIVE_SPOTS) {
      if (spot.kind === 'portal' || spot.kind === 'fishing') {
        assert.equal(
          isWalkablePoint(spot.x, spot.y),
          true,
          `入口/钓台坐标 ${spot.label} (${spot.x}, ${spot.y}) 与实体碰撞重叠`,
        );
      }
    }

    for (const slot of DEFAULT_BILLBOARD_SLOTS) {
      const front = getBillboardFrontSpot(slot);
      assert.equal(
        isWalkablePoint(front.x, front.y),
        true,
        `广告牌 ${slot.id} 正前方安全站位 (${front.x}, ${front.y}) 与实体碰撞重叠`,
      );
    }
  });

  it('全部 5 座主建筑墙体均不可穿透，且动物园门楼中间拱门可顺畅通行', () => {
    for (const b of BUILDINGS) {
      if (b.id === 'zoo-gate') {
        // 门楼左侧石柱/栅栏不可穿透
        const leftWallX = b.x + 60;
        const wallY = b.y + b.h - 24;
        assert.equal(isWalkablePoint(leftWallX, wallY), false, '动物园门楼左柱应不可穿过');
        // 门楼右侧石柱/栅栏不可穿透
        const rightWallX = b.x + b.w - 60;
        assert.equal(isWalkablePoint(rightWallX, wallY), false, '动物园门楼右柱应不可穿过');
        // 中间通道门洞可自由穿行
        let py = b.y - 30;
        for (let i = 0; i < 30; i += 1) {
          py = moveWithCollision(b.doorX, py, 0, 8).y;
        }
        assert.ok(py > b.y + b.h + 10, `动物园门楼中间通道应允许通行，实际停在 y=${py}`);
      } else {
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2 + 20;
        assert.equal(isWalkablePoint(cx, cy), false, `建筑 ${b.name} 墙体内部不应可站立`);
        // 从建筑正前方（门外）向北推撞墙体，不能穿透建筑底墙
        const startY = b.y + b.h + PLAYER_RADIUS + 20;
        const after = moveWithCollision(cx, startY, 0, -120);
        assert.ok(
          after.y >= b.y + b.h - 4,
          `建筑 ${b.name} 应阻挡正面穿墙，实际 y=${after.y} < 底边 ${b.y + b.h}`,
        );
      }
    }
  });

  it('全部 18 块路边广告牌底座均具备实体碰撞体积，不可直接穿过去', () => {
    assert.equal(DEFAULT_BILLBOARD_SLOTS.length, 18);
    for (const slot of DEFAULT_BILLBOARD_SLOTS) {
      const box = getBillboardCollider(slot);
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      assert.equal(isWalkablePoint(cx, cy), false, `广告牌 ${slot.id} 底座中心不应可穿透`);

      // 从正前方安全站位向上猛冲，必须被广告牌底座挡住
      const front = getBillboardFrontSpot(slot);
      const pushed = moveWithCollision(front.x, front.y, 0, -120);
      assert.ok(
        pushed.y >= box.y + box.h + PLAYER_RADIUS - 0.01,
        `广告牌 ${slot.id} 应阻挡正面穿透（pushed.y=${pushed.y}, expected>=${box.y + box.h + PLAYER_RADIUS}）`,
      );
    }

    // 验证同行相邻广告牌净通道宽度 >= 48px
    const rows = [
      ['ave-west-1', 'ave-west-2', 'ave-west-3'],
      ['ave-east-1', 'ave-east-2', 'ave-east-3'],
      ['gallery-1', 'gallery-2', 'gallery-3'],
      ['plaza-mega-west', 'plaza-mega-east'],
      ['arcade-1', 'arcade-2'],
      ['park-1', 'park-2', 'park-3'],
    ];
    const byId = new Map(DEFAULT_BILLBOARD_SLOTS.map((s) => [s.id, s]));
    for (const row of rows) {
      for (let i = 0; i < row.length - 1; i += 1) {
        const a = getBillboardCollider(byId.get(row[i])!);
        const b = getBillboardCollider(byId.get(row[i + 1])!);
        const gap = b.x - (a.x + a.w);
        assert.ok(
          gap >= 48,
          `广告牌 ${row[i]} 与 ${row[i + 1]} 之间净宽 ${gap}px 小于 48px`,
        );
      }
    }
  });

  it('中心喷泉与池塘水面不可踩入，但湖畔钓台木栈道允许自由走上去钓鱼', () => {
    // 喷泉不可进入
    assert.equal(
      isWalkablePoint(FOUNTAIN.x + FOUNTAIN.w / 2, FOUNTAIN.y + FOUNTAIN.h / 2),
      false,
      '中心喷泉池应不可进入',
    );
    const hitFountain = moveWithCollision(
      FOUNTAIN.x + FOUNTAIN.w / 2,
      FOUNTAIN.y + FOUNTAIN.h + PLAYER_RADIUS + 20,
      0,
      -80,
    );
    assert.ok(hitFountain.y >= FOUNTAIN.y + FOUNTAIN.h - 8 + PLAYER_RADIUS - 0.01);

    // 池塘左右与深水区不可踩入
    assert.equal(isWalkablePoint(PARK_POND.x + 50, PARK_POND.y + 60), false, '池塘西侧水面不可踩入');
    assert.equal(
      isWalkablePoint(PARK_POND.x + PARK_POND.w - 50, PARK_POND.y + 60),
      false,
      '池塘东侧水面不可踩入',
    );
    assert.equal(isWalkablePoint(520, PARK_POND.y + PARK_POND.h - 30), false, '池塘深水区不可踩入');

    // 木栈道钓台允许自由走上去，且走到木栈道尽头会被水面拦住
    const pierCenterX = POND_FISHING_PIER.x + POND_FISHING_PIER.w / 2;
    assert.equal(isWalkablePoint(pierCenterX, POND_FISHING_PIER.y + 12), true, '钓台入口应可站立');
    assert.equal(isWalkablePoint(pierCenterX, POND_FISHING_PIER.y + 28), true, '钓台木栈道前端应可站立');
    const walkToEdge = moveWithCollision(pierCenterX, POND_FISHING_PIER.y - 10, 0, 140);
    assert.ok(
      walkToEdge.y >= POND_FISHING_PIER.y + 20 && walkToEdge.y <= POND_FISHING_PIER.y + POND_FISHING_PIER.h,
      `沿木栈道向南走到尽头应停在钓台边缘而非掉入水池，实际 y=${walkToEdge.y}`,
    );
  });

  it('支持高速移动防穿模与斜向撞墙平滑沿边滑动', () => {
    // 贴着美术馆正门底墙斜向移动（向北被阻挡，同时向东顺滑滑动）
    const museum = BUILDINGS.find((b) => b.id === 'museum')!;
    const startX = museum.x + 120;
    const startY = museum.y + museum.h + PLAYER_RADIUS + 2;
    const slid = moveWithCollision(startX, startY, 45, -30);
    assert.ok(slid.x > startX + 40, `沿墙斜向移动应在 X 轴平滑滑动，实际 x=${slid.x}`);
    assert.ok(slid.y >= museum.y + museum.h - 2 + PLAYER_RADIUS - 0.01, 'Y 轴应紧贴建筑外墙不穿入');

    // 高速载具（单帧超大位移 160px）不可穿透广告牌底座
    const mega = DEFAULT_BILLBOARD_SLOTS[0];
    const box = getBillboardCollider(mega);
    const fastHit = moveWithCollision(box.x + box.w / 2, box.y + box.h + PLAYER_RADIUS + 24, 0, -160);
    assert.ok(
      fastHit.y >= box.y + box.h + PLAYER_RADIUS - 0.01,
      `高速载具移动不可穿模越过广告牌，实际 y=${fastHit.y}`,
    );
  });
});
