/**
 * 玩家角色：圆角积木小人。
 *
 * 优化要点：
 * - 所有角色关闭 castShadows（已有 blobShadow 接地阴影）；
 * - 按运动骨骼节点合并静态部件并利用顶点色进一步减少 Draw Calls：
 *   - full（本地角色）：24 DC → 10 DC（body 3 + head 1 + legs 2 + arms 4）
 *   - simple（中/高档远程访客）：11 DC → 6 DC（body 1 + head 1 + legs 2 + arms 2）
 *   - minimal（低档远程访客）：11 DC → 3 DC（body+arms 1 + head 1 + legs 1）
 * - 按 (device, partKey) 共享 pc.Mesh 并使用 incRefCount()，多访客同场零重复 GPU 网格分配。
 */
import * as pc from 'playcanvas';
import {
  mergeMeshes,
  roundBoxMesh,
  shapeMesh,
  tintRawMesh,
  transformRawMesh,
  type RawMesh,
} from '../kit/meshgen';
import { hexToRgb } from '../procedural/textures';
import type { ShapeKind, Vec3Tuple } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import type { MaterialLibrary } from './materials';
import { HALL_QUALITY_PROFILES, type MeshDetail } from './quality';

export interface AvatarMotion {
  /** 水平速度（米/秒） */
  speed: number;
  airborne: boolean;
}

export type AvatarDetail = 'full' | 'simple' | 'minimal';

export interface AvatarOptions {
  /** 外套主色，访客用不同颜色区分 */
  coatColor?: string;
  /** full 本地角色；simple 中/高档远程角色；minimal 低档远程角色（≤3 DC） */
  detail?: AvatarDetail;
  /** 曲面细分等级，默认跟随材质库画质 */
  meshDetail?: MeshDetail;
}

export interface Avatar {
  root: pc.Entity;
  update(dt: number, motion?: AvatarMotion): void;
  destroy(): void;
}

const DEFAULT_COAT = '#2f6b63';

const COLORS = {
  trousers: hexToRgb('#39404f'),
  shirt: hexToRgb('#e9ddc5'),
  skin: hexToRgb('#e3b48d'),
  hair: hexToRgb('#2a221f'),
  shoe: hexToRgb('#191a1e'),
  leather: hexToRgb('#6b4a2f'),
  eye: hexToRgb('#17130f'),
};

interface SharedMaterials {
  vertexBase: pc.StandardMaterial;
  skin: pc.StandardMaterial;
}

interface CoatMaterials {
  coat: pc.StandardMaterial;
  coatDark: pc.StandardMaterial;
  scarf: pc.StandardMaterial;
}

const sharedMatCache = new WeakMap<MaterialLibrary, SharedMaterials>();
const coatCache = new WeakMap<MaterialLibrary, Map<string, CoatMaterials>>();

/** 按 (device, partKey) 共享 pc.Mesh；通过 MaterialLibrary.own() 在场景销毁时统一释放 */
const sharedMeshCache = new WeakMap<pc.GraphicsDevice, Map<string, pc.Mesh>>();

function getSharedMesh(
  device: pc.GraphicsDevice,
  lib: MaterialLibrary,
  key: string,
  build: () => RawMesh,
): pc.Mesh {
  let map = sharedMeshCache.get(device);
  if (!map) {
    map = new Map();
    sharedMeshCache.set(device, map);
  }
  const existing = map.get(key);
  if (existing) return existing;

  const mesh = meshFromRaw(device, build());
  // 持有额外引用，防止单个远程玩家离开销毁 MeshInstance 时把共享 Mesh 释放掉
  mesh.incRefCount();
  map.set(key, mesh);
  lib.own({
    destroy(): void {
      map?.delete(key);
      mesh.decRefCount();
      mesh.destroy();
    },
  });
  return mesh;
}

function sharedMaterials(lib: MaterialLibrary): SharedMaterials {
  const cached = sharedMatCache.get(lib);
  if (cached) return cached;
  const made: SharedMaterials = {
    vertexBase: lib.vertexColored({ gloss: 0.34 }),
    skin: lib.solid('#e3b48d', { gloss: 0.42 }),
  };
  sharedMatCache.set(lib, made);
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

function boxPart(
  size: Vec3Tuple,
  pos: Vec3Tuple,
  radius: number,
  detail: MeshDetail,
  rgb?: [number, number, number],
  rot?: Vec3Tuple,
): RawMesh {
  const raw =
    radius > 0 && detail !== 'low'
      ? roundBoxMesh(size, radius, 1, 2, detail)
      : shapeMesh('box', size, 1, detail);
  transformRawMesh(raw, pos, rot);
  if (rgb) tintRawMesh(raw, rgb[0], rgb[1], rgb[2]);
  return raw;
}

function shapePart(
  shape: ShapeKind,
  size: Vec3Tuple,
  pos: Vec3Tuple,
  detail: MeshDetail,
  rgb?: [number, number, number],
  rot?: Vec3Tuple,
): RawMesh {
  const raw = shapeMesh(shape, size, 1, detail);
  transformRawMesh(raw, pos, rot);
  if (rgb) tintRawMesh(raw, rgb[0], rgb[1], rgb[2]);
  return raw;
}

export function createAvatar(
  app: pc.Application,
  lib: MaterialLibrary,
  options: AvatarOptions = {},
): Avatar {
  const device = app.graphicsDevice;
  const detail: AvatarDetail = options.detail ?? 'full';
  const meshDetail: MeshDetail =
    options.meshDetail ?? HALL_QUALITY_PROFILES[lib.getQuality()].meshDetail;
  const mats = sharedMaterials(lib);
  const coat = coatMaterials(lib, options.coatColor ?? DEFAULT_COAT);

  const root = new pc.Entity('avatar');
  root.setLocalPosition(0, -1, 0);

  const body = new pc.Entity('body');
  root.addChild(body);

  const legs: pc.Entity[] = [];
  const arms: pc.Entity[] = [];

  if (detail === 'minimal') {
    // 低档远程访客：3 DC（外套含手臂 1 + 头部 1 + 腿脚 1）
    const coatMesh = getSharedMesh(device, lib, `avatar:min:coat:${meshDetail}`, () =>
      mergeMeshes([
        boxPart([0.56, 0.66, 0.36], [0, 1.3, 0], 0, meshDetail),
        boxPart([0.6, 0.32, 0.4], [0, 1.0, 0], 0, meshDetail),
        boxPart([0.19, 0.6, 0.19], [-0.34, 1.2, 0], 0, meshDetail),
        boxPart([0.19, 0.6, 0.19], [0.34, 1.2, 0], 0, meshDetail),
      ]),
    );
    body.addChild(
      meshEntity('coat-min', coatMesh, coat.coat, { castShadows: false, receiveShadows: false }),
    );

    const headMesh = getSharedMesh(device, lib, `avatar:simple:head:${meshDetail}`, () =>
      mergeMeshes([
        boxPart([0.4, 0.4, 0.38], [0, 1.8, 0], 0.13, meshDetail, COLORS.skin),
        boxPart([0.43, 0.16, 0.41], [0, 1.97, -0.01], 0.07, meshDetail, COLORS.hair),
      ]),
    );
    body.addChild(
      meshEntity('head-min', headMesh, mats.vertexBase, {
        castShadows: false,
        receiveShadows: false,
      }),
    );

    const legsMesh = getSharedMesh(device, lib, `avatar:min:legs:${meshDetail}`, () =>
      mergeMeshes([
        boxPart([0.48, 0.24, 0.3], [0, 0.92, 0], 0, meshDetail, COLORS.trousers),
        boxPart([0.21, 0.8, 0.24], [-0.16, 0.48, 0], 0, meshDetail, COLORS.trousers),
        boxPart([0.25, 0.14, 0.36], [-0.16, 0.07, 0.05], 0, meshDetail, COLORS.shoe),
        boxPart([0.21, 0.8, 0.24], [0.16, 0.48, 0], 0, meshDetail, COLORS.trousers),
        boxPart([0.25, 0.14, 0.36], [0.16, 0.07, 0.05], 0, meshDetail, COLORS.shoe),
      ]),
    );
    body.addChild(
      meshEntity('legs-min', legsMesh, mats.vertexBase, {
        castShadows: false,
        receiveShadows: false,
      }),
    );
  } else {
    // 身体大衣（torso + hem 合批为 1 DC）
    const coatMesh = getSharedMesh(device, lib, `avatar:coat:${meshDetail}`, () =>
      mergeMeshes([
        boxPart([0.56, 0.66, 0.36], [0, 1.3, 0], 0.12, meshDetail),
        boxPart([0.6, 0.32, 0.4], [0, 1.0, 0], 0.1, meshDetail),
      ]),
    );
    body.addChild(
      meshEntity('coat', coatMesh, coat.coat, { castShadows: false, receiveShadows: true }),
    );

    if (detail === 'full') {
      // 躯干静态小件（骨盆 + 衬衫 + 腰带 + 挎包 + 背带）顶点色合批为 1 DC
      const bodyBaseMesh = getSharedMesh(device, lib, `avatar:full:body-base:${meshDetail}`, () =>
        mergeMeshes([
          boxPart([0.48, 0.24, 0.3], [0, 0.92, 0], 0.08, meshDetail, COLORS.trousers),
          boxPart([0.2, 0.3, 0.04], [0, 1.42, 0.17], 0.015, meshDetail, COLORS.shirt),
          boxPart([0.59, 0.07, 0.39], [0, 1.13, 0], 0.025, meshDetail, COLORS.leather),
          boxPart([0.3, 0.26, 0.13], [0, 1.06, -0.25], 0.045, meshDetail, COLORS.leather),
          boxPart([0.06, 0.62, 0.04], [0.02, 1.36, -0.2], 0, meshDetail, COLORS.leather, [0, 0, -24]),
        ]),
      );
      body.addChild(
        meshEntity('body-base', bodyBaseMesh, mats.vertexBase, {
          castShadows: false,
          receiveShadows: true,
        }),
      );

      // 围巾（围脖 + 垂尾 合批为 1 DC）
      const scarfMesh = getSharedMesh(device, lib, `avatar:full:scarf:${meshDetail}`, () =>
        mergeMeshes([
          shapePart('torus', [0.4, 0.13, 0.4], [0, 1.62, 0], meshDetail),
          boxPart([0.13, 0.34, 0.06], [0.13, 1.43, 0.19], 0.025, meshDetail),
        ]),
      );
      body.addChild(
        meshEntity('scarf', scarfMesh, coat.scarf, { castShadows: false, receiveShadows: true }),
      );
    }

    // 头部合批为 1 DC（顶点色：头 + 头发 + 完整档含脖子/后发/刘海/双眼）
    const headMesh =
      detail === 'full'
        ? getSharedMesh(device, lib, `avatar:full:head:${meshDetail}`, () =>
            mergeMeshes([
              shapePart('cylinder', [0.17, 0.12, 0.17], [0, 1.6, 0], meshDetail, COLORS.skin),
              boxPart([0.4, 0.4, 0.38], [0, 1.8, 0], 0.13, meshDetail, COLORS.skin),
              boxPart([0.43, 0.16, 0.41], [0, 1.97, -0.01], 0.07, meshDetail, COLORS.hair),
              boxPart([0.43, 0.3, 0.14], [0, 1.82, -0.15], 0.06, meshDetail, COLORS.hair),
              boxPart([0.4, 0.09, 0.07], [0, 1.925, 0.17], 0.03, meshDetail, COLORS.hair),
              shapePart('sphere', [0.062, 0.078, 0.03], [-0.09, 1.8, 0.185], meshDetail, COLORS.eye),
              shapePart('sphere', [0.062, 0.078, 0.03], [0.09, 1.8, 0.185], meshDetail, COLORS.eye),
            ]),
          )
        : getSharedMesh(device, lib, `avatar:simple:head:${meshDetail}`, () =>
            mergeMeshes([
              boxPart([0.4, 0.4, 0.38], [0, 1.8, 0], 0.13, meshDetail, COLORS.skin),
              boxPart([0.43, 0.16, 0.41], [0, 1.97, -0.01], 0.07, meshDetail, COLORS.hair),
            ]),
          );
    body.addChild(
      meshEntity('head', headMesh, mats.vertexBase, { castShadows: false, receiveShadows: true }),
    );

    // 腿 + 靴子合并为 1 个共享 Mesh，左右腿各 1 DC
    const legMesh = getSharedMesh(device, lib, `avatar:leg:${meshDetail}`, () =>
      mergeMeshes([
        boxPart([0.21, 0.8, 0.24], [0, -0.42, 0], 0.08, meshDetail, COLORS.trousers),
        boxPart([0.25, 0.14, 0.36], [0, -0.83, 0.05], 0.055, meshDetail, COLORS.shoe),
      ]),
    );
    for (const side of [-1, 1]) {
      const pivot = new pc.Entity(`leg-${side}`);
      pivot.setLocalPosition(side * 0.16, 0.9, 0);
      pivot.addChild(
        meshEntity('leg', legMesh, mats.vertexBase, { castShadows: false, receiveShadows: true }),
      );
      body.addChild(pivot);
      legs.push(pivot);
    }

    // 手臂共享 Mesh，左右臂各 1 DC（full 档附带共享手球）
    const armMesh = getSharedMesh(device, lib, `avatar:arm:${meshDetail}`, () =>
      shapePart('capsule', [0.2, 0.64, 0.2], [0, -0.3, 0], meshDetail),
    );
    const handMesh =
      detail === 'full'
        ? getSharedMesh(device, lib, `avatar:hand:${meshDetail}`, () =>
            shapePart('sphere', [0.15, 0.15, 0.15], [0, -0.65, 0], meshDetail),
          )
        : null;
    for (const side of [-1, 1]) {
      const pivot = new pc.Entity(`arm-${side}`);
      pivot.setLocalPosition(side * 0.34, 1.5, 0);
      pivot.addChild(
        meshEntity('arm', armMesh, coat.coatDark, { castShadows: false, receiveShadows: true }),
      );
      if (handMesh) {
        pivot.addChild(
          meshEntity('hand', handMesh, mats.skin, { castShadows: false, receiveShadows: true }),
        );
      }
      body.addChild(pivot);
      arms.push(pivot);
    }
  }

  let phase = 0;
  let airBlend = 0;

  const update = (dt: number, motion?: AvatarMotion): void => {
    const speed = motion?.speed ?? 0;
    const airborne = motion?.airborne ?? false;
    airBlend += ((airborne ? 1 : 0) - airBlend) * Math.min(1, dt * 10);

    phase += dt * (0.9 + speed * 0.16);
    const walk = Math.min(0.62, speed * 0.11);
    const stride = Math.sin(phase * Math.PI * 2) * walk * (1 - airBlend);

    if (legs.length === 2) {
      legs[0].setLocalEulerAngles(stride * 58 + airBlend * 18, 0, 0);
      legs[1].setLocalEulerAngles(-stride * 58 - airBlend * 12, 0, 0);
    }
    if (arms.length === 2) {
      arms[0].setLocalEulerAngles(-stride * 42 - airBlend * 28, 0, -4 + airBlend * 14);
      arms[1].setLocalEulerAngles(stride * 42 - airBlend * 28, 0, 4 - airBlend * 14);
    }

    const bob = Math.abs(Math.sin(phase * Math.PI * 2)) * walk * 0.035;
    const breath = Math.sin(phase * 1.1) * 0.008 * (1 - Math.min(1, speed));
    body.setLocalPosition(0, bob + breath, 0);
    body.setLocalEulerAngles(0, Math.sin(phase * Math.PI) * walk * 2, 0);
  };

  return {
    root,
    update,
    destroy(): void {
      // 共享 Mesh 由 MaterialLibrary 统一管理生命周期，这里只销毁实体即可
      root.destroy();
    },
  };
}
