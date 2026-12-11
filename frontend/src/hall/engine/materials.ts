/**
 * 材质库：把 kit/materials.ts 的数据定义变成 PlayCanvas 材质，
 * 贴图由 procedural/textures.ts 现场生成。
 */
import * as pc from 'playcanvas';
import { MATERIALS, resolveMaterial } from '../kit/materials';
import { TEXTURE_RECIPES, heightToNormal, hexToRgb } from '../procedural/textures';
import type { MaterialDef, MaterialRole, ThemeKey } from '../types';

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
}

export class MaterialLibrary {
  private readonly materials = new Map<string, pc.StandardMaterial>();
  private readonly textures = new Map<string, pc.Texture>();
  private readonly owned: Array<{ destroy(): void }> = [];

  constructor(private readonly app: pc.Application) {}

  /** 程序化贴图（带缓存）。srgb=false 时返回法线贴图 */
  texture(key: string, srgb = true): pc.Texture | null {
    const id = `${key}:${srgb ? 'color' : 'normal'}`;
    const cached = this.textures.get(id);
    if (cached) return cached;

    const recipe = TEXTURE_RECIPES[key];
    if (!recipe) return null;
    const data = recipe();
    let pixels: Uint8ClampedArray = data.color;
    if (!srgb) {
      if (!data.height) return null;
      pixels = heightToNormal(data.height, data.size, 6);
    }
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
      anisotropy: 8,
      levels: [pixels],
    });
    this.textures.set(id, texture);
    this.owned.push(texture);
    return texture;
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

  /** 用现成贴图（画作、铭牌）的材质 */
  textured(texture: pc.Texture, opts: SolidOptions & { emissiveMap?: boolean } = {}): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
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
    material.update();
    this.owned.push(material);
    return material;
  }

  /** 登记外部创建的贴图，销毁时一并释放 */
  own<T extends { destroy(): void }>(resource: T): T {
    this.owned.push(resource);
    return resource;
  }

  private fromDef(def: MaterialDef): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    material.name = def.key;
    material.diffuse = hexColor(def.color);
    material.useMetalness = true;
    material.metalness = def.metalness;
    material.gloss = def.gloss;
    if (def.texture) {
      const map = this.texture(def.texture, true);
      if (map) material.diffuseMap = map;
      if (def.normalStrength) {
        const normal = this.texture(def.texture, false);
        if (normal) {
          material.normalMap = normal;
          material.bumpiness = def.normalStrength;
        }
      }
    }
    if (def.emissive) {
      material.emissive = hexColor(def.emissive);
      material.emissiveIntensity = def.emissiveIntensity ?? 1;
    }
    if (def.opacity !== undefined) {
      material.opacity = def.opacity;
      material.blendType = pc.BLEND_NORMAL;
    }
    material.update();
    this.owned.push(material);
    return material;
  }

  destroy(): void {
    for (const resource of this.owned) resource.destroy();
    this.owned.length = 0;
    this.materials.clear();
    this.textures.clear();
  }
}
