/**
 * 纯 TypeScript 轻量 2.5D / 六边形物理碰撞引擎，完全替代 Ammo.js WASM（省去 ~1.2MB 体积与启动耗时）。
 *
 * 零外部依赖，浏览器与 Node 单元测试共用：
 * - 静态障碍物：AABB 盒体与垂直圆柱体，支持角色胶囊/圆柱 XZ 多轮迭代推离、沿墙滑移、顶面支撑与高度裁剪；
 * - 跳跃与重力：帧率无关的指数阻尼与抛物线跳跃，支持冻结与传送同步清零速度；
 * - 相机防穿墙射线检测：解析法线段-AABB / 线段-圆柱求交，单次开销 < 0.01ms；
 * - LTS 六边形蜂窝碰撞：严格对齐后端 backend/src/lib/hallGames.ts 坐标与层高，
 *   按层 + 局部网格空间索引实现 O(1) 站立与塌陷坠落检测。
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BoxCollider {
  kind: 'box';
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface CylinderCollider {
  kind: 'cylinder';
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
}

export interface HexTileInput {
  id: number;
  x: number;
  y: number;
  z: number;
  solid: boolean;
  /** 可选自定义半径，默认与后端 HEX_INRADIUS / HEX_SIZE 对齐 */
  radius?: number;
  /** 可选厚度，默认 0.3m */
  thickness?: number;
}

export interface HexTileCollider {
  id: number;
  layer: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  halfThickness: number;
  solid: boolean;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY?: number;
}

export interface RayHit {
  /** 沿射线起止点的归一化参数 [0, 1] */
  t: number;
  /** 从起点到命中点的距离（米） */
  distance: number;
  x: number;
  y: number;
  z: number;
}

export interface CharacterConfig {
  /** 角色胶囊半径（米），默认 0.35 */
  radius?: number;
  /** 角色胶囊总高（米），默认 2.1（脚底在 pos.y - 1.05） */
  height?: number;
  /** 地面加速度系数（与原 ThirdPersonController speedGround 对齐） */
  speedGround?: number;
  /** 空中加速度系数 */
  speedAir?: number;
  /** 冲刺倍率 */
  sprintMult?: number;
  /** 地面水平阻尼（每毫秒保留率，默认 0.99） */
  velocityDampingGround?: number;
  /** 空中水平阻尼（每毫秒保留率，默认 0.9993） */
  velocityDampingAir?: number;
  /** 起跳初速度（m/s） */
  jumpSpeed?: number;
  /** 重力加速度（m/s²，负值） */
  gravity?: number;
  /** 允许自动跨上的微小台阶高度（米） */
  stepTolerance?: number;
}

export interface CharacterStepInput {
  /** 水平移动方向（世界 XZ，长度可为 0~1） */
  moveX: number;
  moveZ: number;
  sprint?: boolean;
  jump?: boolean;
}

export interface CharacterBody {
  pos: Vec3;
  vel: Vec3;
  radius: number;
  halfHeight: number;
  grounded: boolean;
  frozen: boolean;
  config: Required<CharacterConfig>;
}

// 与 backend/src/lib/hallGames.ts 保持一致的蜂窝塔常量
export const LTS_HEX_RADIUS = 3;
export const LTS_HEX_SIZE = 1.15;
export const LTS_HEX_INRADIUS = (LTS_HEX_SIZE * Math.sqrt(3)) / 2;
export const LTS_HEX_THICKNESS = 0.3;
export const LTS_LAYER_GAP = 4.2;
export const LTS_BASE_Y = 2.2;

const DEFAULT_CONFIG: Required<CharacterConfig> = {
  radius: 0.35,
  height: 2.1,
  speedGround: 36,
  speedAir: 6,
  sprintMult: 1.4,
  velocityDampingGround: 0.99,
  velocityDampingAir: 0.9993,
  // 与原 mass=100、jumpForce=420 在 -9.81 重力下的起跳手感一致（略微爽快）
  jumpSpeed: 4.9,
  gravity: -11.5,
  stepTolerance: 0.14,
};

const MAX_SUBSTEP_DT = 1 / 60;
const PUSH_ITERATIONS = 4;
const HEX_CELL_SIZE = 2.0;

/** 帧率无关指数阻尼（与 PlayCanvas ThirdPersonController 的 damp 公式一致） */
export function dampFactor(damping: number, dt: number): number {
  if (damping <= 0) return 1;
  if (damping >= 1) return 0;
  return 1 - Math.pow(damping, dt * 1000);
}

/** 创建角色物理体（pos 为胶囊中心坐标，脚底在 pos.y - height/2） */
export function createCharacterBody(
  pos: [number, number, number],
  config: CharacterConfig = {},
): CharacterBody {
  const merged: Required<CharacterConfig> = { ...DEFAULT_CONFIG, ...config };
  return {
    pos: { x: pos[0], y: pos[1], z: pos[2] },
    vel: { x: 0, y: 0, z: 0 },
    radius: merged.radius,
    halfHeight: merged.height / 2,
    grounded: false,
    frozen: false,
    config: merged,
  };
}

/** 将带绕 Y 旋转的盒子转换为世界坐标 AABB */
export function boxFromTransform(
  pos: readonly [number, number, number],
  size: readonly [number, number, number],
  rotYDeg = 0,
): BoxCollider {
  const rad = (rotYDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hx = (c * size[0] + s * size[2]) / 2;
  const hy = size[1] / 2;
  const hz = (s * size[0] + c * size[2]) / 2;
  return {
    kind: 'box',
    minX: pos[0] - hx,
    maxX: pos[0] + hx,
    minY: pos[1] - hy,
    maxY: pos[1] + hy,
    minZ: pos[2] - hz,
    maxZ: pos[2] + hz,
  };
}

/** 将圆柱碰撞定义转换为垂直圆柱碰撞体 */
export function cylinderFromTransform(
  pos: readonly [number, number, number],
  radius: number,
  height: number,
): CylinderCollider {
  return {
    kind: 'cylinder',
    x: pos[0],
    z: pos[2],
    radius,
    minY: pos[1] - height / 2,
    maxY: pos[1] + height / 2,
  };
}

/** 与后端 hallGames.ts 相同的蜂窝轴向坐标转世界 XZ */
export function hexAxialToWorld(q: number, r: number): { x: number; z: number } {
  return {
    x: Math.sqrt(3) * LTS_HEX_SIZE * (q + r / 2),
    z: 1.5 * LTS_HEX_SIZE * r,
  };
}

function cellKey(cx: number, cz: number): number {
  // 场地坐标在 [-30, 30] 范围内，用紧凑整数键避免每帧拼接字符串分配
  return ((cx + 256) << 10) | (cz + 256);
}

/** 解析法：线段 (o -> o + d) 与 AABB 求交，返回最小 t ∈ [0, maxT]，无交点返回 null */
function raycastBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: BoxCollider,
  maxT: number,
): number | null {
  let tMin = 0;
  let tMax = maxT;

  // X slab
  if (Math.abs(dx) < 1e-8) {
    if (ox < box.minX || ox > box.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ox) * inv;
    let t2 = (box.maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Y slab
  if (Math.abs(dy) < 1e-8) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  // Z slab
  if (Math.abs(dz) < 1e-8) {
    if (oz < box.minZ || oz > box.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - oz) * inv;
    let t2 = (box.maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  return tMin >= 0 && tMin <= maxT ? tMin : null;
}

/** 解析法：线段与垂直圆柱（侧面 + 上下端面）求交，返回最小 t ∈ [0, maxT] */
function raycastCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cz: number,
  radius: number,
  minY: number,
  maxY: number,
  maxT: number,
): number | null {
  let best: number | null = null;
  const rx = ox - cx;
  const rz = oz - cz;
  const r2 = radius * radius;

  // 1. 圆柱侧面
  const a = dx * dx + dz * dz;
  if (a > 1e-10) {
    const b = 2 * (rx * dx + rz * dz);
    const c = rx * rx + rz * rz - r2;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sqrtD = Math.sqrt(disc);
      const t0 = (-b - sqrtD) / (2 * a);
      const t1 = (-b + sqrtD) / (2 * a);
      for (const t of [t0, t1]) {
        if (t >= 0 && t <= maxT && (best === null || t < best)) {
          const hy = oy + dy * t;
          if (hy >= minY && hy <= maxY) best = t;
        }
      }
    }
  }

  // 2. 顶盖与底盖
  if (Math.abs(dy) > 1e-8) {
    for (const capY of [minY, maxY]) {
      const t = (capY - oy) / dy;
      if (t >= 0 && t <= maxT && (best === null || t < best)) {
        const hx = rx + dx * t;
        const hz = rz + dz * t;
        if (hx * hx + hz * hz <= r2) best = t;
      }
    }
  }

  return best;
}

export class PhysicsWorld {
  readonly boxes: BoxCollider[] = [];
  readonly cylinders: CylinderCollider[] = [];
  private readonly hexById = new Map<number, HexTileCollider>();
  /** 按层组织的蜂窝网格空间索引：layer -> (cellKey -> tiles[]) */
  private readonly hexGrid = new Map<number, Map<number, HexTileCollider[]>>();
  private bounds: WorldBounds | null = null;

  addBox(box: BoxCollider): void {
    this.boxes.push(box);
  }

  addBoxFromTransform(
    pos: readonly [number, number, number],
    size: readonly [number, number, number],
    rotYDeg = 0,
  ): BoxCollider {
    const box = boxFromTransform(pos, size, rotYDeg);
    this.boxes.push(box);
    return box;
  }

  addCylinder(cyl: CylinderCollider): void {
    this.cylinders.push(cyl);
  }

  addCylinderFromTransform(
    pos: readonly [number, number, number],
    radius: number,
    height: number,
  ): CylinderCollider {
    const cyl = cylinderFromTransform(pos, radius, height);
    this.cylinders.push(cyl);
    return cyl;
  }

  setBounds(bounds: WorldBounds | null): void {
    this.bounds = bounds;
  }

  clearHexTiles(): void {
    this.hexById.clear();
    this.hexGrid.clear();
  }

  /** 批量设置 LTS 六边形蜂窝块，并建立按层与 XZ 单元格的 O(1) 空间索引 */
  setHexTiles(tiles: readonly HexTileInput[]): void {
    this.clearHexTiles();
    for (const item of tiles) {
      const layer = Math.max(0, Math.round((item.y - LTS_BASE_Y) / LTS_LAYER_GAP));
      const radius = item.radius ?? LTS_HEX_INRADIUS;
      const halfThickness = (item.thickness ?? LTS_HEX_THICKNESS) / 2;
      const entry: HexTileCollider = {
        id: item.id,
        layer,
        x: item.x,
        y: item.y,
        z: item.z,
        radius,
        halfThickness,
        solid: item.solid,
      };
      this.hexById.set(entry.id, entry);

      let layerMap = this.hexGrid.get(layer);
      if (!layerMap) {
        layerMap = new Map();
        this.hexGrid.set(layer, layerMap);
      }
      const cx = Math.floor(entry.x / HEX_CELL_SIZE);
      const cz = Math.floor(entry.z / HEX_CELL_SIZE);
      const key = cellKey(cx, cz);
      let bucket = layerMap.get(key);
      if (!bucket) {
        bucket = [];
        layerMap.set(key, bucket);
      }
      bucket.push(entry);
    }
  }

  /** 动态更新单块蜂窝的实体状态（塌陷时设为 false，玩家即刻失支撑坠落） */
  setHexTileSolid(id: number, solid: boolean): void {
    const tile = this.hexById.get(id);
    if (tile) tile.solid = solid;
  }

  /** 传送角色（脚底坐标 pos）并同步清零速度 */
  teleportBody(body: CharacterBody, feetPos: readonly [number, number, number]): void {
    body.pos.x = feetPos[0];
    body.pos.y = feetPos[1] + body.halfHeight;
    body.pos.z = feetPos[2];
    body.vel.x = 0;
    body.vel.y = 0;
    body.vel.z = 0;
    body.grounded = false;
  }

  /** 设置冻结状态，冻结瞬间清零速度 */
  setBodyFrozen(body: CharacterBody, frozen: boolean): void {
    body.frozen = frozen;
    if (frozen) {
      body.vel.x = 0;
      body.vel.y = 0;
      body.vel.z = 0;
    }
  }

  /** 推进角色一帧物理（自动拆分大 dt 防止低帧率穿透薄板） */
  stepCharacter(body: CharacterBody, input: CharacterStepInput, dt: number): void {
    if (body.frozen) {
      body.vel.x = 0;
      body.vel.y = 0;
      body.vel.z = 0;
      return;
    }
    const clampedDt = Math.min(0.1, Math.max(0, dt));
    if (clampedDt <= 0) return;

    const steps = Math.max(1, Math.ceil(clampedDt / MAX_SUBSTEP_DT));
    const subDt = clampedDt / steps;
    let wantJump = Boolean(input.jump);

    for (let s = 0; s < steps; s++) {
      this.stepSub(body, input.moveX, input.moveZ, Boolean(input.sprint), wantJump, subDt);
      wantJump = false;
    }
  }

  private stepSub(
    body: CharacterBody,
    moveX: number,
    moveZ: number,
    sprint: boolean,
    jump: boolean,
    dt: number,
  ): void {
    const cfg = body.config;

    // 1. 跳跃
    if (jump && body.grounded) {
      body.vel.y = cfg.jumpSpeed;
      body.grounded = false;
    }

    // 2. 水平加速与指数阻尼
    const moveLen = Math.hypot(moveX, moveZ);
    const nx = moveLen > 1 ? moveX / moveLen : moveX;
    const nz = moveLen > 1 ? moveZ / moveLen : moveZ;
    const speed = (body.grounded ? cfg.speedGround : cfg.speedAir) * (sprint ? cfg.sprintMult : 1);
    body.vel.x += nx * speed * dt;
    body.vel.z += nz * speed * dt;

    const damp = dampFactor(body.grounded ? cfg.velocityDampingGround : cfg.velocityDampingAir, dt);
    body.vel.x *= 1 - damp;
    body.vel.z *= 1 - damp;
    if (Math.abs(body.vel.x) < 1e-4) body.vel.x = 0;
    if (Math.abs(body.vel.z) < 1e-4) body.vel.z = 0;

    // 3. 重力
    body.vel.y = Math.max(-32, body.vel.y + cfg.gravity * dt);

    // 4. 先推进水平位移，再做多轮静态障碍物推离
    body.pos.x += body.vel.x * dt;
    body.pos.z += body.vel.z * dt;
    this.resolveHorizontal(body);

    // 5. 垂直位移与顶面支撑 / 顶棚裁剪
    const prevFeetY = body.pos.y - body.halfHeight;
    const prevHeadY = body.pos.y + body.halfHeight;
    const dy = body.vel.y * dt;
    const nextFeetY = prevFeetY + dy;
    const nextHeadY = prevHeadY + dy;

    let supportY = -Infinity;
    let ceilingY = Infinity;
    const r = body.radius;
    const stepTol = cfg.stepTolerance;

    // 盒体顶面/底面
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (
        body.pos.x + r <= b.minX + 1e-4 ||
        body.pos.x - r >= b.maxX - 1e-4 ||
        body.pos.z + r <= b.minZ + 1e-4 ||
        body.pos.z - r >= b.maxZ - 1e-4
      ) {
        continue;
      }
      if (body.vel.y <= 0 && prevFeetY >= b.maxY - stepTol && nextFeetY <= b.maxY + 0.025) {
        if (b.maxY > supportY) supportY = b.maxY;
      } else if (body.vel.y > 0 && prevHeadY <= b.minY + 0.1 && nextHeadY >= b.minY) {
        if (b.minY < ceilingY) ceilingY = b.minY;
      }
    }

    // 圆柱顶面/底面
    for (let i = 0; i < this.cylinders.length; i++) {
      const c = this.cylinders[i];
      const dx = body.pos.x - c.x;
      const dz = body.pos.z - c.z;
      const maxDist = c.radius + r - 1e-4;
      if (dx * dx + dz * dz >= maxDist * maxDist) continue;
      if (body.vel.y <= 0 && prevFeetY >= c.maxY - stepTol && nextFeetY <= c.maxY + 0.025) {
        if (c.maxY > supportY) supportY = c.maxY;
      } else if (body.vel.y > 0 && prevHeadY <= c.minY + 0.1 && nextHeadY >= c.minY) {
        if (c.minY < ceilingY) ceilingY = c.minY;
      }
    }

    // LTS 六边形蜂窝顶面支撑（O(1) 查邻近层和 3×3 网格单元）
    if (this.hexGrid.size > 0 && body.vel.y <= 0) {
      const hexSupport = this.findHexSupportY(body.pos.x, body.pos.z, prevFeetY, nextFeetY, r, stepTol);
      if (hexSupport > supportY) supportY = hexSupport;
    }

    if (supportY > -Infinity) {
      body.pos.y = supportY + body.halfHeight;
      body.vel.y = 0;
      body.grounded = true;
    } else if (ceilingY < Infinity) {
      body.pos.y = ceilingY - body.halfHeight;
      body.vel.y = 0;
      body.grounded = false;
    } else {
      body.pos.y += dy;
      body.grounded = false;
    }

    // 6. 世界边界限位
    if (this.bounds) {
      const minX = this.bounds.minX + r;
      const maxX = this.bounds.maxX - r;
      const minZ = this.bounds.minZ + r;
      const maxZ = this.bounds.maxZ - r;
      if (body.pos.x < minX) {
        body.pos.x = minX;
        if (body.vel.x < 0) body.vel.x = 0;
      } else if (body.pos.x > maxX) {
        body.pos.x = maxX;
        if (body.vel.x > 0) body.vel.x = 0;
      }
      if (body.pos.z < minZ) {
        body.pos.z = minZ;
        if (body.vel.z < 0) body.vel.z = 0;
      } else if (body.pos.z > maxZ) {
        body.pos.z = maxZ;
        if (body.vel.z > 0) body.vel.z = 0;
      }
      if (this.bounds.minY !== undefined && body.pos.y < this.bounds.minY) {
        body.pos.y = this.bounds.minY;
        if (body.vel.y < 0) body.vel.y = 0;
      }
      if (this.bounds.maxY !== undefined && body.pos.y > this.bounds.maxY) {
        body.pos.y = this.bounds.maxY;
        if (body.vel.y > 0) body.vel.y = 0;
      }
    }
  }

  /** 多轮迭代 XZ 推离：防卡角，并清除指向障碍物内部的法向速度实现沿墙平滑滑移 */
  private resolveHorizontal(body: CharacterBody): void {
    const r = body.radius;
    const r2 = r * r;
    const feetY = body.pos.y - body.halfHeight;
    const headY = body.pos.y + body.halfHeight;
    // 脚底抬高一个微小步高容差，避免站在地台或低台上时被侧面水平推开
    const bodyMinY = feetY + body.config.stepTolerance;
    const bodyMaxY = headY - 0.04;

    for (let iter = 0; iter < PUSH_ITERATIONS; iter++) {
      let moved = false;

      // 1. 盒体 AABB 推离
      for (let i = 0; i < this.boxes.length; i++) {
        const b = this.boxes[i];
        if (bodyMaxY <= b.minY || bodyMinY >= b.maxY) continue;

        const closestX = Math.max(b.minX, Math.min(b.maxX, body.pos.x));
        const closestZ = Math.max(b.minZ, Math.min(b.maxZ, body.pos.z));
        const dx = body.pos.x - closestX;
        const dz = body.pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq >= r2) continue;

        let nx = 0;
        let nz = 0;
        let push = 0;

        if (distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
          push = r - dist;
        } else {
          // 圆心已落入 AABB 内部：沿最近边推出
          const penLeft = body.pos.x - b.minX;
          const penRight = b.maxX - body.pos.x;
          const penBack = body.pos.z - b.minZ;
          const penFront = b.maxZ - body.pos.z;
          const minPen = Math.min(penLeft, penRight, penBack, penFront);
          if (minPen === penLeft) {
            nx = -1;
            push = penLeft + r;
          } else if (minPen === penRight) {
            nx = 1;
            push = penRight + r;
          } else if (minPen === penBack) {
            nz = -1;
            push = penBack + r;
          } else {
            nz = 1;
            push = penFront + r;
          }
        }

        body.pos.x += nx * push;
        body.pos.z += nz * push;
        const vn = body.vel.x * nx + body.vel.z * nz;
        if (vn < 0) {
          body.vel.x -= vn * nx;
          body.vel.z -= vn * nz;
        }
        moved = true;
      }

      // 2. 垂直圆柱推离
      for (let i = 0; i < this.cylinders.length; i++) {
        const c = this.cylinders[i];
        if (bodyMaxY <= c.minY || bodyMinY >= c.maxY) continue;

        const dx = body.pos.x - c.x;
        const dz = body.pos.z - c.z;
        const minDist = c.radius + r;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist) continue;

        let nx = 1;
        let nz = 0;
        let push = minDist;
        if (distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
          push = minDist - dist;
        }

        body.pos.x += nx * push;
        body.pos.z += nz * push;
        const vn = body.vel.x * nx + body.vel.z * nz;
        if (vn < 0) {
          body.vel.x -= vn * nx;
          body.vel.z -= vn * nz;
        }
        moved = true;
      }

      if (!moved) break;
    }
  }

  /** 利用按层 + 3×3 空间网格查找脚下最高可站立蜂窝块顶面 Y */
  private findHexSupportY(
    px: number,
    pz: number,
    prevFeetY: number,
    nextFeetY: number,
    playerRadius: number,
    stepTol: number,
  ): number {
    let supportY = -Infinity;
    const minLayer = Math.max(0, Math.floor((nextFeetY - LTS_BASE_Y - 0.5) / LTS_LAYER_GAP));
    const maxLayer = Math.max(minLayer, Math.ceil((prevFeetY - LTS_BASE_Y + 0.5) / LTS_LAYER_GAP));
    const cx = Math.floor(px / HEX_CELL_SIZE);
    const cz = Math.floor(pz / HEX_CELL_SIZE);
    // 脚底边缘宽容度限制在 0.15m 内，保证有效支撑半径 ≈ 1.146m ≤ 服务端判定半径 1.15m
    const edgeMargin = Math.min(playerRadius * 0.45, 0.15);

    for (let layer = minLayer; layer <= maxLayer; layer++) {
      const layerMap = this.hexGrid.get(layer);
      if (!layerMap) continue;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const bucket = layerMap.get(cellKey(cx + ox, cz + oz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const tile = bucket[i];
            if (!tile.solid) continue;
            const topY = tile.y + tile.halfThickness;
            if (prevFeetY < topY - stepTol || nextFeetY > topY + 0.025) continue;
            const dx = px - tile.x;
            const dz = pz - tile.z;
            const reach = tile.radius + edgeMargin;
            if (dx * dx + dz * dz <= reach * reach) {
              if (topY > supportY) supportY = topY;
            }
          }
        }
      }
    }
    return supportY;
  }

  /**
   * 相机防穿墙解析射线检测（替代 app.systems.rigidbody.raycastFirst）。
   * 对静态盒体、圆柱体与固态蜂窝块求最近交点。
   */
  raycast(origin: Readonly<Vec3>, target: Readonly<Vec3>, includeHex = true): RayHit | null {
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dz = target.z - origin.z;
    const totalLen = Math.hypot(dx, dy, dz);
    if (totalLen < 1e-6) return null;

    let bestT = 1.000001;
    let hit = false;

    for (let i = 0; i < this.boxes.length; i++) {
      const t = raycastBox(origin.x, origin.y, origin.z, dx, dy, dz, this.boxes[i], bestT);
      if (t !== null && t < bestT) {
        bestT = t;
        hit = true;
      }
    }

    for (let i = 0; i < this.cylinders.length; i++) {
      const c = this.cylinders[i];
      const t = raycastCylinder(
        origin.x,
        origin.y,
        origin.z,
        dx,
        dy,
        dz,
        c.x,
        c.z,
        c.radius,
        c.minY,
        c.maxY,
        bestT,
      );
      if (t !== null && t < bestT) {
        bestT = t;
        hit = true;
      }
    }

    if (includeHex && this.hexById.size > 0) {
      const rayMinY = Math.min(origin.y, target.y) - 0.5;
      const rayMaxY = Math.max(origin.y, target.y) + 0.5;
      for (const tile of this.hexById.values()) {
        if (!tile.solid) continue;
        const minY = tile.y - tile.halfThickness;
        const maxY = tile.y + tile.halfThickness;
        if (maxY < rayMinY || minY > rayMaxY) continue;
        const t = raycastCylinder(
          origin.x,
          origin.y,
          origin.z,
          dx,
          dy,
          dz,
          tile.x,
          tile.z,
          tile.radius,
          minY,
          maxY,
          bestT,
        );
        if (t !== null && t < bestT) {
          bestT = t;
          hit = true;
        }
      }
    }

    if (!hit || bestT > 1) return null;
    return {
      t: bestT,
      distance: bestT * totalLen,
      x: origin.x + dx * bestT,
      y: origin.y + dy * bestT,
      z: origin.z + dz * bestT,
    };
  }
}
