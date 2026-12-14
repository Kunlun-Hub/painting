/**
 * 3D 展厅运行时：PlayCanvas 应用、纯 TS 轻量物理、环境光照、交互检测。
 *
 * 只在浏览器里跑；不依赖 Vue，方便路由层随意挂载/销毁。
 */
import * as pc from 'playcanvas';
import { quadMesh, shapeMesh } from '../kit/meshgen';
import type { DoorDef, HallArtwork, HallBlueprint, ThemeKey, Vec3Tuple } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import { buildHall } from './hall';
import { createDoorTexture, createHallTitleTexture } from './labels';
import { hexColor, MaterialLibrary } from './materials';
import {
  createPaintingRig,
  createPlaceholderTexture,
  PaintingUploadQueue,
  type PaintingRig,
} from './paintings';
import { PhysicsWorld } from './physics';
import { createPlayer, type PlayerRig } from './player';
import { createPost } from './post';
import {
  detectHallQuality,
  downgradeQuality,
  effectivePixelRatio,
  HALL_QUALITY_PROFILES,
  type FpsCap,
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
  | { type: 'pointerlock'; locked: boolean }
  | { type: 'quality'; quality: HallQuality; auto: boolean };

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
  /** 是否允许帧率过低时自动降档（未手动锁档时启用） */
  autoQuality?: boolean;
  /** 帧率上限（0 = 不限，30 = 30fps 省电模式） */
  fpsCap?: FpsCap;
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
  /** 手动切换画质档位（会锁定画质关闭自动降档） */
  setQuality(quality: HallQuality): void;
  getQuality(): HallQuality;
  /** 设置帧率上限（0 不限 / 30 省电） */
  setFpsCap(cap: FpsCap): void;
  getFpsCap(): FpsCap;
  /** 通知是否打开了详情/邀请/小游戏浮层，用于空闲降频 */
  setOverlayOpen(open: boolean): void;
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

const IDLE_RENDER_INTERVAL = 1 / 10;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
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
    lib.textured(texture, { unlit: true, emissiveIntensity: 0.92 }),
    { castShadows: false, receiveShadows: false },
  );
  face.setLocalPosition(0, 0, 0.075);
  root.addChild(face);

  app.root.addChild(root);
  return root;
}

/** 门洞尽头的光廊：暖色渐变，比一块纯白面板有纵深感 */
function createPortalTexture(device: pc.GraphicsDevice, anisotropy: number): pc.Texture {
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
    anisotropy,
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
  const portalTexture = createPortalTexture(app.graphicsDevice, lib.getAnisotropy());
  lib.own(portalTexture);
  const portalMaterial = lib.textured(portalTexture, {
    unlit: true,
    emissiveIntensity: 0.9,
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
  const anisotropy = lib.getAnisotropy();

  // 仅在非私人展厅创建 HallTitleTexture，避免私人展厅白生成一张 1280×320 贴图
  if (blueprint.key !== 'personal') {
    const titleTexture = createHallTitleTexture(device, blueprint.title, blueprint.subtitle, anisotropy);
    lib.own(titleTexture);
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
    const texture = createDoorTexture(device, pair[0], pair[1], anisotropy);
    lib.own(texture);
    const normal = new pc.Vec3(
      Math.sin((door.rotY * Math.PI) / 180),
      0,
      Math.cos((door.rotY * Math.PI) / 180),
    );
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
  let fpsCap: FpsCap = options.fpsCap ?? 0;
  const autoQuality = options.autoQuality ?? true;
  report(0.05);

  const initialProfile = HALL_QUALITY_PROFILES[quality];
  const postOff = new URLSearchParams(window.location.search).get('post') === 'off';
  // low 档或启用了 CameraFrame（postTier < 3 且未 ?post=off）时关闭主画布原生 MSAA，消除重复多重采样开销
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

  // envAtlas：low 档跳过昂贵的 256/512 采样烘焙；切到 medium/high 时再惰性生成并纳入 lib.own() 释放
  let envAtlas: pc.Texture | null = null;
  const syncEnvironment = (next: HallQuality): void => {
    if (next === 'low') {
      app.scene.envAtlas = null;
      return;
    }
    if (!envAtlas) {
      envAtlas = buildEnvironment(app, 'hall');
      lib.own(envAtlas);
    } else {
      app.scene.envAtlas = envAtlas;
    }
  };
  syncEnvironment(quality);
  report(0.28);
  await nextFrame();

  app.scene.exposure = 1.1;
  app.scene.ambientLight = scaledColor(
    blueprint.ambient,
    blueprint.ambientIntensity * initialProfile.ambientBoost,
  );
  app.scene.clusteredLightingEnabled = quality !== 'low';
  if (blueprint.fog) {
    app.scene.fog.type = pc.FOG_LINEAR;
    app.scene.fog.color = hexColor(blueprint.fog.color);
    app.scene.fog.start = blueprint.fog.start;
    app.scene.fog.end = blueprint.fog.end;
  }

  const hall = buildHall(app, lib, blueprint, physics);
  const rings = createGameRings(app, lib, blueprint);
  report(0.54);
  await nextFrame();

  addPortals(app, lib, blueprint);
  addSignage(app, lib, blueprint, { ...DOOR_DEFAULT_SIGNS, ...options.signs });

  const player = createPlayer(app, lib, blueprint, physics);
  const remotes = createRemotePlayers(app, lib);
  const uploadQueue = new PaintingUploadQueue();

  let shadowBakeScheduled = false;
  const requestShadowBake = (): void => {
    if (!hall.hasNativeDirectional) return;
    if (!HALL_QUALITY_PROFILES[quality].shadows) return;
    shadowBakeScheduled = true;
  };
  const flushShadowBake = (): void => {
    if (!shadowBakeScheduled) return;
    shadowBakeScheduled = false;
    if (hall.mainLight.castShadows) {
      hall.mainLight.shadowUpdateMode = pc.SHADOWUPDATE_THISFRAME;
    }
  };

  const placeholder = createPlaceholderTexture(device, lib.getAnisotropy());
  lib.own(placeholder);
  const paintings: PaintingRig[] = blueprint.slots.map((slot, index) =>
    createPaintingRig(app, lib, slot, index, {
      theme: blueprint.theme,
      placeholder,
      quality,
      accentLights: initialProfile.accentLights,
      uploadQueue,
      onLayoutChange: requestShadowBake,
    }),
  );
  report(0.78);
  await nextFrame();

  const handlers = new Set<(event: HallEvent) => void>();
  const emit = (event: HallEvent): void => {
    for (const handler of handlers) handler(event);
  };

  let destroyed = false;
  let forceRenderOnce = true;

  // 后期与自动降档：先声明 applyQuality 引用，再交给 createPost 回调
  let applyQualityImpl: (next: HallQuality, fromAuto: boolean) => void = () => {};

  const post = createPost(app, player.camera, 'hall', {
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
    app.scene.ambientLight = scaledColor(
      blueprint.ambient,
      blueprint.ambientIntensity * settings.ambientBoost,
    );

    for (const rig of paintings) rig.setQuality(next);

    app.root.forEach((entity) => {
      const light = (entity as pc.Entity).light;
      if (!light) return;
      const name = entity.name;
      if (
        name === 'painting-light' ||
        name === 'ring-light' ||
        name === 'door-spill'
      ) {
        light.enabled = !isLow && settings.accentLights;
        return;
      }
      if (name === 'light-omni' || name === 'light-spot') {
        light.enabled = !isLow;
        return;
      }
      if (name === 'light-directional-fallback') {
        light.enabled = isLow;
        return;
      }
      if (name === 'light-directional') {
        light.enabled = true;
        const enableShadow = !isLow && settings.shadows && hall.hasNativeDirectional;
        light.castShadows = enableShadow;
        if (enableShadow) {
          light.shadowResolution = settings.shadowResolution;
          light.shadowUpdateMode = pc.SHADOWUPDATE_THISFRAME;
        }
      }
    });

    if (post) {
      post.setTier(settings.postTier, targetRatio);
    } else {
      device.maxPixelRatio = targetRatio;
      app.resizeCanvas();
    }
    requestShadowBake();
    forceRenderOnce = true;
    if (fromAuto) {
      emit({ type: 'quality', quality: next, auto: true });
    }
  };
  applyQualityImpl = applyQuality;
  applyQuality(quality, false);

  let focus: HallFocus | null = null;
  let cooldown = 0;
  let locked = false;
  let overlayOpen = false;
  let hidden = document.hidden;
  let skipNextDt = false;
  let frameAccum = 0;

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

  const toVec = new pc.Vec3();
  const updateFocus = (): void => {
    if (!isLocked()) {
      setFocus(null);
      return;
    }
    const cameraPos = player.camera.getPosition();
    const forward = player.camera.forward;
    const scorePoint = (point: pc.Vec3): number | null => {
      toVec.sub2(point, cameraPos);
      const distance = toVec.length();
      if (distance < 0.001) return null;
      toVec.mulScalar(1 / distance);
      const dot = forward.dot(toVec);
      if (dot < 0.45) return null;
      return distance * (1.45 - dot);
    };

    const candidates: Array<{ score: number; focus: HallFocus }> = [];
    const playerPos = player.entity.getPosition();
    for (const rig of paintings) {
      const entry = rig.artwork;
      if (!entry) continue;
      if (rig.root.getPosition().distance(playerPos) > 9) continue;
      const score = scorePoint(rig.root.getPosition());
      if (score !== null) candidates.push({ score, focus: { kind: 'artwork', artwork: entry } });
    }
    for (const door of blueprint.doors) {
      scoredDoor(door, player, scorePoint, (score) => {
        candidates.push({ score, focus: { kind: 'door', door } });
      });
    }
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
    forceRenderOnce = true;
    post?.resetMetrics();
    emit({ type: 'pointerlock', locked });
  };
  document.addEventListener('pointerlockchange', onPointerLockChange);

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
    const isIdlePaused =
      (!locked || overlayOpen) && !remotes.hasActiveMotion() && uploadQueue.pending === 0;
    const targetInterval = isIdlePaused
      ? IDLE_RENDER_INTERVAL
      : fpsCap === 30
        ? 1 / 30
        : 0;

    let stepDt = dt;
    if (targetInterval > 0) {
      app.autoRender = false;
      frameAccum += dt;
      if (!forceRenderOnce && frameAccum < targetInterval - 0.002) {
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

    // 错峰上传画作纹理（每帧最多 2 幅）
    uploadQueue.flush(2);

    if (cooldown > 0) cooldown = Math.max(0, cooldown - stepDt);
    player.update(stepDt);
    if (!isIdlePaused) {
      post?.update(stepDt);
    }
    remotes.update(stepDt, player.camera);
    for (const ring of rings) ring.update(stepDt, player.camera);
    updateFocus();
    flushShadowBake();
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
  report(0.94);
  await nextFrame();
  report(1);
  emit({ type: 'ready' });

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    handlers.clear();
    uploadQueue.clear();
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', resize);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    resizeObserver.disconnect();
    app.off('update', onUpdate);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    for (const rig of paintings) rig.destroy();
    for (const ring of rings) ring.destroy();
    post?.destroy();
    remotes.destroy();
    player.destroy();
    hall.root.destroy();
    app.scene.envAtlas = null;
    lib.destroy();
    app.destroy();
    rawGl?.getExtension('WEBGL_lose_context')?.loseContext();
  };

  const scene: HallScene = {
    blueprint,
    setArtworks(artworks: HallArtwork[]): void {
      uploadQueue.clear();
      const list = artworks.map((entry) => ({ ...entry }));
      const accentLights = HALL_QUALITY_PROFILES[quality].accentLights;
      paintings.forEach((rig, index) => {
        rig.setAccentLights(accentLights);
        rig.setArtwork(list[index] ?? null);
      });
      setFocus(null);
      requestShadowBake();
      forceRenderOnce = true;
    },
    setRemotePlayers(players: RemotePlayerState[]): void {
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
    setOverlayOpen(open: boolean): void {
      overlayOpen = open;
      forceRenderOnce = true;
    },
    teleport(pos: Vec3Tuple, yaw: number): void {
      player.teleport(pos, yaw);
      cooldown = 1.4;
      setFocus(null);
      forceRenderOnce = true;
    },
    getState(): HallState {
      const p = player.entity.getPosition();
      const c = player.camera.getPosition();
      const motion = player.getMotion();
      const front = new pc.Vec3(0, 0, 1);
      player.model.getRotation().transformVector(front, front);
      return {
        position: [p.x, p.y, p.z],
        camera: [c.x, c.y, c.z],
        yaw: Math.atan2(front.x, front.z),
        speed: motion.speed,
        moving: motion.speed > 0.4,
        airborne: motion.airborne,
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
  const normal = new pc.Vec3(
    Math.sin((door.rotY * Math.PI) / 180),
    0,
    Math.cos((door.rotY * Math.PI) / 180),
  );
  const playerPos = player.entity.getPosition();
  const rel = new pc.Vec3().sub2(playerPos, new pc.Vec3(door.pos[0], playerPos.y, door.pos[2]));
  if (rel.dot(normal) < 0.3) return;
  if (rel.length() > 6.5) return;
  const point = new pc.Vec3(door.pos[0], door.height * 0.55, door.pos[2]);
  const score = scorePoint(point);
  if (score !== null) accept(score * 0.8);
}
