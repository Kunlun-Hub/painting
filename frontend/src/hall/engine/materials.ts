/**
 * 材质库：把 kit/materials.ts 的数据定义变成 PlayCanvas 材质，
 * 贴图由 procedural/textures.ts 经 Web Worker 异步生成并热绑定。
 */
import * as pc from 'playcanvas';
import { MATERIALS, resolveMaterial } from '../kit/materials';
import {
  getCachedProceduralTexturePixels,
  hexToRgb,
  requestProceduralTexturePixels,
  TEXTURE_PLACEHOLDER_COLORS,
  type CachedTexturePixels,
} from '../procedural/textures';
import type { MaterialDef, MaterialRole, ThemeKey } from '../types';
import { HALL_QUALITY_PROFILES, type HallQuality } from './quality';

export function hexColor(hex: string): pc.Color {
  const [r, g, b] = hexToRgb(hex);
  return new pc.Color(r / 255, g / 255, b / 255);
}

export interface SolidOptions {
  gloss?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  unlit?: boolean;
}

export interface TexturedOptions extends SolidOptions {
  emissiveMap?: boolean;
  opacityMap?: boolean;
  doubleSided?: boolean;
  depthWrite?: boolean;
}

export class MaterialLibrary {
  private readonly materials = new Map<string, pc.StandardMaterial>();
  private readonly textures = new Map<string, pc.Texture>();
  private readonly owned: Array<{ destroy(): void }> = [];
  private readonly managedTextures = new Set<pc.Texture>();
  private readonly defEntries: Array<{ def: MaterialDef; material: pc.StandardMaterial }> = [];
  private readonly pendingTextureBinds = new Map<
    string,
    Array<{ def: MaterialDef; material: pc.StandardMaterial }>
  >();
  private quality: HallQuality;
  private destroyed = false;

  constructor(
    private readonly app: pc.Application,
    quality: HallQuality = 'high',
  ) {
    this.quality = quality;
  }

  getQuality(): HallQuality {
    return this.quality;
  }

  getAnisotropy(): number {
    return HALL_QUALITY_PROFILES[this.quality].anisotropy;
  }

  /** 按像素数据创建或复用 GPU 贴图 */
  private uploadProcedural(
    key: string,
    data: CachedTexturePixels,
    srgb: boolean,
  ): pc.Texture | null {
    const id = `${key}:${data.size}:${srgb ? 'color' : 'normal'}`;
    const cached = this.textures.get(id);
    if (cached) return cached;
    const pixels = srgb ? data.color : data.normal;
    if (!pixels) return null;
    const texture = new pc.Texture(this.app.graphicsDevice, {
      name: id,
      width: data.size,
      height: data.size,
      format: srgb ? pc.PIXELFORMAT_SRGBA8 : pc.PIXELFORMAT_RGBA8,
      mipmaps: true,
      minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
      magFilter: pc.FILTER_LINEAR,
      addressU: pc.ADDRESS_REPEAT,
      addressV: pc.ADDRESS_REPEAT,
      anisotropy: this.getAnisotropy(),
      levels: [pixels],
    });
    this.textures.set(id, texture);
    this.managedTextures.add(texture);
    this.owned.push(texture);
    return texture;
  }

  /** 将已就绪的程序化像素热绑定到单个材质 */
  private applyProceduralToMaterial(
    def: MaterialDef,
    material: pc.StandardMaterial,
    data: CachedTexturePixels,
  ): void {
    if (!def.texture) return;
    const profile = HALL_QUALITY_PROFILES[this.quality];
    const colorMap = this.uploadProcedural(def.texture, data, true);
    if (colorMap) {
      material.diffuse = hexColor(def.color);
      material.diffuseMap = colorMap;
    }
    if (profile.normalMaps && def.normalStrength && data.normal) {
      const normalMap = this.uploadProcedural(def.texture, data, false);
      if (normalMap) {
        material.normalMap = normalMap;
        material.bumpiness = def.normalStrength;
      }
    } else {
      material.normalMap = null;
    }
    material.update();
  }

  /** 请求在 Worker 中生成程序化贴图，完成后热绑定所有等待该贴图的材质 */
  private requestTextureForMaterial(
    def: MaterialDef,
    material: pc.StandardMaterial,
    needNormal: boolean,
  ): void {
    const key = def.texture;
    if (!key) return;
    const maxSize = HALL_QUALITY_PROFILES[this.quality].textureSize;
    const cached = getCachedProceduralTexturePixels(key, maxSize, needNormal);
    if (cached) {
      this.applyProceduralToMaterial(def, material, cached);
      return;
    }

    const reqKey = `${key}:${maxSize}:${needNormal ? 'n' : 'c'}`;
    let waiters = this.pendingTextureBinds.get(reqKey);
    if (waiters) {
      waiters.push({ def, material });
      return;
    }
    waiters = [{ def, material }];
    this.pendingTextureBinds.set(reqKey, waiters);

    void requestProceduralTexturePixels(key, maxSize, needNormal).then((data) => {
      const list = this.pendingTextureBinds.get(reqKey);
      this.pendingTextureBinds.delete(reqKey);
      if (this.destroyed || !data || !list) return;
      for (const item of list) {
        this.applyProceduralToMaterial(item.def, item.material, data);
      }
    });
  }

  /** 切换画质：更新贴图各向异性过滤，低档解绑法线贴图，中/高档按需绑定法线贴图 */
  setQuality(next: HallQuality): void {
    this.quality = next;
    if (this.destroyed) return;
    const profile = HALL_QUALITY_PROFILES[next];
    for (const tex of this.managedTextures) {
      tex.anisotropy = profile.anisotropy;
    }
    for (const { def, material } of this.defEntries) {
      if (!def.texture) continue;
      if (!profile.normalMaps || !def.normalStrength) {
        if (material.normalMap) {
          material.normalMap = null;
          material.update();
        }
      } else if (!material.normalMap) {
        this.requestTextureForMaterial(def, material, true);
      }
    }
  }

  /** 按 key 取材质（带缓存） */
  material(key: string): pc.StandardMaterial {
    const cached = this.materials.get(key);
    if (cached) return cached;
    const def = MATERIALS[key];
    if (!def) throw new Error(`未定义的材质: ${key}`);
    const material = this.fromDef(def);
    this.materials.set(key, material);
    return material;
  }

  /** 某个角色在某个主题下的材质 */
  role(role: MaterialRole, theme: ThemeKey): pc.StandardMaterial {
    return this.material(resolveMaterial(role, theme).key);
  }

  /** 角色的贴图平铺尺寸（米） */
  tileOf(role: MaterialRole, theme: ThemeKey): number {
    return resolveMaterial(role, theme).tile ?? 2;
  }

  /** 纯色材质 */
  solid(hex: string, opts: SolidOptions = {}): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    material.diffuse = hexColor(hex);
    material.useMetalness = true;
    material.metalness = opts.metalness ?? 0;
    material.gloss = opts.gloss ?? 0.35;
    if (opts.unlit) {
      material.useLighting = false;
      material.useSkybox = false;
    }
    if (opts.emissive) {
      material.emissive = hexColor(opts.emissive);
      material.emissiveIntensity = opts.emissiveIntensity ?? 1;
    }
    if (opts.opacity !== undefined) {
      material.opacity = opts.opacity;
      material.blendType = pc.BLEND_NORMAL;
    }
    material.update();
    this.owned.push(material);
    return material;
  }

  /** 顶点色材质（供合批后的小人静态部件复用，多颜色只需 1 次 Draw Call） */
  vertexColored(opts: SolidOptions = {}): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    material.name = 'vertex-colored';
    material.diffuse = new pc.Color(1, 1, 1);
    material.diffuseVertexColor = true;
    (material as pc.StandardMaterial & { vertexColorGamma: boolean }).vertexColorGamma = true;
    material.useMetalness = true;
    material.metalness = opts.metalness ?? 0;
    material.gloss = opts.gloss ?? 0.34;
    if (opts.unlit) {
      material.useLighting = false;
      material.useSkybox = false;
    }
    material.update();
    this.owned.push(material);
    return material;
  }

  /** 用现成贴图（画作、铭牌、光廊、蜂窝块）的材质 */
  textured(texture: pc.Texture, opts: TexturedOptions = {}): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    if (opts.unlit) {
      material.useLighting = false;
      material.useSkybox = false;
      material.diffuse = new pc.Color(0, 0, 0);
      material.emissiveMap = texture;
      material.emissive = new pc.Color(1, 1, 1);
      material.emissiveIntensity = opts.emissiveIntensity ?? 1;
    } else {
      material.diffuse = new pc.Color(1, 1, 1);
      material.useMetalness = true;
      material.metalness = opts.metalness ?? 0;
      material.gloss = opts.gloss ?? 0.25;
      material.diffuseMap = texture;
      if (opts.emissiveMap) {
        material.emissiveMap = texture;
        material.emissive = new pc.Color(1, 1, 1);
        material.emissiveIntensity = opts.emissiveIntensity ?? 1;
      }
    }
    if (opts.opacityMap) {
      material.opacityMap = texture;
      material.opacityMapChannel = 'a';
      material.blendType = pc.BLEND_NORMAL;
    }
    if (opts.opacity !== undefined) {
      material.opacity = opts.opacity;
      material.blendType = pc.BLEND_NORMAL;
    }
    if (opts.doubleSided) {
      material.cull = pc.CULLFACE_NONE;
    }
    if (opts.depthWrite !== undefined) {
      material.depthWrite = opts.depthWrite;
    }
    material.update();
    this.owned.push(material);
    return material;
  }

  /** 登记外部创建的贴图或材质，销毁时一并释放；如果是贴图也会同步各向异性等级 */
  own<T extends { destroy(): void }>(resource: T): T {
    this.owned.push(resource);
    if (resource instanceof pc.Texture && resource.mipmaps) {
      this.managedTextures.add(resource);
      resource.anisotropy = this.getAnisotropy();
    }
    return resource;
  }

  private fromDef(def: MaterialDef): pc.StandardMaterial {
    const profile = HALL_QUALITY_PROFILES[this.quality];
    const material = new pc.StandardMaterial();
    material.name = def.key;
    material.diffuse = hexColor(def.color);
    material.useMetalness = true;
    material.metalness = def.metalness;
    material.gloss = def.gloss;
    if (def.unlit) {
      material.useLighting = false;
      material.useSkybox = false;
    }
    if (def.emissive) {
      material.emissive = hexColor(def.emissive);
      material.emissiveIntensity = def.emissiveIntensity ?? 1;
    }
    if (def.opacity !== undefined) {
      material.opacity = def.opacity;
      material.blendType = pc.BLEND_NORMAL;
    }

    if (def.texture) {
      const needNormal = profile.normalMaps && Boolean(def.normalStrength);
      const cached = getCachedProceduralTexturePixels(def.texture, profile.textureSize, needNormal);
      if (cached) {
        const map = this.uploadProcedural(def.texture, cached, true);
        if (map) material.diffuseMap = map;
        if (needNormal && cached.normal) {
          const normal = this.uploadProcedural(def.texture, cached, false);
          if (normal) {
            material.normalMap = normal;
            material.bumpiness = def.normalStrength!;
          }
        }
      } else {
        // 首帧先用轻量纯色占位，Worker 完成后热绑定程序化贴图
        const fallbackHex = TEXTURE_PLACEHOLDER_COLORS[def.texture] ?? def.color;
        material.diffuse = hexColor(fallbackHex);
        this.requestTextureForMaterial(def, material, needNormal);
      }
    }

    material.update();
    this.owned.push(material);
    this.defEntries.push({ def, material });
    return material;
  }

  destroy(): void {
    this.destroyed = true;
    this.pendingTextureBinds.clear();
    for (const resource of this.owned) resource.destroy();
    this.owned.length = 0;
    this.managedTextures.clear();
    this.defEntries.length = 0;
    this.materials.clear();
    this.textures.clear();
  }
}
