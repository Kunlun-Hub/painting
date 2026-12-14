/**
 * 画作：画框、画心、铭牌、射灯。
 *
 * 优化要点：
 * - 画心与铭牌使用 Unlit（useLighting = false + emissiveMap），0 光照开销且色彩准确；
 * - 铭牌底板边框直接绘制进铭牌纹理，砍掉 plaque-backing 几何（省 10–12 DC）；
 * - 画框共享默认材质，聚焦时切换至 1 份公用高亮材质；
 * - 严格追踪并销毁每画位的 plaqueTexture / canvasTexture 与旧 Mesh，根治翻页显存泄漏；
 * - artworkCanvasCache 改为有界 LRU（上限 24 张）且键含 updatedAt / URL 版本与画质尺寸；
 * - 宽高比未变时直接复用现有画框/画心/铭牌实体，避免重复 layout() 与网格重建；
 * - 优先使用 createImageBitmap(..., { resizeWidth, resizeHeight, resizeQuality: 'medium' })
 *   （low 档上限 512px，中/高档 1024px），并通过每帧最多 2 幅的上传队列错峰上传 GPU。
 */
import * as pc from 'playcanvas';
import { mergeMeshes, quadMesh, shapeMesh, type RawMesh } from '../kit/meshgen';
import type { ArtSlot, HallArtwork, ThemeKey } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import { createPlaqueTexture } from './labels';
import type { MaterialLibrary } from './materials';
import { HALL_QUALITY_PROFILES, type HallQuality } from './quality';

const RAIL = 0.085;
const FRAME_DEPTH = 0.09;
const MAX_TEXTURE_HIGH = 1024;
const MAX_TEXTURE_LOW = 512;
const LRU_CAPACITY = 24;

interface ArtworkCacheEntry {
  promise: Promise<HTMLCanvasElement | null>;
  canvas: HTMLCanvasElement | null;
}

/** 有界 LRU 画作 Canvas 缓存（上限 24 张，按 id + version + maxSize 区分） */
const artworkCanvasCache = new Map<string, ArtworkCacheEntry>();

function lruTouch(key: string, entry: ArtworkCacheEntry): void {
  artworkCanvasCache.delete(key);
  artworkCanvasCache.set(key, entry);
  while (artworkCanvasCache.size > LRU_CAPACITY) {
    const oldestKey = artworkCanvasCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = artworkCanvasCache.get(oldestKey);
    artworkCanvasCache.delete(oldestKey);
    if (oldest?.canvas) {
      oldest.canvas.width = 0;
      oldest.canvas.height = 0;
      oldest.canvas = null;
    }
  }
}

async function decodeAndResizeToCanvas(
  blob: Blob,
  maxTexture: number,
): Promise<HTMLCanvasElement> {
  const probe = await createImageBitmap(blob);
  const scale = Math.min(1, maxTexture / Math.max(probe.width, probe.height));
  const width = Math.max(1, Math.round(probe.width * scale));
  const height = Math.max(1, Math.round(probe.height * scale));

  let bitmap: ImageBitmap = probe;
  if (scale < 1) {
    try {
      const resized = await createImageBitmap(blob, {
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: 'medium',
      });
      probe.close();
      bitmap = resized;
    } catch {
      // 浏览器不支持 createImageBitmap resize 选项时回退到 Canvas 缩放
      bitmap = probe;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('无法创建 2D 画布');
  }
  ctx.fillStyle = '#f4efe4';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas;
}

function loadArtworkCanvas(
  artwork: HallArtwork,
  maxTexture: number,
): Promise<HTMLCanvasElement | null> {
  const url = artwork.imageUrl ?? `/api/artworks/${artwork.id}/image?thumb=1`;
  const version = artwork.updatedAt ?? url;
  const cacheKey = `${artwork.id}:${version}:${maxTexture}`;

  const cached = artworkCanvasCache.get(cacheKey);
  if (cached) {
    lruTouch(cacheKey, cached);
    return cached.promise;
  }

  const entry: ArtworkCacheEntry = {
    promise: Promise.resolve(null),
    canvas: null,
  };
  entry.promise = fetch(url, { credentials: 'include' })
    .then((response) => {
      if (!response.ok) throw new Error(`画作 ${artwork.id} 加载失败：${response.status}`);
      return response.blob();
    })
    .then((blob) => decodeAndResizeToCanvas(blob, maxTexture))
    .then((canvas) => {
      entry.canvas = canvas;
      return canvas;
    })
    .catch(() => {
      artworkCanvasCache.delete(cacheKey);
      return null;
    });

  lruTouch(cacheKey, entry);
  return entry.promise;
}

/** 错峰 GPU 上传队列：每帧最多执行 maxPerFrame 个上传任务，消除翻页掉帧尖峰 */
export class PaintingUploadQueue {
  private readonly queue: Array<() => void> = [];

  enqueue(task: () => void): void {
    this.queue.push(task);
  }

  flush(maxPerFrame = 2): void {
    let count = 0;
    while (count < maxPerFrame && this.queue.length > 0) {
      const task = this.queue.shift();
      if (task) task();
      count += 1;
    }
  }

  get pending(): number {
    return this.queue.length;
  }

  clear(): void {
    this.queue.length = 0;
  }
}

const focusFrameCache = new WeakMap<MaterialLibrary, Map<ThemeKey, pc.StandardMaterial>>();

function getFocusFrameMaterial(lib: MaterialLibrary, theme: ThemeKey): pc.StandardMaterial {
  let perTheme = focusFrameCache.get(lib);
  if (!perTheme) {
    perTheme = new Map();
    focusFrameCache.set(lib, perTheme);
  }
  const cached = perTheme.get(theme);
  if (cached) return cached;

  const mat = new pc.StandardMaterial();
  mat.copy(lib.role('trim', theme));
  mat.name = `frame-focus-${theme}`;
  mat.emissive = new pc.Color(0.32, 0.22, 0.08);
  mat.emissiveIntensity = 1.4;
  mat.update();
  lib.own(mat);
  perTheme.set(theme, mat);
  return mat;
}

function translate(raw: RawMesh, x: number, y: number, z: number): RawMesh {
  for (let i = 0; i < raw.positions.length; i += 3) {
    raw.positions[i] += x;
    raw.positions[i + 1] += y;
    raw.positions[i + 2] += z;
  }
  return raw;
}

function frameMesh(width: number, height: number): RawMesh {
  const w = width / 2 + RAIL;
  const h = height / 2 + RAIL;
  return mergeMeshes([
    translate(shapeMesh('box', [width + RAIL * 2, RAIL, FRAME_DEPTH], 1), 0, h - RAIL / 2, 0),
    translate(shapeMesh('box', [width + RAIL * 2, RAIL, FRAME_DEPTH], 1), 0, -h + RAIL / 2, 0),
    translate(shapeMesh('box', [RAIL, height, FRAME_DEPTH], 1), -w + RAIL / 2, 0, 0),
    translate(shapeMesh('box', [RAIL, height, FRAME_DEPTH], 1), w - RAIL / 2, 0, 0),
  ]);
}

/** 一块暖色占位画心，图片没回来之前不至于是一块白板 */
export function createPlaceholderTexture(device: pc.GraphicsDevice, anisotropy = 4): pc.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  const gradient = ctx.createLinearGradient(0, 0, 512, 384);
  gradient.addColorStop(0, '#3a352c');
  gradient.addColorStop(0.5, '#5a5040');
  gradient.addColorStop(1, '#2c2922');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 384);
  ctx.strokeStyle = 'rgba(196, 164, 104, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, 464, 336);
  ctx.fillStyle = 'rgba(226, 204, 158, 0.4)';
  ctx.font = '600 24px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A N D 8 8 8', 256, 192);

  const texture = new pc.Texture(device, {
    name: 'artwork-placeholder',
    width: 512,
    height: 384,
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

export interface PaintingRig {
  index: number;
  slot: ArtSlot;
  root: pc.Entity;
  artwork: HallArtwork | null;
  /** 画作实际尺寸（米） */
  size: { width: number; height: number };
  setArtwork(artwork: HallArtwork | null): void;
  setQuality(quality: HallQuality): void;
  setAccentLights(enabled: boolean): void;
  setFocused(focused: boolean): void;
  destroy(): void;
}

export interface PaintingOptions {
  theme: ThemeKey;
  placeholder: pc.Texture;
  quality?: HallQuality;
  accentLights?: boolean;
  uploadQueue?: PaintingUploadQueue;
  onLayoutChange?: () => void;
}

export function createPaintingRig(
  app: pc.Application,
  lib: MaterialLibrary,
  slot: ArtSlot,
  index: number,
  options: PaintingOptions,
): PaintingRig {
  const device = app.graphicsDevice;
  const root = new pc.Entity(`painting-${index}`);
  root.setPosition(slot.pos[0], slot.pos[1], slot.pos[2]);
  root.setEulerAngles(0, slot.rotY, 0);

  const defaultFrameMaterial = lib.role('trim', options.theme);
  const focusFrameMaterial = getFocusFrameMaterial(lib, options.theme);

  // 铭牌与画心均启用 Unlit（useLighting = false + emissiveMap）：0 光照开销且色彩准确
  const plaqueMaterial = new pc.StandardMaterial();
  plaqueMaterial.name = `plaque-mat-${index}`;
  plaqueMaterial.useLighting = false;
  plaqueMaterial.useSkybox = false;
  plaqueMaterial.diffuse = new pc.Color(0, 0, 0);
  plaqueMaterial.emissiveMap = options.placeholder;
  plaqueMaterial.emissive = new pc.Color(1, 1, 1);
  plaqueMaterial.emissiveIntensity = 0.92;
  plaqueMaterial.update();

  const canvasMaterial = new pc.StandardMaterial();
  canvasMaterial.name = `canvas-mat-${index}`;
  canvasMaterial.useLighting = false;
  canvasMaterial.useSkybox = false;
  canvasMaterial.diffuse = new pc.Color(0, 0, 0);
  canvasMaterial.emissiveMap = options.placeholder;
  canvasMaterial.emissive = new pc.Color(1, 1, 1);
  canvasMaterial.emissiveIntensity = 0.96;
  canvasMaterial.update();

  let quality: HallQuality = options.quality ?? lib.getQuality();
  let currentPlaqueTexture: pc.Texture | null = null;
  let currentCanvasTexture: pc.Texture | null = null;

  let frameMeshRef: pc.Mesh | null = null;
  let canvasMeshRef: pc.Mesh | null = null;
  let plaqueMeshRef: pc.Mesh | null = null;

  let artwork: HallArtwork | null = null;
  let size = fitSize(slot, 4 / 3);
  let builtSize: { width: number; height: number } | null = null;
  let loadToken = 0;
  let disposed = false;

  let frameEntity: pc.Entity | null = null;
  let canvasEntity: pc.Entity | null = null;
  let plaqueEntity: pc.Entity | null = null;
  let spotlight: pc.Entity | null = null;
  let accentLights = options.accentLights ?? HALL_QUALITY_PROFILES[quality].accentLights;
  let focused = false;

  const disposePlaqueTexture = (): void => {
    if (!currentPlaqueTexture) return;
    plaqueMaterial.emissiveMap = options.placeholder;
    plaqueMaterial.update();
    currentPlaqueTexture.destroy();
    currentPlaqueTexture = null;
  };

  const disposeCanvasTexture = (): void => {
    if (!currentCanvasTexture) return;
    canvasMaterial.emissiveMap = options.placeholder;
    canvasMaterial.update();
    currentCanvasTexture.destroy();
    currentCanvasTexture = null;
  };

  const destroyGeometry = (): void => {
    if (frameEntity) {
      frameEntity.destroy();
      frameEntity = null;
    }
    if (canvasEntity) {
      canvasEntity.destroy();
      canvasEntity = null;
    }
    if (plaqueEntity) {
      plaqueEntity.destroy();
      plaqueEntity = null;
    }
    if (frameMeshRef) {
      frameMeshRef.destroy();
      frameMeshRef = null;
    }
    if (canvasMeshRef) {
      canvasMeshRef.destroy();
      canvasMeshRef = null;
    }
    if (plaqueMeshRef) {
      plaqueMeshRef.destroy();
      plaqueMeshRef = null;
    }
    builtSize = null;
  };

  const layout = (width: number, height: number): boolean => {
    size = { width, height };
    if (
      builtSize &&
      Math.abs(builtSize.width - width) < 0.005 &&
      Math.abs(builtSize.height - height) < 0.005
    ) {
      return false;
    }

    destroyGeometry();

    frameMeshRef = meshFromRaw(device, frameMesh(width, height));
    frameEntity = meshEntity(
      'frame',
      frameMeshRef,
      focused ? focusFrameMaterial : defaultFrameMaterial,
      { castShadows: true, receiveShadows: true },
    );
    root.addChild(frameEntity);

    // 画心稍微突出画框，避免 z-fighting；Unlit 不接收阴影
    canvasMeshRef = meshFromRaw(device, quadMesh(width, height));
    canvasEntity = meshEntity('canvas', canvasMeshRef, canvasMaterial, {
      castShadows: false,
      receiveShadows: false,
    });
    canvasEntity.setLocalPosition(0, 0, FRAME_DEPTH / 2 + 0.004);
    root.addChild(canvasEntity);

    // 铭牌底板边框已烘焙进铭牌纹理，直接用单面片呈现，省去 plaque-backing 网格
    const plaqueW = Math.min(1.4, Math.max(0.95, width * 0.57));
    const plaqueH = plaqueW * (256 / 768);
    const plaqueY = -(height / 2 + 0.42);

    plaqueMeshRef = meshFromRaw(device, quadMesh(plaqueW, plaqueH));
    plaqueEntity = meshEntity('plaque', plaqueMeshRef, plaqueMaterial, {
      castShadows: false,
      receiveShadows: false,
    });
    plaqueEntity.setLocalPosition(0, plaqueY, 0.042);
    root.addChild(plaqueEntity);

    builtSize = { width, height };

    if (spotlight) {
      spotlight.setLocalPosition(0, height / 2 + 1.25, 1.95);
      spotlight.lookAt(root.getPosition());
    }
    return true;
  };

  const addSpotlight = (): void => {
    spotlight = new pc.Entity('painting-light');
    spotlight.addComponent('light', {
      type: 'spot',
      color: new pc.Color(1, 0.9, 0.72),
      intensity: 1.9,
      range: Math.max(7, size.height * 3.2),
      innerConeAngle: 28,
      outerConeAngle: 44,
      castShadows: false,
      enabled: accentLights,
    });
    root.addChild(spotlight);
    spotlight.setLocalPosition(0, size.height / 2 + 1.25, 1.95);
    spotlight.lookAt(root.getPosition());
  };

  const setAccentLights = (enabled: boolean): void => {
    accentLights = enabled;
    if (spotlight?.light) spotlight.light.enabled = enabled;
  };

  const setQuality = (next: HallQuality): void => {
    quality = next;
    const profile = HALL_QUALITY_PROFILES[next];
    setAccentLights(profile.accentLights);
    if (currentPlaqueTexture) currentPlaqueTexture.anisotropy = profile.anisotropy;
    if (currentCanvasTexture) currentCanvasTexture.anisotropy = profile.anisotropy;
  };

  const setPlaque = (entry: HallArtwork): void => {
    disposePlaqueTexture();
    const texture = createPlaqueTexture(
      device,
      index,
      entry.title,
      entry.author,
      entry.status,
      HALL_QUALITY_PROFILES[quality].anisotropy,
    );
    currentPlaqueTexture = texture;
    plaqueMaterial.emissiveMap = texture;
    plaqueMaterial.update();
  };

  const applyCanvas = (canvas: HTMLCanvasElement): void => {
    disposeCanvasTexture();
    const texture = new pc.Texture(device, {
      name: `artwork-${index}`,
      width: canvas.width,
      height: canvas.height,
      format: pc.PIXELFORMAT_SRGBA8,
      mipmaps: true,
      minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
      magFilter: pc.FILTER_LINEAR,
      addressU: pc.ADDRESS_CLAMP_TO_EDGE,
      addressV: pc.ADDRESS_CLAMP_TO_EDGE,
      anisotropy: HALL_QUALITY_PROFILES[quality].anisotropy,
    });
    texture.setSource(canvas);
    currentCanvasTexture = texture;
    canvasMaterial.emissiveMap = texture;
    canvasMaterial.update();
  };

  const setArtwork = (entry: HallArtwork | null): void => {
    artwork = entry;
    const token = ++loadToken;
    if (!entry) {
      root.enabled = false;
      disposeCanvasTexture();
      disposePlaqueTexture();
      return;
    }
    root.enabled = true;
    disposeCanvasTexture();
    if (!builtSize) layout(size.width, size.height);
    if (!spotlight) addSpotlight();
    setPlaque(entry);

    const maxTexture = quality === 'low' ? MAX_TEXTURE_LOW : MAX_TEXTURE_HIGH;
    void loadArtworkCanvas(entry, maxTexture).then((canvas) => {
      if (disposed || token !== loadToken || !canvas) return;
      const uploadTask = (): void => {
        if (disposed || token !== loadToken) return;
        const fitted = fitSize(slot, canvas.width / canvas.height);
        const changed = layout(fitted.width, fitted.height);
        applyCanvas(canvas);
        if (spotlight) {
          spotlight.setLocalPosition(0, fitted.height / 2 + 1.4, 2.3);
          spotlight.lookAt(root.getPosition());
        }
        if (changed) options.onLayoutChange?.();
      };
      if (options.uploadQueue) {
        options.uploadQueue.enqueue(uploadTask);
      } else {
        uploadTask();
      }
    });
  };

  const setFocused = (value: boolean): void => {
    if (focused === value) return;
    focused = value;
    const instances = frameEntity?.render?.meshInstances;
    if (instances) {
      const mat = value ? focusFrameMaterial : defaultFrameMaterial;
      for (const instance of instances) instance.material = mat;
    }
  };

  layout(size.width, size.height);
  root.enabled = false;
  app.root.addChild(root);

  return {
    index,
    slot,
    root,
    get artwork() {
      return artwork;
    },
    get size() {
      return size;
    },
    setArtwork,
    setQuality,
    setAccentLights,
    setFocused,
    destroy(): void {
      disposed = true;
      loadToken += 1;
      disposePlaqueTexture();
      disposeCanvasTexture();
      destroyGeometry();
      plaqueMaterial.destroy();
      canvasMaterial.destroy();
      root.destroy();
    },
  };
}

function fitSize(slot: ArtSlot, aspect: number): { width: number; height: number } {
  const maxW = slot.maxWidth;
  const maxH = slot.maxHeight;
  if (aspect >= maxW / maxH) {
    return { width: maxW, height: maxW / aspect };
  }
  return { width: maxH * aspect, height: maxH };
}
