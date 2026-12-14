/**
 * 3D 展厅运行时：PlayCanvas 应用、Ammo 物理、环境光照、交互检测。
 *
 * 只在浏览器里跑；不依赖 Vue，方便路由层随意挂载/销毁。
 */
import * as pc from 'playcanvas';
import ammoGlueUrl from 'ammojs-typed/wasm?url';
import ammoWasmUrl from 'ammojs-typed/ammo.wasm.wasm?url';
import { quadMesh, shapeMesh } from '../kit/meshgen';
import type { DoorDef, HallArtwork, HallBlueprint, ThemeKey, Vec3Tuple } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import { buildHall } from './hall';
import { createDoorTexture, createHallTitleTexture } from './labels';
import { hexColor, MaterialLibrary } from './materials';
import { createPaintingRig, createPlaceholderTexture, type PaintingRig } from './paintings';
import { createPlayer, type PlayerRig } from './player';
import { createPost } from './post';
import {
  detectHallQuality,
  HALL_QUALITY_PROFILES,
  type HallQuality,
} from './quality';
import { createRemotePlayers, type RemotePlayerState } from './remotePlayers';
import { createGameRings, hallRingSpots, type HallRingKind } from './rings';

export type HallFocus =
  | { kind: 'artwork'; artwork: HallArtwork }
  | { kind: 'door'; door: DoorDef }
  | { kind: 'ring'; ring: HallRingKind };

export type HallEvent =
  | { type: 'ready' }
  | { type: 'focus'; focus: HallFocus | null }
  | { type: 'activate'; focus: HallFocus }
  | { type: 'pointerlock'; locked: boolean };

export interface HallSigns {
  /** 两道门的牌子文字：[标题, 副标题] */
  next?: [string, string];
  prev?: [string, string];
}

export interface HallSceneOptions {
  canvas: HTMLCanvasElement;
  blueprint: HallBlueprint;
  signs?: HallSigns;
  /** 画质档位；不传则按显卡自动匹配 */
  quality?: HallQuality;
  /** 0–1，用于加载进度条 */
  onProgress?: (progress: number) => void;
}

export interface HallState {
  position: Vec3Tuple;
  camera: Vec3Tuple;
  /** 朝向，弧度，0 = +Z */
  yaw: number;
  speed: number;
  moving: boolean;
  airborne: boolean;
  locked: boolean;
  focus: HallFocus | null;
}

export interface HallScene {
  readonly blueprint: HallBlueprint;
  setArtworks(artworks: HallArtwork[]): void;
  /** 用服务端名单全量更新其他访客 */
  setRemotePlayers(players: RemotePlayerState[]): void;
  /** 切换画质档位（像素比 / 后期 / 阴影 / 补光） */
  setQuality(quality: HallQuality): void;
  getQuality(): HallQuality;
  teleport(pos: Vec3Tuple, yaw: number): void;
  getState(): HallState;
  on(handler: (event: HallEvent) => void): () => void;
  /** 开发/测试用：绕过指针锁直接触发当前交互 */
  activate(force?: boolean): void;
  destroy(): void;
}

const DOOR_DEFAULT_SIGNS: Required<HallSigns> = {
  next: ['下一页', '继续参观'],
  prev: ['上一页', '返回入口'],
};

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** 加载 Ammo 并挂到 window 上，让 PlayCanvas 的物理系统能接管 */
export function loadAmmo(app: pc.Application): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(new Error(error));
      else resolve();
    };
    const timer = window.setTimeout(() => finish('物理引擎加载超时'), 20000);

    pc.WasmModule.setConfig('Ammo', {
      glueUrl: ammoGlueUrl,
      wasmUrl: ammoWasmUrl,
      errorHandler: (error) => finish(`物理引擎加载失败：${error}`),
    });
    pc.WasmModule.getInstance('Ammo', (instance: unknown) => {
      (globalThis as unknown as { Ammo?: unknown }).Ammo = instance;
      // engine-only 用法下引擎不会自己触发这个回调，需要手动通知物理系统
      (app as unknown as { onLibrariesLoaded(): void }).onLibrariesLoaded();
      finish();
    });
  });
}

/** 用一张程序化的等距柱状图烘出环境反射；展厅用暖金穹顶，竞技场用冷蓝夜空 */
export function buildEnvironment(
  app: pc.Application,
  variant: 'hall' | 'arena' = 'hall',
): pc.Texture {
  const arena = variant === 'arena';
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  if (arena) {
    gradient.addColorStop(0, '#12233d');
    gradient.addColorStop(0.42, '#0d1828');
    gradient.addColorStop(0.62, '#070d16');
    gradient.addColorStop(1, '#020306');
  } else {
    gradient.addColorStop(0, '#f7e7c4');
    gradient.addColorStop(0.42, '#b89662');
    gradient.addColorStop(0.62, '#6b543c');
    gradient.addColorStop(1, '#1c1713');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);
  // 几块更亮的光斑，让金属反射有层次
  ctx.globalAlpha = arena ? 0.24 : 0.35;
  const spots: Array<[number, number, number, string]> = arena
    ? [
        [110, 60, 46, '#7b5cff'],
        [300, 40, 34, '#2f8fff'],
        [430, 80, 52, '#ffc14d'],
      ]
    : [
        [110, 60, 46, '#fff6dd'],
        [300, 40, 34, '#fff6dd'],
        [430, 80, 52, '#fff6dd'],
      ];
  for (const [x, y, r, color] of spots) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.globalAlpha = 1;

  const equirect = new pc.Texture(app.graphicsDevice, {
    name: 'equirect',
    width: 512,
    height: 256,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
  });
  equirect.setSource(canvas);

  const lighting = pc.EnvLighting.generateLightingSource(equirect, { size: 64 });
  const atlas = pc.EnvLighting.generateAtlas(lighting, {
    size: 128,
    numReflectionSamples: 256,
    numAmbientSamples: 512,
  });
  equirect.destroy();
  lighting.destroy();
  app.scene.envAtlas = atlas;
  return atlas;
}

interface BoardOptions {
  width: number;
  height: number;
  pos: Vec3Tuple;
  rotY: number;
}

/** 墙上的一块发光牌匾：深色底板 + 文字贴图 */
function addBoard(
  app: pc.Application,
  lib: MaterialLibrary,
  theme: ThemeKey,
  texture: pc.Texture,
  options: BoardOptions,
): pc.Entity {
  const root = new pc.Entity('board');
  root.setPosition(options.pos[0], options.pos[1], options.pos[2]);
  root.setEulerAngles(0, options.rotY, 0);

  const backing = meshEntity(
    'board-backing',
    meshFromRaw(app.graphicsDevice, shapeMesh('box', [options.width + 0.12, options.height + 0.12, 0.08], 1)),
    lib.role('dark', theme),
    { castShadows: false, receiveShadows: true },
  );
  backing.setLocalPosition(0, 0, 0.02);
  root.addChild(backing);

  const face = meshEntity(
    'board-face',
    meshFromRaw(app.graphicsDevice, quadMesh(options.width, options.height)),
    lib.textured(texture, { emissiveMap: true, emissiveIntensity: 0.5, gloss: 0.2 }),
    { castShadows: false, receiveShadows: false },
  );
  face.setLocalPosition(0, 0, 0.075);
  root.addChild(face);

  app.root.addChild(root);
  return root;
}

/** 门洞尽头的光廊：暖色渐变，比一块纯白面板有纵深感 */
function createPortalTexture(device: pc.GraphicsDevice): pc.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');

  const vertical = ctx.createLinearGradient(0, 0, 0, 512);
  vertical.addColorStop(0, '#1b1510');
  vertical.addColorStop(0.45, '#4a3420');
  vertical.addColorStop(0.78, '#a5763f');
  vertical.addColorStop(1, '#e8b97a');
  ctx.fillStyle = vertical;
  ctx.fillRect(0, 0, 512, 512);

  const glow = ctx.createRadialGradient(256, 400, 20, 256, 400, 300);
  glow.addColorStop(0, 'rgba(255, 232, 190, 0.95)');
  glow.addColorStop(0.45, 'rgba(255, 210, 150, 0.45)');
  glow.addColorStop(1, 'rgba(255, 210, 150, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 512);

  const texture = new pc.Texture(device, {
    name: 'door-portal',
    width: 512,
    height: 512,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
    anisotropy: 8,
  });
  texture.setSource(canvas);
  return texture;
}

/** 门洞里透出的光廊与门内的溢光 */
function addPortals(
  app: pc.Application,
  lib: MaterialLibrary,
  blueprint: HallBlueprint,
): void {
  const portalTexture = createPortalTexture(app.graphicsDevice);
  lib.own(portalTexture);
  const portalMaterial = lib.textured(portalTexture, {
    emissiveMap: true,
    emissiveIntensity: 0.8,
    gloss: 0.08,
  });

  for (const door of blueprint.doors) {
    const root = new pc.Entity('door-portal');
    root.setPosition(door.pos[0], door.pos[1], door.pos[2]);
    root.setEulerAngles(0, door.rotY, 0);

    const quad = meshEntity(
      'portal',
      meshFromRaw(app.graphicsDevice, quadMesh(door.width - 0.1, door.height - 0.1)),
      portalMaterial,
      { castShadows: false, receiveShadows: false },
    );
    // 门洞背板前表面位于 -0.27，光廊要再往前一点，避免共面 z-fighting 把渐变切成条纹
    quad.setLocalPosition(0, door.height / 2, -0.235);
    root.addChild(quad);

    const spill = new pc.Entity('door-spill');
    spill.addComponent('light', {
      type: 'omni',
      color: new pc.Color(1, 0.82, 0.6),
      intensity: 0.32,
      range: 7,
    });
    spill.setLocalPosition(0, 2.2, 0.4);
    root.addChild(spill);

    app.root.addChild(root);
  }
}

/** 标题牌与门楣指示牌 */
function addSignage(
  app: pc.Application,
  lib: MaterialLibrary,
  blueprint: HallBlueprint,
  signs: Required<HallSigns>,
): void {
  const device = app.graphicsDevice;
  const [w, h, d] = blueprint.size;
  const theme = blueprint.theme;

  const titleTexture = createHallTitleTexture(device, blueprint.title, blueprint.subtitle);
  lib.own(titleTexture);
  // 个人展厅较小，标题牌会与页面标题在视觉上打架，改用页面标题即可
  if (blueprint.key !== 'personal') {
    const titleWidth = Math.min(7.4, w * 0.3);
    addBoard(app, lib, theme, titleTexture, {
      width: titleWidth,
      height: titleWidth * 0.25,
      pos: [0, h - 1.55, -d / 2 + 0.14],
      rotY: 0,
    });
  }

  for (const door of blueprint.doors) {
    const pair = door.kind === 'next' ? signs.next : signs.prev;
    const texture = createDoorTexture(device, pair[0], pair[1]);
    lib.own(texture);
    const normal = new pc.Vec3(Math.sin((door.rotY * Math.PI) / 180), 0, Math.cos((door.rotY * Math.PI) / 180));
    const width = Math.min(3.2, door.width + 0.4);
    addBoard(app, lib, theme, texture, {
      width,
      height: width / 3,
      pos: [
        door.pos[0] + normal.x * 0.18,
        door.height + 0.98,
        door.pos[2] + normal.z * 0.18,
      ],
      rotY: door.rotY,
    });
  }
}

export async function createHallScene(options: HallSceneOptions): Promise<HallScene> {
  const { canvas, blueprint } = options;
  const report = options.onProgress ?? (() => {});
  let quality = options.quality ?? detectHallQuality();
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
  device.maxPixelRatio = HALL_QUALITY_PROFILES[quality].pixelRatio;
  // 场景销毁后主动归还 WebGL 上下文，避免反复进出耗光浏览器的上下文配额
  const rawGl = (device as unknown as { gl?: WebGLRenderingContext | null }).gl;

  await loadAmmo(app);
  report(0.32);
  await nextFrame();

  buildEnvironment(app);
  report(0.48);

  app.scene.exposure = 1.1;
  app.scene.ambientLight = scaledColor(blueprint.ambient, blueprint.ambientIntensity);
  app.scene.clusteredLightingEnabled = true;
  if (blueprint.fog) {
    app.scene.fog.type = pc.FOG_LINEAR;
    app.scene.fog.color = hexColor(blueprint.fog.color);
    app.scene.fog.start = blueprint.fog.start;
    app.scene.fog.end = blueprint.fog.end;
  }

  const lib = new MaterialLibrary(app);
  const hall = buildHall(app, lib, blueprint);
  const rings = createGameRings(app, lib, blueprint);
  report(0.62);
  await nextFrame();

  addPortals(app, lib, blueprint);
  addSignage(app, lib, blueprint, { ...DOOR_DEFAULT_SIGNS, ...options.signs });

  const player = createPlayer(app, lib, blueprint);
  const profile = HALL_QUALITY_PROFILES[quality];
  const post = createPost(app, player.camera, 'hall', {
    tier: profile.postTier,
    pixelRatio: profile.pixelRatio,
    auto: false,
  });
  const remotes = createRemotePlayers(app, lib);
  const placeholder = createPlaceholderTexture(device);
  lib.own(placeholder);
  const paintings: PaintingRig[] = blueprint.slots.map((slot, index) =>
    createPaintingRig(app, lib, slot, index, {
      theme: blueprint.theme,
      placeholder,
      accentLights: profile.accentLights,
    }),
  );
  report(0.78);
  await nextFrame();

  // 画质档位：阴影、补光与后期一起调，切换时无需重建场景
  const applyQuality = (next: HallQuality): void => {
    quality = next;
    const settings = HALL_QUALITY_PROFILES[next];
    for (const rig of paintings) rig.setAccentLights(settings.accentLights);
    app.root.forEach((entity) => {
      const light = (entity as pc.Entity).light;
      if (!light) return;
      if (entity.name === 'painting-light' || entity.name === 'ring-light') {
        light.enabled = settings.accentLights;
        return;
      }
      if (entity.name === 'light-directional') {
        light.castShadows = settings.shadows;
        if (settings.shadows) light.shadowResolution = settings.shadowResolution;
      }
    });
    if (post) {
      post.setTier(settings.postTier, settings.pixelRatio);
    } else {
      device.maxPixelRatio = settings.pixelRatio;
      app.resizeCanvas();
    }
  };
  applyQuality(quality);

  const handlers = new Set<(event: HallEvent) => void>();
  const emit = (event: HallEvent): void => {
    for (const handler of handlers) handler(event);
  };

  let destroyed = false;
  let focus: HallFocus | null = null;
  let cooldown = 0;
  let locked = false;

  const isLocked = (): boolean => document.pointerLockElement === canvas;

  const setFocus = (next: HallFocus | null): void => {
    const same = ((): boolean => {
      if (!focus && !next) return true;
      if (!focus || !next) return false;
      if (focus.kind === 'artwork' && next.kind === 'artwork') {
        return focus.artwork.id === next.artwork.id;
      }
      if (focus.kind === 'door' && next.kind === 'door') {
        return focus.door.kind === next.door.kind;
      }
      if (focus.kind === 'ring' && next.kind === 'ring') {
        return focus.ring === next.ring;
      }
      return false;
    })();
    if (same) return;
    focus = next;
    for (const rig of paintings) {
      rig.setFocused(!!(next && next.kind === 'artwork' && next.artwork.id === rig.artwork?.id));
    }
    emit({ type: 'focus', focus });
  };

  const updateFocus = (): void => {
    if (!isLocked()) {
      setFocus(null);
      return;
    }
    const cameraPos = player.camera.getPosition();
    const forward = player.camera.forward;
    const scorePoint = (point: pc.Vec3): number | null => {
      const to = new pc.Vec3().sub2(point, cameraPos);
      const distance = to.length();
      if (distance < 0.001) return null;
      to.mulScalar(1 / distance);
      const dot = forward.dot(to);
      if (dot < 0.45) return null;
      return distance * (1.45 - dot);
    };

    const candidates: Array<{ score: number; focus: HallFocus }> = [];
    for (const rig of paintings) {
      const entry = rig.artwork;
      if (!entry) continue;
      if (rig.root.getPosition().distance(player.entity.getPosition()) > 9) continue;
      const score = scorePoint(rig.root.getPosition());
      if (score !== null) candidates.push({ score, focus: { kind: 'artwork', artwork: entry } });
    }
    for (const door of blueprint.doors) {
      scoredDoor(door, player, scorePoint, (score) => {
        candidates.push({ score, focus: { kind: 'door', door } });
      });
    }
    // 站进光圈即可互动，不要求视线正对
    const playerPos = player.entity.getPosition();
    for (const spot of hallRingSpots(blueprint)) {
      if (playerPos.y > 3) continue;
      if (Math.hypot(playerPos.x - spot.x, playerPos.z - spot.z) > 2.1) continue;
      candidates.push({ score: -1, focus: { kind: 'ring', ring: spot.kind } });
    }
    let best: { score: number; focus: HallFocus } | null = null;
    for (const candidate of candidates) {
      if (!best || candidate.score < best.score) best = candidate;
    }
    setFocus(best ? best.focus : null);
  };

  const activate = (force = false): void => {
    if (destroyed || !focus) return;
    if (!force && !isLocked()) return;
    if (focus.kind === 'door' && cooldown > 0) return;
    const current = focus;
    if (current.kind === 'door') cooldown = 1.2;
    emit({ type: 'activate', focus: current });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'KeyE' || event.repeat) return;
    activate();
  };
  window.addEventListener('keydown', onKeyDown, true);

  const onPointerLockChange = (): void => {
    locked = isLocked();
    if (!locked) setFocus(null);
    emit({ type: 'pointerlock', locked });
  };
  document.addEventListener('pointerlockchange', onPointerLockChange);

  const onUpdate = (dt: number): void => {
    if (destroyed) return;
    if (cooldown > 0) cooldown = Math.max(0, cooldown - dt);
    player.update(dt);
    post?.update(dt);
    remotes.update(dt, player.camera);
    for (const ring of rings) ring.update(dt, player.camera);
    updateFocus();
  };
  app.on('update', onUpdate);

  const resize = (): void => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      device.resizeCanvas(rect.width, rect.height);
    }
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  window.addEventListener('resize', resize);
  resize();

  app.start();
  report(0.94);
  await nextFrame();
  report(1);
  emit({ type: 'ready' });

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    handlers.clear();
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', resize);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    resizeObserver.disconnect();
    app.off('update', onUpdate);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    for (const rig of paintings) rig.destroy();
    for (const ring of rings) ring.destroy();
    post?.destroy();
    remotes.destroy();
    player.destroy();
    hall.root.destroy();
    lib.destroy();
    app.destroy();
    // PlayCanvas 的 destroy 不释放 WebGL 上下文，长期来回切场景会把配额耗尽
    rawGl?.getExtension('WEBGL_lose_context')?.loseContext();
  };

  const scene: HallScene = {
    blueprint,
    setArtworks(artworks: HallArtwork[]): void {
      const list = artworks.map((entry) => ({ ...entry }));
      const accentLights = HALL_QUALITY_PROFILES[quality].accentLights;
      paintings.forEach((rig, index) => {
        rig.setAccentLights(accentLights);
        rig.setArtwork(list[index] ?? null);
      });
      setFocus(null);
    },
    setRemotePlayers(players: RemotePlayerState[]): void {
      remotes.apply(players);
    },
    setQuality(next: HallQuality): void {
      if (!destroyed) applyQuality(next);
    },
    getQuality(): HallQuality {
      return quality;
    },
    teleport(pos: Vec3Tuple, yaw: number): void {
      player.teleport(pos, yaw);
      cooldown = 1.4;
      setFocus(null);
    },
    getState(): HallState {
      const p = player.entity.getPosition();
      const c = player.camera.getPosition();
      const velocity = player.entity.rigidbody?.linearVelocity;
      const speed = velocity ? Math.hypot(velocity.x, velocity.z) : 0;
      // 模型正面是局部 +Z；欧拉角在 180° 附近会分解成 (180,0,180)，
      // 直接用朝向向量算 yaw 才稳定。
      const front = new pc.Vec3(0, 0, 1);
      player.model.getRotation().transformVector(front, front);
      return {
        position: [p.x, p.y, p.z],
        camera: [c.x, c.y, c.z],
        yaw: Math.atan2(front.x, front.z),
        speed,
        moving: speed > 0.4,
        airborne: velocity ? velocity.y < -0.8 || velocity.y > 0.6 : false,
        locked: isLocked(),
        focus,
      };
    },
    on(handler): () => void {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    activate,
    destroy,
  };

  if (import.meta.env.DEV) {
    (window as unknown as { __and888Hall?: HallScene }).__and888Hall = scene;
    (window as unknown as { __and888App?: pc.Application }).__and888App = app;
  }
  return scene;
}

export function scaledColor(hex: string, intensity: number): pc.Color {
  const color = hexColor(hex);
  color.r *= intensity;
  color.g *= intensity;
  color.b *= intensity;
  return color;
}

function scoredDoor(
  door: DoorDef,
  player: PlayerRig,
  scorePoint: (point: pc.Vec3) => number | null,
  accept: (score: number) => void,
): void {
  const normal = new pc.Vec3(Math.sin((door.rotY * Math.PI) / 180), 0, Math.cos((door.rotY * Math.PI) / 180));
  const playerPos = player.entity.getPosition();
  const rel = new pc.Vec3().sub2(playerPos, new pc.Vec3(door.pos[0], playerPos.y, door.pos[2]));
  if (rel.dot(normal) < 0.3) return; // 只在门洞正面才交互
  if (rel.length() > 6.5) return;
  const point = new pc.Vec3(door.pos[0], door.height * 0.55, door.pos[2]);
  const score = scorePoint(point);
  if (score !== null) accept(score * 0.8);
}
