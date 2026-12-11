/**
 * 小游戏场地：涂鸦大战的涂色地板 / 站到最后的蜂窝塔。
 *
 * 复用展厅的物理角色、其他玩家同步和材质库；这里只负责场地几何、
 * 涂鸦贴图、蜂窝块和奖励箱的表现。
 */
import * as pc from 'playcanvas';
import type { HallBlueprint, Vec3Tuple } from '../types';
import { quadMesh, shapeMesh, type RawMesh } from '../kit/meshgen';
import { buildEnvironment, loadAmmo } from '../engine/app';
import { meshEntity, meshFromRaw } from '../engine/geometry';
import { MaterialLibrary } from '../engine/materials';
import { createPlayer } from '../engine/player';
import { createPost } from '../engine/post';
import { createRemotePlayers, type RemotePlayerState } from '../engine/remotePlayers';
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
  onProgress?: (progress: number) => void;
}

const ARENA_WIDTH = 28;
const ARENA_DEPTH = 20;
const GRID_W = 28;
const GRID_H = 20;
const CELL_PX = 32;
const PAINT_W = GRID_W * CELL_PX;
const PAINT_H = GRID_H * CELL_PX;

// 与后端 HEX_SIZE 对齐：1.15 是外接圆半径，相邻六边形刚好拼合
const HEX_MESH_RADIUS = 1.15;
const HEX_INRADIUS = (HEX_MESH_RADIUS * Math.sqrt(3)) / 2;
const HEX_THICKNESS = 0.3;
const BASE_Y = 2.2;
// 层间距要大于第三人称镜头高度（约 2.6m）加上镜头碰撞留白，
// 否则掉到下一层后上层蜂窝会挡住镜头、把镜头顶到角色后脑勺。
const LAYER_GAP = 4.2;

/** 与后端 hallGames.ts 的蜂窝塔参数保持一致，供 HUD 推算等待位置 */
export const LTS_BASE_Y = BASE_Y;
export const LTS_LAYER_GAP = LAYER_GAP;
export const GRAFFITI_TOTAL_CELLS = GRID_W * GRID_H;

const WAIT_COLORS = {
  floor: '#1a2030',
  grid: 'rgba(176, 196, 255, 0.08)',
  wall: '#1d2230',
  trim: '#7c5cff',
  trimWarm: '#ffc14d',
};

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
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

  // 侧面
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

  // 顶面 / 底面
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

function createPaintSurface(device: pc.GraphicsDevice): {
  texture: pc.Texture;
  paint(cells: Array<[number, number]>): void;
  reset(): void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = PAINT_W;
  canvas.height = PAINT_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建涂鸦画布');

  const drawBase = (): void => {
    ctx.fillStyle = WAIT_COLORS.floor;
    ctx.fillRect(0, 0, PAINT_W, PAINT_H);
    ctx.strokeStyle = WAIT_COLORS.grid;
    ctx.lineWidth = 1;
    for (let x = 0; x <= GRID_W; x++) {
      ctx.beginPath();
      ctx.moveTo(x * CELL_PX + 0.5, 0);
      ctx.lineTo(x * CELL_PX + 0.5, PAINT_H);
      ctx.stroke();
    }
    for (let y = 0; y <= GRID_H; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * CELL_PX + 0.5);
      ctx.lineTo(PAINT_W, y * CELL_PX + 0.5);
      ctx.stroke();
    }
  };
  drawBase();

  const texture = new pc.Texture(device, {
    name: 'graffiti-floor',
    width: PAINT_W,
    height: PAINT_H,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
    anisotropy: 8,
  });
  texture.setSource(canvas);

  return {
    texture,
    paint(cells): void {
      if (cells.length === 0) return;
      for (const [index, colorIndex] of cells) {
        const gx = index % GRID_W;
        const gz = Math.floor(index / GRID_W);
        if (gx < 0 || gx >= GRID_W || gz < 0 || gz >= GRID_H) continue;
        // 画布行从上往下；引擎把画布顶部映射到场地 -Z 一侧，所以 gz 直接当行号
        const py = gz * CELL_PX;
        ctx.globalAlpha = 0.94;
        ctx.fillStyle = PLAYER_COLORS[colorIndex] ?? '#ffffff';
        ctx.fillRect(gx * CELL_PX + 1, py + 1, CELL_PX - 2, CELL_PX - 2);
      }
      ctx.globalAlpha = 1;
      texture.upload();
    },
    reset(): void {
      drawBase();
      texture.upload();
    },
  };
}

export async function createArenaScene(options: ArenaOptions): Promise<ArenaScene> {
  const { canvas, game, layers } = options;
  const report = options.onProgress ?? (() => {});
  report(0.02);

  const app = new pc.Application(canvas, {
    graphicsDeviceOptions: {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    },
  });
  app.setCanvasFillMode(pc.FILLMODE_NONE);
  const device = app.graphicsDevice;
  device.maxPixelRatio = 2;

  await loadAmmo(app);
  report(0.35);
  await nextFrame();

  buildEnvironment(app, 'arena');
  app.scene.exposure = 1.05;
  app.scene.ambientLight = new pc.Color(0.42, 0.47, 0.62);
  app.scene.clusteredLightingEnabled = true;
  app.scene.fog.type = pc.FOG_LINEAR;
  app.scene.fog.color = new pc.Color(0.025, 0.028, 0.04);
  app.scene.fog.start = 30;
  app.scene.fog.end = 76;

  const lib = new MaterialLibrary(app);
  const root = new pc.Entity('arena');
  app.root.addChild(root);

  const paint = game === 'graffiti' ? createPaintSurface(device) : null;
  if (paint) lib.own(paint.texture);

  const addStaticBox = (
    name: string,
    pos: Vec3Tuple,
    size: Vec3Tuple,
    material?: pc.StandardMaterial,
    receiveShadows = true,
  ): pc.Entity => {
    const entity = new pc.Entity(name);
    entity.setPosition(pos[0], pos[1], pos[2]);
    if (material) {
      const visual = meshEntity(
        `${name}-mesh`,
        meshFromRaw(device, shapeMesh('box', size, 1)),
        material,
        { castShadows: false, receiveShadows },
      );
      entity.addChild(visual);
    }
    entity.addComponent('collision', {
      type: 'box',
      halfExtents: new pc.Vec3(size[0] / 2, size[1] / 2, size[2] / 2),
    });
    entity.addComponent('rigidbody', { type: pc.BODYTYPE_STATIC, friction: 0.6 });
    root.addChild(entity);
    return entity;
  };

  const wallMaterial = lib.solid(WAIT_COLORS.wall, { gloss: 0.25 });
  const trimMaterial = lib.solid('#1b1530', {
    emissive: WAIT_COLORS.trim,
    emissiveIntensity: 1.1,
    gloss: 0.3,
  });
  const trimWarmMaterial = lib.solid('#2a2110', {
    emissive: WAIT_COLORS.trimWarm,
    emissiveIntensity: 1.0,
    gloss: 0.3,
  });

  if (game === 'graffiti' && paint) {
    const floorMaterial = lib.textured(paint.texture, {
      emissiveMap: true,
      emissiveIntensity: 0.66,
      gloss: 0.12,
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

    // 地板碰撞
    addStaticBox('floor-collider', [0, -0.2, 0], [ARENA_WIDTH, 0.4, ARENA_DEPTH], undefined, false);

    const wallH = 3.4;
    const halfW = ARENA_WIDTH / 2 + 0.35;
    const halfD = ARENA_DEPTH / 2 + 0.35;
    addStaticBox('wall-w', [-halfW, wallH / 2, 0], [0.7, wallH, ARENA_DEPTH + 1], wallMaterial);
    addStaticBox('wall-e', [halfW, wallH / 2, 0], [0.7, wallH, ARENA_DEPTH + 1], wallMaterial);
    addStaticBox('wall-n', [0, wallH / 2, -halfD], [ARENA_WIDTH + 1, wallH, 0.7], wallMaterial);
    addStaticBox('wall-s', [0, wallH / 2, halfD], [ARENA_WIDTH + 1, wallH, 0.7], wallMaterial);

    // 墙顶霓虹边
    for (const [x, z, mat] of [
      [-halfW + 0.1, 0, trimMaterial],
      [halfW - 0.1, 0, trimWarmMaterial],
    ] as Array<[number, number, pc.StandardMaterial]>) {
      const strip = meshEntity(
        'wall-trim',
        meshFromRaw(device, shapeMesh('box', [0.12, 0.12, ARENA_DEPTH + 0.6], 1)),
        mat,
        { castShadows: false, receiveShadows: false },
      );
      strip.setPosition(x, wallH + 0.05, z);
      root.addChild(strip);
    }
    for (const z of [-halfD + 0.1, halfD - 0.1]) {
      const strip = meshEntity(
        'wall-trim',
        meshFromRaw(device, shapeMesh('box', [ARENA_WIDTH + 0.6, 0.12, 0.12], 1)),
        trimMaterial,
        { castShadows: false, receiveShadows: false },
      );
      strip.setPosition(0, wallH + 0.05, z);
      root.addChild(strip);
    }

    // 角落灯柱
    for (const x of [-halfW + 0.6, halfW - 0.6]) {
      for (const z of [-halfD + 0.6, halfD - 0.6]) {
        const post = meshEntity(
          'corner-post',
          meshFromRaw(device, shapeMesh('cylinder', [0.34, 4.6, 0.34], 1)),
          wallMaterial,
          { castShadows: false, receiveShadows: false },
        );
        post.setPosition(x, 2.3, z);
        root.addChild(post);
        const glow = meshEntity(
          'corner-glow',
          meshFromRaw(device, shapeMesh('sphere', [0.4, 0.4, 0.4], 1)),
          trimMaterial,
          { castShadows: false, receiveShadows: false },
        );
        glow.setPosition(x, 4.75, z);
        root.addChild(glow);
      }
    }
  } else {
    // 蜂窝塔底部深渊
    const baseMaterial = lib.solid('#101420', { gloss: 0.2 });
    const base = meshEntity(
      'arena-base',
      meshFromRaw(device, shapeMesh('cylinder', [22, 0.6, 22], 1)),
      baseMaterial,
      { castShadows: false, receiveShadows: false },
    );
    base.setPosition(0, -2.4, 0);
    root.addChild(base);

    const rim = meshEntity(
      'arena-rim',
      meshFromRaw(device, shapeMesh('torus', [19, 0.18, 19], 1)),
      trimWarmMaterial,
      { castShadows: false, receiveShadows: false },
    );
    rim.setPosition(0, -2.05, 0);
    root.addChild(rim);
  }

  // 灯光
  const ambient = new pc.Entity('arena-ambient');
  ambient.addComponent('light', {
    type: 'directional',
    color: new pc.Color(0.82, 0.86, 1),
    intensity: 0.78,
    castShadows: true,
  });
  ambient.setEulerAngles(52, 30, 0);
  root.addChild(ambient);

  const lights: Array<{ x: number; z: number; color: pc.Color }> = [
    { x: -12, z: -8, color: new pc.Color(0.55, 0.35, 1) },
    { x: 12, z: -8, color: new pc.Color(0.3, 0.8, 1) },
    { x: -12, z: 8, color: new pc.Color(1, 0.65, 0.3) },
    { x: 12, z: 8, color: new pc.Color(0.55, 0.35, 1) },
  ];
  for (const item of lights) {
    const light = new pc.Entity('arena-omni');
    light.addComponent('light', {
      type: 'omni',
      color: item.color,
      intensity: 1.15,
      range: 24,
    });
    light.setPosition(item.x, 6.5, item.z);
    root.addChild(light);
  }

  const player = createPlayer(app, lib, BLUEPRINT);
  const post = createPost(app, player.camera, 'arena');
  const remotes = createRemotePlayers(app, lib);

  if (game === 'lts') {
    const topY = BASE_Y + Math.max(0, layers - 1) * LAYER_GAP;
    player.teleport([0, topY + 1.6, 0], 0);
  } else {
    player.teleport([0, 0, 6], 180);
  }

  // ---------- 蜂窝块 ----------
  const sharedHexMesh = meshFromRaw(device, hexMesh(HEX_MESH_RADIUS, HEX_THICKNESS));
  const solidTileMaterial = lib.solid('#22314a', {
    emissive: '#2f6f9e',
    emissiveIntensity: 0.5,
    gloss: 0.45,
  });
  const warnTileMaterial = lib.solid('#4a3417', {
    emissive: '#ffb347',
    emissiveIntensity: 1.0,
    gloss: 0.35,
  });

  interface TileEntity {
    entity: pc.Entity;
    state: 'solid' | 'warning' | 'gone';
  }
  const tiles = new Map<number, TileEntity>();

  const applyTileState = (
    tile: TileEntity,
    state: 'solid' | 'warning' | 'gone',
    force = false,
  ): void => {
    if (!force && tile.state === state) return;
    tile.state = state;
    const entity = tile.entity;
    if (state === 'gone') {
      if (entity.rigidbody) entity.removeComponent('rigidbody');
      if (entity.collision) entity.removeComponent('collision');
      entity.enabled = false;
      return;
    }
    entity.enabled = true;
    if (!entity.collision) {
      // 圆柱碰撞体内切于六边形，避免方形碰撞体伸出块外、在缺口处托住玩家
      entity.addComponent('collision', {
        type: 'cylinder',
        radius: HEX_INRADIUS,
        height: HEX_THICKNESS,
      });
    }
    if (!entity.rigidbody) {
      entity.addComponent('rigidbody', { type: pc.BODYTYPE_STATIC, friction: 0.65 });
    }
    const instances = entity.render?.meshInstances;
    if (instances) {
      const material = state === 'warning' ? warnTileMaterial : solidTileMaterial;
      for (const instance of instances) instance.material = material;
    }
  };

  const clearTiles = (): void => {
    for (const tile of tiles.values()) tile.entity.destroy();
    tiles.clear();
  };

  const setTiles = (list: ArenaTileInit[]): void => {
    clearTiles();
    for (const tile of list) {
      const entity = meshEntity(
        'hex-tile',
        sharedHexMesh,
        tile.state === 'warning' ? warnTileMaterial : solidTileMaterial,
        { castShadows: false, receiveShadows: true },
      );
      entity.setPosition(tile.x, tile.y, tile.z);
      root.addChild(entity);
      const entry: TileEntity = { entity, state: 'solid' };
      tiles.set(tile.id, entry);
      applyTileState(entry, tile.state, true);
    }
  };

  const tileDelta = (warn: number[], gone: number[]): void => {
    for (const id of warn) {
      const tile = tiles.get(id);
      if (tile && tile.state === 'solid') applyTileState(tile, 'warning');
    }
    for (const id of gone) {
      const tile = tiles.get(id);
      if (tile) applyTileState(tile, 'gone');
    }
  };

  // ---------- 奖励箱 ----------
  const boxMaterial = lib.solid('#5a4310', {
    emissive: '#ffd24a',
    emissiveIntensity: 1.25,
    gloss: 0.4,
  });
  const boxCoreMaterial = lib.solid('#fff4c9', {
    emissive: '#fff0b0',
    emissiveIntensity: 1.8,
    gloss: 0.2,
  });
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
      const shell = meshEntity(
        'reward-shell',
        meshFromRaw(device, shapeMesh('box', [0.78, 0.78, 0.78], 1)),
        boxMaterial,
        { castShadows: false, receiveShadows: false },
      );
      entity.addChild(shell);
      const core = meshEntity(
        'reward-core',
        meshFromRaw(device, shapeMesh('box', [0.3, 0.3, 0.3], 1)),
        boxCoreMaterial,
        { castShadows: false, receiveShadows: false },
      );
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

  // ---------- 冻结（等待开始 / 冰冻道具） ----------
  let frozen = false;
  let frozenPosition: pc.Vec3 | null = null;

  const setFrozen = (value: boolean): void => {
    if (value === frozen) return;
    frozen = value;
    if (value) {
      frozenPosition = player.entity.getPosition().clone();
      if (player.entity.rigidbody) player.entity.rigidbody.linearVelocity = pc.Vec3.ZERO;
    } else {
      frozenPosition = null;
    }
  };

  const teleport = (pos: Vec3Tuple, yaw: number): void => {
    player.teleport(pos, yaw);
    if (frozen) frozenPosition = player.entity.getPosition().clone();
  };

  // ---------- 指针锁 ----------
  const lockHandlers = new Set<(locked: boolean) => void>();
  const reqLock = (): void => {
    if (document.pointerLockElement !== canvas) canvas.requestPointerLock();
  };
  const isLocked = (): boolean => document.pointerLockElement === canvas;
  const onLockChange = (): void => {
    const value = isLocked();
    for (const handler of lockHandlers) handler(value);
  };
  document.addEventListener('pointerlockchange', onLockChange);

  let elapsed = 0;
  const onUpdate = (dt: number): void => {
    elapsed += dt;
    if (frozen && frozenPosition && player.entity.rigidbody) {
      player.entity.rigidbody.teleport(frozenPosition, pc.Vec3.ZERO);
    }
    player.update(dt);
    post?.update(dt);
    remotes.update(dt, player.camera);

    for (const box of boxes.values()) {
      const base = box.entity.getPosition();
      box.entity.setPosition(base.x, 0.95 + Math.sin(elapsed * 2.2 + box.phase) * 0.12, base.z);
      box.entity.rotate(0, dt * 55, 0);
    }
  };
  app.on('update', onUpdate);

  const resize = (): void => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) device.resizeCanvas(rect.width, rect.height);
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  window.addEventListener('resize', resize);
  resize();

  app.start();
  report(0.9);
  await nextFrame();
  report(1);

  let destroyed = false;
  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    document.removeEventListener('pointerlockchange', onLockChange);
    window.removeEventListener('resize', resize);
    resizeObserver.disconnect();
    app.off('update', onUpdate);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    clearTiles();
    for (const box of boxes.values()) box.entity.destroy();
    boxes.clear();
    sharedHexMesh.destroy();
    post?.destroy();
    remotes.destroy();
    player.destroy();
    root.destroy();
    lib.destroy();
    app.destroy();
  };

  const scene: ArenaScene = {
    setRemotePlayers(players): void {
      remotes.apply(players);
    },
    teleport,
    getState(): ArenaState {
      const p = player.entity.getPosition();
      const velocity = player.entity.rigidbody?.linearVelocity;
      const speed = velocity ? Math.hypot(velocity.x, velocity.z) : 0;
      const front = new pc.Vec3(0, 0, 1);
      player.model.getRotation().transformVector(front, front);
      return {
        position: [p.x, p.y, p.z],
        yaw: Math.atan2(front.x, front.z),
        speed,
        moving: speed > 0.4,
        airborne: velocity ? velocity.y < -0.8 || velocity.y > 0.6 : false,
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
