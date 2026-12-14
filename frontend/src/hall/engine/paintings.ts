/**
 * 画作：画框、画心、铭牌、射灯。
 *
 * 每面墙上的画位（ArtSlot）先建一个空的画框，之后用 setArtwork 换上作品。
 * 画作图片经 /api/artworks/:id/image 拉取（带登录 cookie），缩到 ≤1024 后上传 GPU。
 */
import * as pc from 'playcanvas';
import { mergeMeshes, shapeMesh, quadMesh, type RawMesh } from '../kit/meshgen';
import type { ArtSlot, HallArtwork, ThemeKey } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import { createPlaqueTexture } from './labels';
import type { MaterialLibrary } from './materials';

const RAIL = 0.085;
const FRAME_DEPTH = 0.09;
const MAX_TEXTURE = 1024;

/** 画作图片的 canvas 缓存：翻页回来不必重新下载、缩放 */
const artworkCanvasCache = new Map<number, Promise<HTMLCanvasElement | null>>();

function toCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  const scale = Math.min(1, MAX_TEXTURE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  ctx.fillStyle = '#f4efe4';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas;
}

function loadArtworkCanvas(id: number): Promise<HTMLCanvasElement | null> {
  const cached = artworkCanvasCache.get(id);
  if (cached) return cached;
  const promise = fetch(`/api/artworks/${id}/image?thumb=1`, { credentials: 'include' })
    .then((response) => {
      if (!response.ok) throw new Error(`画作 ${id} 加载失败：${response.status}`);
      return response.blob();
    })
    .then((blob) => createImageBitmap(blob))
    .then((bitmap) => toCanvas(bitmap))
    .catch(() => {
      artworkCanvasCache.delete(id);
      return null;
    });
  artworkCanvasCache.set(id, promise);
  return promise;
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
export function createPlaceholderTexture(device: pc.GraphicsDevice): pc.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 576;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  const gradient = ctx.createLinearGradient(0, 0, 768, 576);
  gradient.addColorStop(0, '#3a352c');
  gradient.addColorStop(0.5, '#5a5040');
  gradient.addColorStop(1, '#2c2922');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 768, 576);
  ctx.strokeStyle = 'rgba(196, 164, 104, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, 696, 504);
  ctx.fillStyle = 'rgba(226, 204, 158, 0.4)';
  ctx.font = '600 34px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A N D 8 8 8', 384, 288);

  const texture = new pc.Texture(device, {
    name: 'artwork-placeholder',
    width: 768,
    height: 576,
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

export interface PaintingRig {
  index: number;
  slot: ArtSlot;
  root: pc.Entity;
  artwork: HallArtwork | null;
  /** 画作实际尺寸（米） */
  size: { width: number; height: number };
  setArtwork(artwork: HallArtwork | null): void;
  setAccentLights(enabled: boolean): void;
  setFocused(focused: boolean): void;
  destroy(): void;
}

interface PaintingOptions {
  theme: ThemeKey;
  placeholder: pc.Texture;
  accentLights?: boolean;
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

  const frameMaterial = new pc.StandardMaterial();
  frameMaterial.copy(lib.role('trim', options.theme));
  frameMaterial.update();
  const backingMaterial = lib.role('dark', options.theme);
  const plaqueMaterial = new pc.StandardMaterial();
  plaqueMaterial.diffuse = new pc.Color(1, 1, 1);
  plaqueMaterial.useMetalness = false;
  plaqueMaterial.gloss = 0.2;
  plaqueMaterial.diffuseMap = options.placeholder;
  plaqueMaterial.emissiveMap = options.placeholder;
  plaqueMaterial.emissive = new pc.Color(1, 1, 1);
  plaqueMaterial.emissiveIntensity = 0.22;
  plaqueMaterial.update();

  // 画心带一点自发光：用户作品多为暗底，展馆射灯下也要看得清笔触
  const canvasMaterial = new pc.StandardMaterial();
  canvasMaterial.diffuse = new pc.Color(1, 1, 1);
  canvasMaterial.useMetalness = false;
  canvasMaterial.gloss = 0.16;
  canvasMaterial.diffuseMap = options.placeholder;
  canvasMaterial.emissiveMap = options.placeholder;
  canvasMaterial.emissive = new pc.Color(1, 1, 1);
  canvasMaterial.emissiveIntensity = 0.18;
  canvasMaterial.update();
  const ownedTextures: pc.Texture[] = [];

  let artwork: HallArtwork | null = null;
  let size = fitSize(slot, 4 / 3);
  let loadToken = 0;
  let disposed = false;

  let frameEntity: pc.Entity | null = null;
  let canvasEntity: pc.Entity | null = null;
  let plaqueEntity: pc.Entity | null = null;
  let plaqueBacking: pc.Entity | null = null;
  let spotlight: pc.Entity | null = null;
  let accentLights = options.accentLights ?? true;
  let focused = false;

  const destroyPart = (entity: pc.Entity | null): void => {
    if (!entity) return;
    entity.destroy();
  };

  const layout = (width: number, height: number): void => {
    size = { width, height };

    destroyPart(frameEntity);
    destroyPart(canvasEntity);
    destroyPart(plaqueEntity);
    destroyPart(plaqueBacking);

    const frame = meshFromRaw(device, frameMesh(width, height));
    frameEntity = meshEntity('frame', frame, frameMaterial, { castShadows: true, receiveShadows: true });
    root.addChild(frameEntity);

    // 画心稍微突出画框，避免 z-fighting
    canvasEntity = meshEntity('canvas', meshFromRaw(device, quadMesh(width, height)), canvasMaterial, {
      castShadows: false,
      receiveShadows: true,
    });
    canvasEntity.setLocalPosition(0, 0, FRAME_DEPTH / 2 + 0.004);
    root.addChild(canvasEntity);

    const plaqueW = Math.min(1.35, Math.max(0.9, width * 0.55));
    const plaqueH = plaqueW * (256 / 768);
    const plaqueY = -(height / 2 + 0.42);

    plaqueBacking = meshEntity(
      'plaque-backing',
      meshFromRaw(device, shapeMesh('box', [plaqueW + 0.06, plaqueH + 0.06, 0.03], 1)),
      backingMaterial,
      { castShadows: false, receiveShadows: true },
    );
    plaqueBacking.setLocalPosition(0, plaqueY, 0.03);
    root.addChild(plaqueBacking);

    plaqueEntity = meshEntity('plaque', meshFromRaw(device, quadMesh(plaqueW, plaqueH)), plaqueMaterial, {
      castShadows: false,
      receiveShadows: false,
    });
    plaqueEntity.setLocalPosition(0, plaqueY, 0.047);
    root.addChild(plaqueEntity);

    if (spotlight) {
      spotlight.setLocalPosition(0, height / 2 + 1.25, 1.95);
      spotlight.lookAt(root.getPosition());
    }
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

  const setPlaque = (entry: HallArtwork): void => {
    const texture = createPlaqueTexture(device, index, entry.title, entry.author, entry.status);
    ownedTextures.push(texture);
    plaqueMaterial.diffuseMap = texture;
    plaqueMaterial.emissiveMap = texture;
    plaqueMaterial.update();
  };

  const applyCanvas = (canvas: HTMLCanvasElement): void => {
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
      anisotropy: 8,
    });
    texture.setSource(canvas);
    ownedTextures.push(texture);
    canvasMaterial.diffuseMap = texture;
    canvasMaterial.emissiveMap = texture;
    canvasMaterial.update();
  };

  const setArtwork = (entry: HallArtwork | null): void => {
    artwork = entry;
    const token = ++loadToken;
    if (!entry) {
      root.enabled = false;
      return;
    }
    root.enabled = true;
    setPlaque(entry);
    if (!spotlight) addSpotlight();
    layout(size.width, size.height);

    void loadArtworkCanvas(entry.id).then((canvas) => {
      if (disposed || token !== loadToken) return;
      if (!canvas) return;
      const fitted = fitSize(slot, canvas.width / canvas.height);
      layout(fitted.width, fitted.height);
      applyCanvas(canvas);
      if (spotlight) {
        spotlight.setLocalPosition(0, fitted.height / 2 + 1.4, 2.3);
        spotlight.lookAt(root.getPosition());
      }
    });
  };

  const setFocused = (value: boolean): void => {
    if (focused === value) return;
    focused = value;
    frameMaterial.emissive = value ? new pc.Color(0.32, 0.22, 0.08) : pc.Color.BLACK;
    frameMaterial.emissiveIntensity = value ? 1.4 : 0;
    frameMaterial.update();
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
    setAccentLights,
    setFocused,
    destroy(): void {
      disposed = true;
      for (const texture of ownedTextures) texture.destroy();
      ownedTextures.length = 0;
      frameMaterial.destroy();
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
