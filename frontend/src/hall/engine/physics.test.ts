import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCharacterBody,
  hexAxialToWorld,
  LTS_BASE_Y,
  LTS_HEX_INRADIUS,
  LTS_HEX_RADIUS,
  LTS_HEX_THICKNESS,
  LTS_LAYER_GAP,
  PhysicsWorld,
} from './physics';

function stepFrames(
  world: PhysicsWorld,
  body: ReturnType<typeof createCharacterBody>,
  input: Parameters<PhysicsWorld['stepCharacter']>[1],
  frames: number,
  dt = 1 / 60,
): void {
  for (let i = 0; i < frames; i++) {
    world.stepCharacter(body, input, dt);
  }
}

describe('PhysicsWorld 静态碰撞与角色移动', () => {
  it('AABB 墙体推离与防穿墙', () => {
    const world = new PhysicsWorld();
    // 地面 y ∈ [-0.4, 0]
    world.addBoxFromTransform([0, -0.2, 0], [20, 0.4, 20]);
    // 东墙 x ∈ [5, 5.6], y ∈ [0, 6]
    world.addBoxFromTransform([5.3, 3, 0], [0.6, 6, 20]);

    const body = createCharacterBody([4.0, 1.05, 0]);
    stepFrames(world, body, { moveX: 1, moveZ: 0 }, 90);

    // 胶囊半径 0.35，不能穿透 x = 5.0 的墙面
    assert.ok(body.pos.x <= 5.0 - body.radius + 1e-3, `x=${body.pos.x} 不应穿过墙面`);
    assert.ok(body.pos.x >= 5.0 - body.radius - 0.05, `x=${body.pos.x} 应紧贴墙面`);
    assert.equal(body.grounded, true);
  });

  it('沿墙斜向移动时平滑滑移不卡死', () => {
    const world = new PhysicsWorld();
    world.addBoxFromTransform([0, -0.2, 0], [20, 0.4, 20]);
    world.addBoxFromTransform([5.3, 3, 0], [0.6, 6, 20]);

    const body = createCharacterBody([4.6, 1.05, 0]);
    const startZ = body.pos.z;
    stepFrames(world, body, { moveX: 0.707, moveZ: 0.707 }, 60);

    assert.ok(body.pos.x <= 5.0 - body.radius + 1e-3, 'X 应被墙挡住');
    assert.ok(body.pos.z > startZ + 1.5, `沿墙滑移 Z 应明显前进，实际 z=${body.pos.z}`);
  });

  it('垂直圆柱体平滑推离并绕行', () => {
    const world = new PhysicsWorld();
    world.addBoxFromTransform([0, -0.2, 0], [20, 0.4, 20]);
    // 圆柱立柱：中心 (0, 0)，半径 0.8，高 8
    world.addCylinderFromTransform([0, 4, 0], 0.8, 8);

    const body = createCharacterBody([-1.6, 1.05, 0.25]);
    stepFrames(world, body, { moveX: 1, moveZ: 0 }, 90);

    const dist = Math.hypot(body.pos.x, body.pos.z);
    assert.ok(dist >= 0.8 + body.radius - 1e-3, `距圆柱中心距离 ${dist} 应 ≥ ${0.8 + body.radius}`);
    assert.ok(body.pos.z > 0.25, '偏心撞圆柱应沿切线滑开');
  });

  it('跳跃抛物线与安全落地', () => {
    const world = new PhysicsWorld();
    world.addBoxFromTransform([0, -0.2, 0], [20, 0.4, 20]);

    const body = createCharacterBody([0, 1.05, 0]);
    // 先落稳在地面
    stepFrames(world, body, { moveX: 0, moveZ: 0 }, 5);
    assert.equal(body.grounded, true);

    // 起跳
    world.stepCharacter(body, { moveX: 0, moveZ: 0, jump: true }, 1 / 60);
    assert.equal(body.grounded, false);
    assert.ok(body.vel.y > 3, '起跳应获得向上初速度');

    let peakY = body.pos.y;
    for (let i = 0; i < 120; i++) {
      world.stepCharacter(body, { moveX: 0, moveZ: 0 }, 1 / 60);
      if (body.pos.y > peakY) peakY = body.pos.y;
    }

    assert.ok(peakY > 1.8, `跳跃最高点应明显离地，实际 peakY=${peakY}`);
    assert.equal(body.grounded, true);
    assert.ok(Math.abs(body.pos.y - 1.05) < 1e-3, `落地后应回到脚底 y=0，实际 pos.y=${body.pos.y}`);
  });

  it('冻结与传送均同步清零速度且冻结期间位置不动', () => {
    const world = new PhysicsWorld();
    world.addBoxFromTransform([0, -0.2, 0], [20, 0.4, 20]);

    const body = createCharacterBody([0, 1.05, 0]);
    stepFrames(world, body, { moveX: 1, moveZ: 0, sprint: true }, 30);
    assert.ok(body.vel.x > 1);

    // 冻结
    world.setBodyFrozen(body, true);
    assert.equal(body.vel.x, 0);
    assert.equal(body.vel.y, 0);
    assert.equal(body.vel.z, 0);
    const frozenX = body.pos.x;
    const frozenY = body.pos.y;
    stepFrames(world, body, { moveX: 1, moveZ: 1, jump: true }, 20);
    assert.equal(body.pos.x, frozenX);
    assert.equal(body.pos.y, frozenY);

    // 解冻后再传送
    world.setBodyFrozen(body, false);
    stepFrames(world, body, { moveX: 1, moveZ: 0 }, 20);
    assert.ok(body.vel.x > 0.5);
    world.teleportBody(body, [-3, 2, 4]);
    assert.equal(body.pos.x, -3);
    assert.equal(body.pos.y, 2 + body.halfHeight);
    assert.equal(body.pos.z, 4);
    assert.equal(body.vel.x, 0);
    assert.equal(body.vel.y, 0);
    assert.equal(body.vel.z, 0);
  });
});

describe('PhysicsWorld 相机防穿墙射线检测', () => {
  it('命中墙体 AABB 返回精确碰撞点与距离', () => {
    const world = new PhysicsWorld();
    // 墙位于 z ∈ [-5.5, -5.0]
    world.addBoxFromTransform([0, 3, -5.25], [20, 6, 0.5]);

    const hit = world.raycast({ x: 0, y: 2, z: -2 }, { x: 0, y: 2, z: -8 });
    assert.ok(hit !== null);
    assert.ok(Math.abs(hit.z - -5.0) < 1e-4, `应命中 z=-5.0，实际 ${hit.z}`);
    assert.ok(Math.abs(hit.distance - 3.0) < 1e-4, `距离应为 3.0，实际 ${hit.distance}`);

    // 未被遮挡方向返回 null
    const miss = world.raycast({ x: 0, y: 2, z: -2 }, { x: 0, y: 2, z: 4 });
    assert.equal(miss, null);
  });

  it('命中垂直圆柱立柱返回最近表面交点', () => {
    const world = new PhysicsWorld();
    world.addCylinderFromTransform([0, 4, -4], 1.0, 8);

    const hit = world.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: 2, z: -6 });
    assert.ok(hit !== null);
    assert.ok(Math.abs(hit.z - -3.0) < 1e-4, `应命中圆柱近表面 z=-3.0，实际 ${hit.z}`);
    assert.ok(Math.abs(hit.distance - 3.0) < 1e-4);
  });
});

describe('PhysicsWorld LTS 六边形蜂窝站立与塌陷坠落', () => {
  it('可在 5 层蜂窝上稳定站立，脚下蜂窝塌陷后精准坠落到下一层并最终坠入深渊', () => {
    const world = new PhysicsWorld();
    const tiles: Array<{ id: number; x: number; y: number; z: number; solid: boolean }> = [];
    let id = 1;
    for (let layer = 0; layer < 5; layer++) {
      const y = LTS_BASE_Y + layer * LTS_LAYER_GAP;
      for (let q = -LTS_HEX_RADIUS; q <= LTS_HEX_RADIUS; q++) {
        for (let r = -LTS_HEX_RADIUS; r <= LTS_HEX_RADIUS; r++) {
          if (Math.abs(q + r) > LTS_HEX_RADIUS) continue;
          const pos = hexAxialToWorld(q, r);
          tiles.push({ id: id++, x: pos.x, y, z: pos.z, solid: true });
        }
      }
    }
    assert.equal(tiles.length, 185);
    world.setHexTiles(tiles);

    // 找到顶层（layer=4）和下一层（layer=3）的中心块 (q=0, r=0)
    const topCenter = tiles.find((t) => t.x === 0 && t.z === 0 && t.y === LTS_BASE_Y + 4 * LTS_LAYER_GAP)!;
    const layer3Center = tiles.find((t) => t.x === 0 && t.z === 0 && t.y === LTS_BASE_Y + 3 * LTS_LAYER_GAP)!;
    const topSurfaceY = topCenter.y + LTS_HEX_THICKNESS / 2;
    const layer3SurfaceY = layer3Center.y + LTS_HEX_THICKNESS / 2;

    const body = createCharacterBody([0, topSurfaceY + 1.05 + 0.05, 0]);
    stepFrames(world, body, { moveX: 0, moveZ: 0 }, 30);
    assert.equal(body.grounded, true);
    assert.ok(Math.abs(body.pos.y - (topSurfaceY + 1.05)) < 1e-3, '应稳稳站在第 5 层顶面');

    // 顶层中心块塌陷：玩家应掉到第 4 层（即使以 30fps 大步长模拟也不穿透）
    world.setHexTileSolid(topCenter.id, false);
    stepFrames(world, body, { moveX: 0, moveZ: 0 }, 60, 1 / 30);
    assert.equal(body.grounded, true, '应落在第 4 层蜂窝上');
    assert.ok(
      Math.abs(body.pos.y - (layer3SurfaceY + 1.05)) < 1e-3,
      `应落在 layer3SurfaceY=${layer3SurfaceY + 1.05}，实际 ${body.pos.y}`,
    );

    // 清除 (0, 0) 垂直列剩余所有蜂窝块：玩家应一直下坠穿出底线
    for (const tile of tiles) {
      if (Math.hypot(tile.x, tile.z) < LTS_HEX_INRADIUS) {
        world.setHexTileSolid(tile.id, false);
      }
    }
    stepFrames(world, body, { moveX: 0, moveZ: 0 }, 150, 1 / 60);
    assert.equal(body.grounded, false);
    assert.ok(body.pos.y < 0.8, `应掉入淘汰区 y<0.8，实际 pos.y=${body.pos.y}`);
  });
});
