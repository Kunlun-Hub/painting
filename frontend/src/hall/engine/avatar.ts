/**
 * 玩家角色：圆角积木小人。
 *
 * 根节点是 ThirdPersonController 的 characterModel（控制器负责让它转向移动方向），
 * 我们只驱动四肢做走路 / 跳跃动作。模型正面朝 +Z，和控制器 modelYawOffset=0 的约定一致。
 *
 * 其他访客也复用同一套小人，通过 coatColor 区分，simple 档位去掉小装饰降低开销。
 */
import * as pc from 'playcanvas';
import { roundBoxMesh, shapeMesh } from '../kit/meshgen';
import type { ShapeKind, Vec3Tuple } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import type { MaterialLibrary } from './materials';

export interface AvatarMotion {
  /** 水平速度（米/秒） */
  speed: number;
  airborne: boolean;
}

export interface AvatarOptions {
  /** 外套主色，访客用不同颜色区分 */
  coatColor?: string;
  /** simple 省略眼睛、围巾、挎包等小件 */
  detail?: 'full' | 'simple';
}

export interface Avatar {
  root: pc.Entity;
  update(dt: number, motion?: AvatarMotion): void;
  destroy(): void;
}

const DEFAULT_COAT = '#2f6b63';

interface BaseMaterials {
  trousers: pc.StandardMaterial;
  shirt: pc.StandardMaterial;
  skin: pc.StandardMaterial;
  hair: pc.StandardMaterial;
  shoe: pc.StandardMaterial;
  leather: pc.StandardMaterial;
  eye: pc.StandardMaterial;
}

interface CoatMaterials {
  coat: pc.StandardMaterial;
  coatDark: pc.StandardMaterial;
  scarf: pc.StandardMaterial;
}

// 材质库随场景销毁，WeakMap 缓存不会跨场景泄漏
const baseCache = new WeakMap<MaterialLibrary, BaseMaterials>();
const coatCache = new WeakMap<MaterialLibrary, Map<string, CoatMaterials>>();

function baseMaterials(lib: MaterialLibrary): BaseMaterials {
  const cached = baseCache.get(lib);
  if (cached) return cached;
  const made: BaseMaterials = {
    trousers: lib.solid('#39404f', { gloss: 0.25 }),
    shirt: lib.solid('#e9ddc5', { gloss: 0.35 }),
    skin: lib.solid('#e3b48d', { gloss: 0.42 }),
    hair: lib.solid('#2a221f', { gloss: 0.34 }),
    shoe: lib.solid('#191a1e', { gloss: 0.45 }),
    leather: lib.solid('#6b4a2f', { gloss: 0.32 }),
    eye: lib.solid('#17130f', { gloss: 0.6 }),
  };
  baseCache.set(lib, made);
  return made;
}

function coatMaterials(lib: MaterialLibrary, color: string): CoatMaterials {
  let cache = coatCache.get(lib);
  if (!cache) {
    cache = new Map();
    coatCache.set(lib, cache);
  }
  const cached = cache.get(color);
  if (cached) return cached;
  const made: CoatMaterials = {
    coat: lib.solid(color, { gloss: 0.32 }),
    coatDark: lib.solid(shade(color, 0.78), { gloss: 0.32 }),
    scarf: lib.solid(shade(color, 1.35), { gloss: 0.38 }),
  };
  cache.set(color, made);
  return made;
}

/** 简单调亮/调暗一个 #rrggbb */
function shade(hex: string, factor: number): string {
  const value = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return hex;
  const channels = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(value.slice(offset, offset + 2), 16);
    return Math.min(255, Math.max(0, Math.round(channel * factor)));
  });
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** 一个圆角盒部件；radius 传 0 就是硬边盒子 */
function part(
  device: pc.GraphicsDevice,
  name: string,
  size: Vec3Tuple,
  material: pc.StandardMaterial,
  pos: Vec3Tuple,
  radius = 0.06,
): pc.Entity {
  const mesh = radius > 0 ? roundBoxMesh(size, radius, 1, 2) : shapeMesh('box', size, 1);
  const entity = meshEntity(name, meshFromRaw(device, mesh), material, {
    castShadows: true,
    receiveShadows: true,
  });
  entity.setLocalPosition(pos[0], pos[1], pos[2]);
  return entity;
}

/** 球、胶囊、圆环这类曲面部件 */
function shaped(
  device: pc.GraphicsDevice,
  name: string,
  shape: ShapeKind,
  size: Vec3Tuple,
  material: pc.StandardMaterial,
  pos: Vec3Tuple,
): pc.Entity {
  const entity = meshEntity(name, meshFromRaw(device, shapeMesh(shape, size, 1)), material, {
    castShadows: true,
    receiveShadows: true,
  });
  entity.setLocalPosition(pos[0], pos[1], pos[2]);
  return entity;
}

export function createAvatar(
  app: pc.Application,
  lib: MaterialLibrary,
  options: AvatarOptions = {},
): Avatar {
  const device = app.graphicsDevice;
  const detail = options.detail ?? 'full';
  const base = baseMaterials(lib);
  const coat = coatMaterials(lib, options.coatColor ?? DEFAULT_COAT);

  const root = new pc.Entity('avatar');
  root.setLocalPosition(0, -1, 0);

  const body = new pc.Entity('body');
  root.addChild(body);

  const pelvis = part(device, 'pelvis', [0.48, 0.24, 0.3], base.trousers, [0, 0.92, 0], 0.08);
  body.addChild(pelvis);

  // 大衣：上身的衣身 + 略微张开的下摆
  const torso = part(device, 'torso', [0.56, 0.66, 0.36], coat.coat, [0, 1.3, 0], 0.12);
  body.addChild(torso);

  const hem = part(device, 'hem', [0.6, 0.32, 0.4], coat.coat, [0, 1.0, 0], 0.1);
  body.addChild(hem);

  if (detail === 'full') {
    const shirtFront = part(device, 'shirt', [0.2, 0.3, 0.04], base.shirt, [0, 1.42, 0.17], 0.015);
    body.addChild(shirtFront);

    const belt = part(device, 'belt', [0.59, 0.07, 0.39], base.leather, [0, 1.13, 0], 0.025);
    body.addChild(belt);

    // 围巾：脖子上一圈 + 垂在胸前的一截
    const scarfLoop = shaped(device, 'scarf', 'torus', [0.4, 0.13, 0.4], coat.scarf, [0, 1.62, 0]);
    body.addChild(scarfLoop);
    const scarfTail = part(device, 'scarf-tail', [0.13, 0.34, 0.06], coat.scarf, [0.13, 1.43, 0.19], 0.025);
    body.addChild(scarfTail);

    const satchel = part(device, 'satchel', [0.3, 0.26, 0.13], base.leather, [0, 1.06, -0.25], 0.045);
    body.addChild(satchel);

    const strap = part(device, 'strap', [0.06, 0.62, 0.04], base.leather, [0.02, 1.36, -0.2], 0);
    strap.setLocalEulerAngles(0, 0, -24);
    body.addChild(strap);
  }

  // 头
  const headGroup = new pc.Entity('head-group');
  headGroup.setLocalPosition(0, 1.58, 0);
  body.addChild(headGroup);

  if (detail === 'full') {
    const neck = shaped(device, 'neck', 'cylinder', [0.17, 0.12, 0.17], base.skin, [0, 0.02, 0]);
    headGroup.addChild(neck);
  }

  const head = part(device, 'head', [0.4, 0.4, 0.38], base.skin, [0, 0.22, 0], 0.13);
  headGroup.addChild(head);

  const hairTop = part(device, 'hair', [0.43, 0.16, 0.41], base.hair, [0, 0.39, -0.01], 0.07);
  headGroup.addChild(hairTop);

  if (detail === 'full') {
    const hairBack = part(device, 'hair-back', [0.43, 0.3, 0.14], base.hair, [0, 0.24, -0.15], 0.06);
    headGroup.addChild(hairBack);

    const fringe = part(device, 'hair-fringe', [0.4, 0.09, 0.07], base.hair, [0, 0.345, 0.17], 0.03);
    headGroup.addChild(fringe);

    for (const side of [-1, 1]) {
      const eyePart = shaped(device, 'eye', 'sphere', [0.062, 0.078, 0.03], base.eye, [side * 0.09, 0.22, 0.185]);
      headGroup.addChild(eyePart);
    }
  }

  // 腿：枢轴在胯部
  const legs: pc.Entity[] = [];
  for (const side of [-1, 1]) {
    const pivot = new pc.Entity(`leg-${side}`);
    pivot.setLocalPosition(side * 0.16, 0.9, 0);
    const leg = part(device, 'leg', [0.21, 0.8, 0.24], base.trousers, [0, -0.42, 0], 0.08);
    const boot = part(device, 'shoe', [0.25, 0.14, 0.36], base.shoe, [0, -0.83, 0.05], 0.055);
    pivot.addChild(leg);
    pivot.addChild(boot);
    body.addChild(pivot);
    legs.push(pivot);
  }

  // 手臂：枢轴在肩部
  const arms: pc.Entity[] = [];
  for (const side of [-1, 1]) {
    const pivot = new pc.Entity(`arm-${side}`);
    pivot.setLocalPosition(side * 0.34, 1.5, 0);
    const upper = shaped(device, 'arm', 'capsule', [0.2, 0.64, 0.2], coat.coatDark, [0, -0.3, 0]);
    pivot.addChild(upper);
    if (detail === 'full') {
      const hand = shaped(device, 'hand', 'sphere', [0.15, 0.15, 0.15], base.skin, [0, -0.65, 0]);
      pivot.addChild(hand);
    }
    body.addChild(pivot);
    arms.push(pivot);
  }

  let phase = 0;
  let airBlend = 0;
  const zero = new pc.Vec3();

  const update = (dt: number, motion?: AvatarMotion): void => {
    let speed: number;
    let airborne: boolean;
    if (motion) {
      speed = motion.speed;
      airborne = motion.airborne;
    } else {
      const controller = root.parent as pc.Entity | null;
      const velocity = controller?.rigidbody?.linearVelocity ?? zero;
      speed = Math.hypot(velocity.x, velocity.z);
      airborne = velocity.y < -0.8 || velocity.y > 0.6;
    }
    airBlend += ((airborne ? 1 : 0) - airBlend) * Math.min(1, dt * 10);

    // 步频跟着速度走，但保持接近真人的节奏（约 1.4~1.9 个完整步态/秒）
    phase += dt * (0.9 + speed * 0.16);
    const walk = Math.min(0.62, speed * 0.11);
    const stride = Math.sin(phase * Math.PI * 2) * walk * (1 - airBlend);

    // 腿前后摆；跳跃时微微屈膝
    legs[0].setLocalEulerAngles(stride * 58 + airBlend * 18, 0, 0);
    legs[1].setLocalEulerAngles(-stride * 58 - airBlend * 12, 0, 0);

    // 手臂反相摆动；跳跃时抬手
    arms[0].setLocalEulerAngles(-stride * 42 - airBlend * 28, 0, -4 + airBlend * 14);
    arms[1].setLocalEulerAngles(stride * 42 - airBlend * 28, 0, 4 - airBlend * 14);

    // 走路时身体轻微起伏，站定时缓慢呼吸
    const bob = Math.abs(Math.sin(phase * Math.PI * 2)) * walk * 0.035;
    const breath = Math.sin(phase * 1.1) * 0.008 * (1 - Math.min(1, speed));
    body.setLocalPosition(0, bob + breath, 0);
    torso.setLocalEulerAngles(0, Math.sin(phase * Math.PI) * walk * 2, 0);
  };

  return {
    root,
    update,
    destroy(): void {
      // mesh 是每个部件单独创建的，实体销毁时不会自动释放 GPU 缓冲
      const meshes = new Set<pc.Mesh>();
      const collect = (entity: pc.Entity): void => {
        const instances = entity.render?.meshInstances;
        if (instances) {
          for (const instance of instances) {
            if (instance.mesh) meshes.add(instance.mesh);
          }
        }
        for (const child of entity.children) collect(child as pc.Entity);
      };
      collect(root);
      root.destroy();
      for (const mesh of meshes) mesh.destroy();
    },
  };
}
