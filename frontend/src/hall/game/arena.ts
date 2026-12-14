/**
 * 小游戏场地：涂鸦大战的涂色地板 / 站到最后的蜂窝塔。
 *
 * 优化要点：
 * - 纯 TS PhysicsWorld 完全替代 Ammo.js WASM（0 刚体创建与 WASM 加载成本）；
 * - 站到最后（LTS）：185 块蜂窝改用 GPU Hardware Instancing（按 5 层 + 1 警戒 = 最多 6 个 Draw Call），
 *   开局/重开/警戒/塌陷仅更新实例矩阵缓冲并上传；
 * - 涂鸦大战：地板改用 28×20 Uint8Array 数据纹理（2.2KB 上传，PIXELFORMAT_RGBA8 / mipmaps:false /
 *   FILTER_NEAREST / anisotropy:1）+ 静态可平铺网格线覆层，墙体/灯柱/霓虹条/灯球全部 mergeMeshes 合批
 *   （17 DC → 4 DC），奖励箱共享场景级 pc.Mesh；
 * - 竞技场直接关闭方向光实时阴影，支持运行期画质切换、30fps 省电档、自动降档、DRS 与后台暂停。
 */
import * as pc from 'playcanvas';
import type { HallBlueprint, Vec3Tuple } from '../types';
import {
  mergeMeshes,
  quadMesh,
  shapeMesh,
  transformRawMesh,
  type RawMesh,
} from '../kit/meshgen';
import { buildEnvironment } from '../engine/app';
import { meshEntity, meshFromRaw } from '../engine/geometry';
import { MaterialLibrary } from '../engine/materials';
import {
  LTS_BASE_Y as PHYS_LTS_BASE_Y,
  LTS_HEX_INRADIUS,
  LTS_HEX_SIZE,
  LTS_HEX_THICKNESS,
  LTS_LAYER_GAP as PHYS_LTS_LAYER_GAP,
  PhysicsWorld,
} from '../engine/physics';
import { createPlayer } from '../engine/player';
import { createPost } from '../engine/post';
import {
  detectHallQuality,
  downgradeQuality,
  effectivePixelRatio,
  HALL_QUALITY_PROFILES,
  type FpsCap,
  type HallQuality,
} from '../engine/quality';
import { createRemotePlayers, type RemotePlayerState } from '../engine/remotePlayers';
import { hexToRgb } from '../procedural/textures';
import { PLAYER_COLORS } from './colors';

export type ArenaGame = 'graffiti' | 'lts';

export interface ArenaTileInit {
  id: number;
  x: number;
  y: number;
  z: number;
  state: 'solid' | 'warning' | 'gone';
}

export interface ArenaState {
  position: Vec3Tuple;
  yaw: number;
  speed: number;
  moving: boolean;
  airborne: boolean;
}

export interface ArenaScene {
  setRemotePlayers(players: RemotePlayerState[]): void;
  setQuality(quality: HallQuality): void;
  getQuality(): HallQuality;
  setFpsCap(cap: FpsCap): void;
  getFpsCap(): FpsCap;
  onQualityChange(handler: (quality: HallQuality, auto: boolean) => void): () => void;
  teleport(pos: Vec3Tuple, yaw: number): void;
  getState(): ArenaState;
  paint(cells: Array<[number, number]>): void;
  resetPaint(): void;
  setTiles(tiles: ArenaTileInit[]): void;
  tileDelta(warn: number[], gone: number[]): void;
  setBoxes(boxes: Array<{ id: number; x: number; z: number }>): void;
  setFrozen(frozen: boolean): void;
  requestLock(): void;
  isLocked(): boolean;
  onLockChange(handler: (locked: boolean) => void): () => void;
  destroy(): void;
}

export interface ArenaOptions {
  canvas: HTMLCanvasElement;
  game: ArenaGame;
  layers: number;
  /** 画质档位；不传则按显卡自动匹配 */
  quality?: HallQuality;
  /** 是否允许帧率过低时自动降档 */
  autoQuality?: boolean;
  /** 帧率上限（0 不限 / 30 省电） */
  fpsCap?: FpsCap;
  onProgress?: (progress: number) => void;
}

const ARENA_WIDTH = 28;
const ARENA_DEPTH = 20;
const GRID_W = 28;
const GRID_H = 20;

const HEX_MESH_RADIUS = LTS_HEX_SIZE;
const HEX_THICKNESS = LTS_HEX_THICKNESS;
const BASE_Y = PHYS_LTS_BASE_Y;
const LAYER_GAP = PHYS_LTS_LAYER_GAP;

/** 与后端 hallGames.ts 的蜂窝塔参数保持一致，供 HUD 推算等待位置 */
export const LTS_BASE_Y = BASE_Y;
export const LTS_LAYER_GAP = LAYER_GAP;
export const GRAFFITI_TOTAL_CELLS = GRID_W * GRID_H;

const WAIT_COLORS = {
  floor: '#1a2030',
  wall: '#1d2230',
  trim: '#7c5cff',
  trimWarm: '#ffc14d',
};

const BASE_AMBIENT = new pc.Color(0.42, 0.47, 0.62);

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** sRGB 0–255 转线性字节 0–255，确保 PIXELFORMAT_RGBA8 在 GAMMA_SRGB 下色彩准确 */
function srgbToLinearByte(c: number): number {
  const f = c / 255;
  const lin = f <= 0.04045 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4);
  return Math.min(255, Math.max(0, Math.round(lin * 255)));
}

function hexToLinearRgba(hex: string, alpha = 255): [number, number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  return [srgbToLinearByte(r), srgbToLinearByte(g), srgbToLinearByte(b), alpha];
}

/** 点顶六棱柱：宽 2R，高 h，中心在原点 */
function hexMesh(radius: number, height: number): RawMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const top = height / 2;
  const bottom = -height / 2;
  const corners: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i + Math.PI / 6;
    corners.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }

  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push((x / (radius * 2) + 0.5) * 1, (z / (radius * 2) + 0.5) * 1);
    return index;
  };

  for (let i = 0; i < 6; i++) {
    const [x1, z1] = corners[i];
    const [x2, z2] = corners[(i + 1) % 6];
    const nx = x1 + x2;
    const nz = z1 + z2;
    const inv = 1 / Math.hypot(nx, nz);
    const a = vertex(x1, bottom, z1, nx * inv, 0, nz * inv);
    const b = vertex(x2, bottom, z2, nx * inv, 0, nz * inv);
    const c = vertex(x2, top, z2, nx * inv, 0, nz * inv);
    const d = vertex(x1, top, z1, nx * inv, 0, nz * inv);
    indices.push(a, b, c, a, c, d);
  }

  for (const up of [true, false]) {
    const y = up ? top : bottom;
    const center = vertex(0, y, 0, 0, up ? 1 : -1, 0);
    const ring: number[] = [];
    for (const [x, z] of corners) ring.push(vertex(x, y, z, 0, up ? 1 : -1, 0));
    for (let i = 0; i < 6; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % 6];
      if (up) indices.push(center, b, a);
      else indices.push(center, a, b);
    }
  }

  return { positions, normals, uvs, indices };
}

const BLUEPRINT: HallBlueprint = {
  key: 'arena',
  title: '',
  subtitle: '',
  theme: 'studio',
  size: [ARENA_WIDTH, 14, ARENA_DEPTH],
  blocks: [],
  slots: [],
  doors: [],
  lights: [],
  ambient: '#6b7899',
  ambientIntensity: 0.6,
  spawn: { pos: [0, 0, 0], yaw: 0 },
};

interface TilePalette {
  base: string;
  edge: string;
  ink: string;
}

const LAYER_PALETTE: TilePalette[] = [
  { base: '#1d3550', edge: '#5f9cff', ink: '#bcd8ff' },
  { base: '#1d4b55', edge: '#3fc3d6', ink: '#b5f1f8' },
  { base: '#2b4d33', edge: '#6bcf86', ink: '#c4f2c9' },
  { base: '#55431d', edge: '#e2ad45', ink: '#ffe5ae' },
  { base: '#5a2838', edge: '#e36f93', ink: '#ffc6d8' },
];

function paletteForLayer(layer: number, layers: number): TilePalette {
  if (layers <= 1) return LAYER_PALETTE[LAYER_PALETTE.length - 1];
  const t = Math.min(1, Math.max(0, layer / (layers - 1)));
  return LAYER_PALETTE[Math.round(t * (LAYER_PALETTE.length - 1))];
}

function hexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i + Math.PI / 6;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function canvasTexture(
  device: pc.GraphicsDevice,
  canvas: HTMLCanvasElement,
  name: string,
  anisotropy: number,
): pc.Texture {
  const texture = new pc.Texture(device, {
    name,
    width: canvas.width,
    height: canvas.height,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
    anisotropy,
  });
  texture.setSource(canvas);
  return texture;
}

/** 六边形顶面贴图：亮边 + 层数小圆点 */
function createHexTileTexture(
  device: pc.GraphicsDevice,
  palette: TilePalette,
  layerNumber: number,
  anisotropy: number,
): pc.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建蜂窝贴图');
  const cx = 128;
  const cy = 128;

  ctx.fillStyle = palette.base;
  ctx.fillRect(0, 0, 256, 256);
  const sheen = ctx.createRadialGradient(cx, cy, 12, cx, cy, 132);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  sheen.addColorStop(0.6, 'rgba(255, 255, 255, 0.04)');
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 256, 256);

  hexPath(ctx, cx, cy, 118);
  ctx.lineWidth = 10;
  ctx.strokeStyle = palette.edge;
  ctx.stroke();

  hexPath(ctx, cx, cy, 94);
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = palette.edge;
  ctx.stroke();
  ctx.globalAlpha = 1;

  const count = Math.min(5, Math.max(1, layerNumber));
  const gap = 26;
  const startX = cx - ((count - 1) * gap) / 2;
  ctx.fillStyle = palette.ink;
  ctx.shadowColor = palette.edge;
  ctx.shadowBlur = 12;
  for (let i = 0; i < count; i++) {
    ctx.beginPath();
    ctx.arc(startX + i * gap, cy, 6.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  return canvasTexture(device, canvas, `hex-layer-${layerNumber}`, anisotropy);
}

/** 即将消失的块：琥珀色底 + 裂纹 */
function createWarningTileTexture(device: pc.GraphicsDevice, anisotropy: number): pc.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建蜂窝警戒贴图');
  const cx = 128;
  const cy = 128;

  ctx.fillStyle = '#3d2a0b';
  ctx.fillRect(0, 0, 256, 256);

  hexPath(ctx, cx, cy, 118);
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#ffb347';
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 196, 92, 0.85)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    const angle = (Math.PI * 2 * i) / 7 + 0.35;
    const length = 46 + (i % 3) * 22;
    const midX = cx + Math.cos(angle) * length * 0.55;
    const midY = cy + Math.sin(angle) * length * 0.55;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(midX + Math.cos(angle + 0.35) * 14, midY + Math.sin(angle + 0.35) * 14);
    ctx.lineTo(cx + Math.cos(angle) * length, cy + Math.sin(angle) * length);
    ctx.stroke();
  }

  ctx.fillStyle = '#ffe0a0';
  ctx.beginPath();
  ctx.arc(cx, cy, 9, 0, Math.PI * 2);
  ctx.fill();

  return canvasTexture(device, canvas, 'hex-warning', anisotropy);
}

/**
 * 涂鸦地板 28×20 轻量数据纹理（2.2KB）：
 * 用 PIXELFORMAT_RGBA8 + mipmaps:false + FILTER_NEAREST + anisotropy:1 彻底取代 896×640（2.29MB）
 * Canvas 全量重传与 Mipmap 生成，配合静态可平铺网格线覆层保持清晰观感。
 */
function createPaintSurface(device: pc.GraphicsDevice): {
  texture: pc.Texture;
  gridTexture: pc.Texture;
  paint(cells: Array<[number, number]>): void;
  reset(): void;
} {
  const pixels = new Uint8Array(GRID_W * GRID_H * 4);
  const floorRgba = hexToLinearRgba(WAIT_COLORS.floor, 255);
  const playerRgbas = PLAYER_COLORS.map((hex) => hexToLinearRgba(hex, 255));

  const fillBase = (): void => {
    for (let i = 0; i < GRID_W * GRID_H; i++) {
      const o = i * 4;
      pixels[o] = floorRgba[0];
      pixels[o + 1] = floorRgba[1];
      pixels[o + 2] = floorRgba[2];
      pixels[o + 3] = floorRgba[3];
    }
  };
  fillBase();

  const texture = new pc.Texture(device, {
    name: 'graffiti-floor',
    width: GRID_W,
    height: GRID_H,
    format: pc.PIXELFORMAT_RGBA8,
    mipmaps: false,
    minFilter: pc.FILTER_NEAREST,
    magFilter: pc.FILTER_NEAREST,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
    anisotropy: 1,
    levels: [pixels],
  });

  // 静态细网格线贴图（64×64 平铺 28×20 次，只上传一次）
  const gridCanvas = document.createElement('canvas');
  gridCanvas.width = 64;
  gridCanvas.height = 64;
  const gctx = gridCanvas.getContext('2d');
  if (!gctx) throw new Error('无法创建涂鸦网格画布');
  gctx.clearRect(0, 0, 64, 64);
  gctx.strokeStyle = 'rgba(12, 16, 26, 0.42)';
  gctx.lineWidth = 2;
  gctx.strokeRect(1, 1, 62, 62);
  gctx.strokeStyle = 'rgba(176, 196, 255, 0.14)';
  gctx.lineWidth = 1;
  gctx.strokeRect(2.5, 2.5, 59, 59);

  const gridTexture = new pc.Texture(device, {
    name: 'graffiti-grid',
    width: 64,
    height: 64,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_REPEAT,
    addressV: pc.ADDRESS_REPEAT,
    anisotropy: 2,
  });
  gridTexture.setSource(gridCanvas);

  return {
    texture,
    gridTexture,
    paint(cells): void {
      if (cells.length === 0) return;
      for (const [index, colorIndex] of cells) {
        if (index < 0 || index >= GRID_W * GRID_H) continue;
        const rgba = playerRgbas[colorIndex] ?? [255, 255, 255, 255];
        const o = index * 4;
        pixels[o] = rgba[0];
        pixels[o + 1] = rgba[1];
        pixels[o + 2] = rgba[2];
        pixels[o + 3] = rgba[3];
      }
      texture.upload();
    },
    reset(): void {
      fillBase();
      texture.upload();
    },
  };
}

/** 写入第 idx 个实例的 4×4 列主序平移矩阵 */
function writeTranslationMatrix(out: Float32Array, idx: number, x: number, y: number, z: number): void {
  const o = idx * 16;
  out[o] = 1;
  out[o + 1] = 0;
  out[o + 2] = 0;
  out[o + 3] = 0;
  out[o + 4] = 0;
  out[o + 5] = 1;
  out[o + 6] = 0;
  out[o + 7] = 0;
  out[o + 8] = 0;
  out[o + 9] = 0;
  out[o + 10] = 1;
  out[o + 11] = 0;
  out[o + 12] = x;
  out[o + 13] = y;
  out[o + 14] = z;
  out[o + 15] = 1;
}

interface InstancedTileBatch {
  entity: pc.Entity;
  meshInstance: pc.MeshInstance;
  vb: pc.VertexBuffer;
  data: Float32Array;
  capacity: number;
}

export async function createArenaScene(options: ArenaOptions): Promise<ArenaScene> {
  const { canvas, game, layers } = options;
  const report = options.onProgress ?? (() => {});
  report(0.05);

  let quality = options.quality ?? detectHallQuality();
  let fpsCap: FpsCap = options.fpsCap ?? 0;
  const autoQuality = options.autoQuality ?? true;
  const initialProfile = HALL_QUALITY_PROFILES[quality];
  const postOff = new URLSearchParams(window.location.search).get('post') === 'off';
  const useNativeAntialias = quality !== 'low' && (postOff || initialProfile.postTier >= 3);

  const app = new pc.Application(canvas, {
    graphicsDeviceOptions: {
      antialias: useNativeAntialias,
      alpha: false,
      powerPreference: 'high-performance',
    },
  });
  app.setCanvasFillMode(pc.FILLMODE_NONE);
  const device = app.graphicsDevice;
  device.maxPixelRatio = effectivePixelRatio(quality);
  const rawGl = (device as unknown as { gl?: WebGLRenderingContext | null }).gl;

  const lib = new MaterialLibrary(app, quality);
  const physics = new PhysicsWorld();

  let envAtlas: pc.Texture | null = null;
  const syncEnvironment = (next: HallQuality): void => {
    if (next === 'low') {
      app.scene.envAtlas = null;
      return;
    }
    if (!envAtlas) {
      envAtlas = buildEnvironment(app, 'arena');
      lib.own(envAtlas);
    } else {
      app.scene.envAtlas = envAtlas;
    }
  };
  syncEnvironment(quality);
  report(0.32);
  await nextFrame();

  app.scene.exposure = 1.05;
  app.scene.ambientLight = new pc.Color(
    BASE_AMBIENT.r * initialProfile.ambientBoost,
    BASE_AMBIENT.g * initialProfile.ambientBoost,
    BASE_AMBIENT.b * initialProfile.ambientBoost,
  );
  app.scene.clusteredLightingEnabled = quality !== 'low';
  app.scene.fog.type = pc.FOG_LINEAR;
  app.scene.fog.color = new pc.Color(0.025, 0.028, 0.04);
  app.scene.fog.start = 30;
  app.scene.fog.end = 76;

  const root = new pc.Entity('arena');
  app.root.addChild(root);

  const paint = game === 'graffiti' ? createPaintSurface(device) : null;
  if (paint) {
    lib.own(paint.texture);
    lib.own(paint.gridTexture);
  }

  const wallMaterial = lib.solid(WAIT_COLORS.wall, { gloss: 0.25 });
  const trimMaterial = lib.solid('#1b1530', {
    emissive: WAIT_COLORS.trim,
    emissiveIntensity: 1.1,
    gloss: 0.3,
    unlit: true,
  });
  const trimWarmMaterial = lib.solid('#2a2110', {
    emissive: WAIT_COLORS.trimWarm,
    emissiveIntensity: 1.0,
    gloss: 0.3,
    unlit: true,
  });

  const meshDetail = initialProfile.meshDetail;

  if (game === 'graffiti' && paint) {
    const floorMaterial = lib.textured(paint.texture, {
      unlit: true,
      emissiveIntensity: 0.92,
    });
    const floor = meshEntity(
      'paint-floor',
      meshFromRaw(device, quadMesh(ARENA_WIDTH, ARENA_DEPTH)),
      floorMaterial,
      { castShadows: false, receiveShadows: false },
    );
    floor.setLocalEulerAngles(-90, 0, 0);
    floor.setLocalPosition(0, 0.02, 0);
    root.addChild(floor);

    const gridMaterial = lib.textured(paint.gridTexture, {
      unlit: true,
      emissiveIntensity: 1,
      opacityMap: true,
      depthWrite: false,
    });
    const gridOverlay = meshEntity(
      'paint-grid',
      meshFromRaw(device, quadMesh(ARENA_WIDTH, ARENA_DEPTH, GRID_W, GRID_H)),
      gridMaterial,
      { castShadows: false, receiveShadows: false },
    );
    gridOverlay.setLocalEulerAngles(-90, 0, 0);
    gridOverlay.setLocalPosition(0, 0.026, 0);
    root.addChild(gridOverlay);

    // 纯 TS 地板与四墙碰撞
    physics.addBoxFromTransform([0, -0.2, 0], [ARENA_WIDTH, 0.4, ARENA_DEPTH]);
    const wallH = 3.4;
    const halfW = ARENA_WIDTH / 2 + 0.35;
    const halfD = ARENA_DEPTH / 2 + 0.35;
    const wallDefs: Array<{ pos: Vec3Tuple; size: Vec3Tuple }> = [
      { pos: [-halfW, wallH / 2, 0], size: [0.7, wallH, ARENA_DEPTH + 1] },
      { pos: [halfW, wallH / 2, 0], size: [0.7, wallH, ARENA_DEPTH + 1] },
      { pos: [0, wallH / 2, -halfD], size: [ARENA_WIDTH + 1, wallH, 0.7] },
      { pos: [0, wallH / 2, halfD], size: [ARENA_WIDTH + 1, wallH, 0.7] },
    ];
    const wallParts: RawMesh[] = [];
    for (const def of wallDefs) {
      physics.addBoxFromTransform(def.pos, def.size);
      wallParts.push(transformRawMesh(shapeMesh('box', def.size, 1, meshDetail), def.pos));
    }
    // 4 角落灯柱与 4 墙合批为 1 次 Draw Call
    const purpleParts: RawMesh[] = [];
    for (const x of [-halfW + 0.6, halfW - 0.6]) {
      for (const z of [-halfD + 0.6, halfD - 0.6]) {
        wallParts.push(
          transformRawMesh(shapeMesh('cylinder', [0.34, 4.6, 0.34], 1, meshDetail), [x, 2.3, z]),
        );
        purpleParts.push(
          transformRawMesh(shapeMesh('sphere', [0.4, 0.4, 0.4], 1, meshDetail), [x, 4.75, z]),
        );
      }
    }
    const wallsEntity = meshEntity(
      'arena-walls-merged',
      meshFromRaw(device, mergeMeshes(wallParts)),
      wallMaterial,
      { castShadows: false, receiveShadows: false },
    );
    root.addChild(wallsEntity);

    // 紫色霓虹条（3 条）+ 4 灯球合批为 1 次 Draw Call
    purpleParts.push(
      transformRawMesh(shapeMesh('box', [0.12, 0.12, ARENA_DEPTH + 0.6], 1), [-halfW + 0.1, wallH + 0.05, 0]),
      transformRawMesh(shapeMesh('box', [ARENA_WIDTH + 0.6, 0.12, 0.12], 1), [0, wallH + 0.05, -halfD + 0.1]),
      transformRawMesh(shapeMesh('box', [ARENA_WIDTH + 0.6, 0.12, 0.12], 1), [0, wallH + 0.05, halfD - 0.1]),
    );
    const purpleEntity = meshEntity(
      'arena-trim-purple-merged',
      meshFromRaw(device, mergeMeshes(purpleParts)),
      trimMaterial,
      { castShadows: false, receiveShadows: false },
    );
    root.addChild(purpleEntity);

    // 东墙暖色霓虹条（1 DC）
    const warmStrip = meshEntity(
      'arena-trim-warm',
      meshFromRaw(device, shapeMesh('box', [0.12, 0.12, ARENA_DEPTH + 0.6], 1)),
      trimWarmMaterial,
      { castShadows: false, receiveShadows: false },
    );
    warmStrip.setPosition(halfW - 0.1, wallH + 0.05, 0);
    root.addChild(warmStrip);

    physics.setBounds({
      minX: -ARENA_WIDTH / 2,
      maxX: ARENA_WIDTH / 2,
      minZ: -ARENA_DEPTH / 2,
      maxZ: ARENA_DEPTH / 2,
    });
  } else {
    const baseMaterial = lib.solid('#101420', { gloss: 0.2 });
    const base = meshEntity(
      'arena-base',
      meshFromRaw(device, shapeMesh('cylinder', [22, 0.6, 22], 1, meshDetail)),
      baseMaterial,
      { castShadows: false, receiveShadows: false },
    );
    base.setPosition(0, -2.4, 0);
    root.addChild(base);

    const rim = meshEntity(
      'arena-rim',
      meshFromRaw(device, shapeMesh('torus', [19, 0.18, 19], 1, meshDetail)),
      trimWarmMaterial,
      { castShadows: false, receiveShadows: false },
    );
    rim.setPosition(0, -2.05, 0);
    root.addChild(rim);

    physics.setBounds({
      minX: -24,
      maxX: 24,
      minZ: -24,
      maxZ: 24,
    });
  }

  // 竞技场灯光：方向光彻底关闭实时阴影，避免动态蜂窝/地板场景的无效 Shadow Pass
  const ambient = new pc.Entity('arena-ambient');
  ambient.addComponent('light', {
    type: 'directional',
    color: new pc.Color(0.82, 0.86, 1),
    intensity: 0.78,
    castShadows: false,
  });
  ambient.setEulerAngles(52, 30, 0);
  root.addChild(ambient);

  const omniLights: pc.LightComponent[] = [];
  const lights: Array<{ x: number; z: number; color: pc.Color }> = [
    { x: -12, z: -8, color: new pc.Color(0.55, 0.35, 1) },
    { x: 12, z: -8, color: new pc.Color(0.3, 0.8, 1) },
    { x: -12, z: 8, color: new pc.Color(1, 0.65, 0.3) },
    { x: 12, z: 8, color: new pc.Color(0.55, 0.35, 1) },
  ];
  for (const item of lights) {
    const light = new pc.Entity('arena-omni');
    const component = light.addComponent('light', {
      type: 'omni',
      color: item.color,
      intensity: 1.15,
      range: 24,
      enabled: quality !== 'low' && initialProfile.accentLights,
    }) as pc.LightComponent;
    omniLights.push(component);
    light.setPosition(item.x, 6.5, item.z);
    root.addChild(light);
  }

  const player = createPlayer(app, lib, BLUEPRINT, physics);
  const remotes = createRemotePlayers(app, lib);

  if (game === 'lts') {
    const topY = BASE_Y + Math.max(0, layers - 1) * LAYER_GAP;
    player.teleport([0, topY + 1.6, 0], 0);
  } else {
    player.teleport([0, 0, 6], 180);
  }

  // ---------- LTS 蜂窝块 Hardware Instancing（最多 5 层 + 1 警戒 = 6 Draw Calls） ----------
  const sharedHexMesh = meshFromRaw(device, hexMesh(HEX_MESH_RADIUS, HEX_THICKNESS));
  sharedHexMesh.incRefCount();

  const instancingFormat = pc.VertexFormat.getDefaultInstancingFormat(device);
  const layerMaterials = new Map<number, pc.StandardMaterial>();
  const tileMaterial = (layer: number): pc.StandardMaterial => {
    const cached = layerMaterials.get(layer);
    if (cached) return cached;
    const texture = createHexTileTexture(
      device,
      paletteForLayer(layer, layers),
      layer + 1,
      lib.getAnisotropy(),
    );
    lib.own(texture);
    const material = lib.textured(texture, {
      emissiveMap: true,
      emissiveIntensity: 0.46,
      gloss: 0.5,
    });
    material.name = `hex-layer-${layer + 1}`;
    layerMaterials.set(layer, material);
    return material;
  };
  const warnTexture = createWarningTileTexture(device, lib.getAnisotropy());
  lib.own(warnTexture);
  const warnTileMaterial = lib.textured(warnTexture, {
    emissiveMap: true,
    emissiveIntensity: 0.85,
    gloss: 0.35,
  });
  warnTileMaterial.name = 'hex-warning';

  const layerBatches = new Map<number, InstancedTileBatch>();
  let warnBatch: InstancedTileBatch | null = null;

  const createTileBatch = (
    name: string,
    material: pc.StandardMaterial,
    capacity: number,
  ): InstancedTileBatch => {
    const safeCap = Math.max(1, capacity);
    const data = new Float32Array(safeCap * 16);
    const vb = new pc.VertexBuffer(device, instancingFormat, safeCap, {
      usage: pc.BUFFER_DYNAMIC,
      data,
    });
    const meshInstance = new pc.MeshInstance(sharedHexMesh, material);
    meshInstance.setInstancing(vb, false);
    meshInstance.instancingCount = 0;

    const entity = new pc.Entity(name);
    entity.addComponent('render', {
      meshInstances: [meshInstance],
      castShadows: false,
      receiveShadows: false,
    });
    entity.enabled = false;
    root.addChild(entity);
    return { entity, meshInstance, vb, data, capacity: safeCap };
  };

  const ensureBatchCapacity = (
    batch: InstancedTileBatch,
    needed: number,
  ): void => {
    if (needed <= batch.capacity) return;
    batch.meshInstance.setInstancing(null);
    batch.vb.destroy();
    const nextCap = Math.max(needed, batch.capacity * 2);
    batch.data = new Float32Array(nextCap * 16);
    batch.vb = new pc.VertexBuffer(device, instancingFormat, nextCap, {
      usage: pc.BUFFER_DYNAMIC,
      data: batch.data,
    });
    batch.capacity = nextCap;
    batch.meshInstance.setInstancing(batch.vb, false);
  };

  interface TileState {
    id: number;
    x: number;
    y: number;
    z: number;
    layer: number;
    state: 'solid' | 'warning' | 'gone';
  }
  const tileMap = new Map<number, TileState>();

  const syncInstancedTiles = (): void => {
    const byLayer = new Map<number, TileState[]>();
    const warningList: TileState[] = [];

    for (const tile of tileMap.values()) {
      if (tile.state === 'gone') continue;
      if (tile.state === 'warning') {
        warningList.push(tile);
      } else {
        let list = byLayer.get(tile.layer);
        if (!list) {
          list = [];
          byLayer.set(tile.layer, list);
        }
        list.push(tile);
      }
    }

    // 更新各层 solid 实例缓冲
    for (const [layer, list] of byLayer) {
      let batch = layerBatches.get(layer);
      if (!batch) {
        batch = createTileBatch(
          `hex-batch-layer-${layer}`,
          tileMaterial(layer),
          Math.max(40, list.length),
        );
        layerBatches.set(layer, batch);
      }
      ensureBatchCapacity(batch, list.length);
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        writeTranslationMatrix(batch.data, i, t.x, t.y, t.z);
      }
      batch.vb.setData(batch.data);
      batch.meshInstance.instancingCount = list.length;
      batch.entity.enabled = list.length > 0;
    }
    // 清空已无存活块的层级批次
    for (const [layer, batch] of layerBatches) {
      if (!byLayer.has(layer)) {
        batch.meshInstance.instancingCount = 0;
        batch.entity.enabled = false;
      }
    }

    // 更新警戒批次
    if (warningList.length > 0) {
      if (!warnBatch) {
        warnBatch = createTileBatch(
          'hex-batch-warning',
          warnTileMaterial,
          Math.max(32, warningList.length),
        );
      }
      ensureBatchCapacity(warnBatch, warningList.length);
      for (let i = 0; i < warningList.length; i++) {
        const t = warningList[i];
        writeTranslationMatrix(warnBatch.data, i, t.x, t.y, t.z);
      }
      warnBatch.vb.setData(warnBatch.data);
      warnBatch.meshInstance.instancingCount = warningList.length;
      warnBatch.entity.enabled = true;
    } else if (warnBatch) {
      warnBatch.meshInstance.instancingCount = 0;
      warnBatch.entity.enabled = false;
    }
  };

  const destroyTileBatches = (): void => {
    for (const batch of layerBatches.values()) {
      batch.meshInstance.setInstancing(null);
      batch.vb.destroy();
      batch.entity.destroy();
    }
    layerBatches.clear();
    if (warnBatch) {
      warnBatch.meshInstance.setInstancing(null);
      warnBatch.vb.destroy();
      warnBatch.entity.destroy();
      warnBatch = null;
    }
  };

  const setTiles = (list: ArenaTileInit[]): void => {
    tileMap.clear();
    const physTiles: Array<{ id: number; x: number; y: number; z: number; solid: boolean; radius: number; thickness: number }> = [];
    for (const tile of list) {
      const layer = Math.max(0, Math.round((tile.y - BASE_Y) / LAYER_GAP));
      tileMap.set(tile.id, {
        id: tile.id,
        x: tile.x,
        y: tile.y,
        z: tile.z,
        layer,
        state: tile.state,
      });
      physTiles.push({
        id: tile.id,
        x: tile.x,
        y: tile.y,
        z: tile.z,
        solid: tile.state !== 'gone',
        radius: LTS_HEX_INRADIUS,
        thickness: HEX_THICKNESS,
      });
    }
    physics.setHexTiles(physTiles);
    syncInstancedTiles();
  };

  const tileDelta = (warn: number[], gone: number[]): void => {
    let changed = false;
    for (const id of warn) {
      const tile = tileMap.get(id);
      if (tile && tile.state === 'solid') {
        tile.state = 'warning';
        changed = true;
      }
    }
    for (const id of gone) {
      const tile = tileMap.get(id);
      if (tile && tile.state !== 'gone') {
        tile.state = 'gone';
        physics.setHexTileSolid(id, false);
        changed = true;
      }
    }
    if (changed) syncInstancedTiles();
  };

  // ---------- 奖励箱（复用场景级共享 Mesh） ----------
  const boxMaterial = lib.solid('#5a4310', {
    emissive: '#ffd24a',
    emissiveIntensity: 1.25,
    gloss: 0.4,
    unlit: true,
  });
  const boxCoreMaterial = lib.solid('#fff4c9', {
    emissive: '#fff0b0',
    emissiveIntensity: 1.8,
    gloss: 0.2,
    unlit: true,
  });
  const sharedBoxShellMesh = meshFromRaw(device, shapeMesh('box', [0.78, 0.78, 0.78], 1));
  sharedBoxShellMesh.incRefCount();
  const sharedBoxCoreMesh = meshFromRaw(device, shapeMesh('box', [0.3, 0.3, 0.3], 1));
  sharedBoxCoreMesh.incRefCount();

  interface BoxEntity {
    entity: pc.Entity;
    phase: number;
  }
  const boxes = new Map<number, BoxEntity>();

  const setBoxes = (list: Array<{ id: number; x: number; z: number }>): void => {
    const seen = new Set<number>();
    for (const box of list) {
      seen.add(box.id);
      if (boxes.has(box.id)) continue;
      const entity = new pc.Entity('reward-box');
      const shell = meshEntity('reward-shell', sharedBoxShellMesh, boxMaterial, {
        castShadows: false,
        receiveShadows: false,
      });
      entity.addChild(shell);
      const core = meshEntity('reward-core', sharedBoxCoreMesh, boxCoreMaterial, {
        castShadows: false,
        receiveShadows: false,
      });
      core.setLocalEulerAngles(45, 45, 0);
      entity.addChild(core);
      entity.setPosition(box.x, 0.9, box.z);
      root.addChild(entity);
      boxes.set(box.id, { entity, phase: Math.random() * Math.PI * 2 });
    }
    for (const [id, entry] of [...boxes]) {
      if (seen.has(id)) continue;
      entry.entity.destroy();
      boxes.delete(id);
    }
  };

  // ---------- 画质切换 / 自动降档 / 30fps / 后台暂停 ----------
  const qualityHandlers = new Set<(q: HallQuality, auto: boolean) => void>();
  let destroyed = false;
  let forceRenderOnce = true;
  let applyQualityImpl: (next: HallQuality, fromAuto: boolean) => void = () => {};

  const post = createPost(app, player.camera, 'arena', {
    tier: initialProfile.postTier,
    pixelRatio: effectivePixelRatio(quality),
    auto: autoQuality,
    fpsCap,
    drs: true,
    onDowngrade: () => {
      const next = downgradeQuality(quality);
      if (next) applyQualityImpl(next, true);
    },
  });

  const applyQuality = (next: HallQuality, fromAuto = false): void => {
    quality = next;
    const settings = HALL_QUALITY_PROFILES[next];
    const isLow = next === 'low';
    const targetRatio = effectivePixelRatio(next);

    syncEnvironment(next);
    lib.setQuality(next);
    remotes.setQuality(next);
    app.scene.clusteredLightingEnabled = !isLow;
    app.scene.ambientLight = new pc.Color(
      BASE_AMBIENT.r * settings.ambientBoost,
      BASE_AMBIENT.g * settings.ambientBoost,
      BASE_AMBIENT.b * settings.ambientBoost,
    );
    for (const light of omniLights) {
      light.enabled = !isLow && settings.accentLights;
    }

    if (post) {
      post.setTier(settings.postTier, targetRatio);
    } else {
      device.maxPixelRatio = targetRatio;
      app.resizeCanvas();
    }
    forceRenderOnce = true;
    if (fromAuto) {
      for (const handler of qualityHandlers) handler(next, true);
    }
  };
  applyQualityImpl = applyQuality;
  applyQuality(quality, false);

  // ---------- 冻结与传送 ----------
  const setFrozen = (value: boolean): void => {
    player.setFrozen(value);
  };

  const teleport = (pos: Vec3Tuple, yaw: number): void => {
    player.teleport(pos, yaw);
    forceRenderOnce = true;
  };

  // ---------- 指针锁与可见性 ----------
  const lockHandlers = new Set<(locked: boolean) => void>();
  const reqLock = (): void => {
    if (document.pointerLockElement !== canvas) {
      void Promise.resolve(canvas.requestPointerLock()).catch(() => {});
    }
  };
  const isLocked = (): boolean => document.pointerLockElement === canvas;
  const onLockChange = (): void => {
    const value = isLocked();
    for (const handler of lockHandlers) handler(value);
  };
  document.addEventListener('pointerlockchange', onLockChange);

  let hidden = document.hidden;
  let skipNextDt = false;
  let frameAccum = 0;
  const onVisibilityChange = (): void => {
    hidden = document.hidden;
    if (hidden) {
      app.autoRender = false;
      frameAccum = 0;
    } else {
      skipNextDt = true;
      frameAccum = 0;
      forceRenderOnce = true;
      post?.resetMetrics();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  let elapsed = 0;
  const onUpdate = (rawDt: number): void => {
    if (destroyed) return;
    if (hidden) {
      app.autoRender = false;
      return;
    }
    if (skipNextDt) {
      skipNextDt = false;
      app.autoRender = false;
      app.renderNextFrame = true;
      return;
    }

    const dt = Math.min(rawDt, 0.1);
    let stepDt = dt;
    if (fpsCap === 30) {
      app.autoRender = false;
      frameAccum += dt;
      if (!forceRenderOnce && frameAccum < 1 / 30 - 0.002) {
        return;
      }
      stepDt = Math.min(frameAccum || dt, 0.1);
      frameAccum = 0;
      forceRenderOnce = false;
      app.renderNextFrame = true;
    } else {
      app.autoRender = true;
      frameAccum = 0;
      forceRenderOnce = false;
    }

    elapsed += stepDt;
    player.update(stepDt);
    post?.update(stepDt);
    remotes.update(stepDt, player.camera);

    for (const box of boxes.values()) {
      const base = box.entity.getPosition();
      box.entity.setPosition(base.x, 0.95 + Math.sin(elapsed * 2.2 + box.phase) * 0.12, base.z);
      box.entity.rotate(0, stepDt * 55, 0);
    }
  };
  app.on('update', onUpdate);

  const resize = (): void => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      device.resizeCanvas(rect.width, rect.height);
      forceRenderOnce = true;
    }
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  window.addEventListener('resize', resize);
  resize();

  app.start();
  report(0.9);
  await nextFrame();
  report(1);

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    qualityHandlers.clear();
    lockHandlers.clear();
    document.removeEventListener('pointerlockchange', onLockChange);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('resize', resize);
    resizeObserver.disconnect();
    app.off('update', onUpdate);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    destroyTileBatches();
    tileMap.clear();
    physics.clearHexTiles();
    for (const box of boxes.values()) box.entity.destroy();
    boxes.clear();
    sharedBoxShellMesh.decRefCount();
    sharedBoxShellMesh.destroy();
    sharedBoxCoreMesh.decRefCount();
    sharedBoxCoreMesh.destroy();
    sharedHexMesh.decRefCount();
    sharedHexMesh.destroy();
    post?.destroy();
    remotes.destroy();
    player.destroy();
    root.destroy();
    app.scene.envAtlas = null;
    lib.destroy();
    app.destroy();
    rawGl?.getExtension('WEBGL_lose_context')?.loseContext();
  };

  const scene: ArenaScene = {
    setRemotePlayers(players): void {
      remotes.apply(players);
    },
    setQuality(next: HallQuality): void {
      if (destroyed) return;
      post?.setAuto(false);
      applyQuality(next, false);
    },
    getQuality(): HallQuality {
      return quality;
    },
    setFpsCap(cap: FpsCap): void {
      if (destroyed) return;
      fpsCap = cap;
      frameAccum = 0;
      post?.setFpsCap(cap);
      forceRenderOnce = true;
    },
    getFpsCap(): FpsCap {
      return fpsCap;
    },
    onQualityChange(handler): () => void {
      qualityHandlers.add(handler);
      return () => qualityHandlers.delete(handler);
    },
    teleport,
    getState(): ArenaState {
      const p = player.entity.getPosition();
      const motion = player.getMotion();
      const front = new pc.Vec3(0, 0, 1);
      player.model.getRotation().transformVector(front, front);
      return {
        position: [p.x, p.y, p.z],
        yaw: Math.atan2(front.x, front.z),
        speed: motion.speed,
        moving: motion.speed > 0.4,
        airborne: motion.airborne,
      };
    },
    paint(cells): void {
      paint?.paint(cells);
    },
    resetPaint(): void {
      paint?.reset();
    },
    setTiles,
    tileDelta,
    setBoxes,
    setFrozen,
    requestLock: reqLock,
    isLocked,
    onLockChange(handler): () => void {
      lockHandlers.add(handler);
      return () => lockHandlers.delete(handler);
    },
    destroy,
  };

  if (import.meta.env.DEV) {
    (window as unknown as { __and888Arena?: ArenaScene }).__and888Arena = scene;
    (window as unknown as { __and888ArenaApp?: pc.Application }).__and888ArenaApp = app;
  }
  return scene;
}
