/**
 * 程序化贴图：全部用噪声算出来，不依赖任何外部图片。
 *
 * 每个生成器返回 RGBA 像素（sRGB）和可选的高度场；
 * 高度场用来生成法线贴图，让砖缝、木纹在射灯下有起伏。
 * 所有贴图在两个方向上都可无缝平铺。
 *
 * 噪声的最高频晶格保持在 4 像素以上，避免出现逐像素的「电视雪花」，
 * 尤其是在开了法线贴图之后会被射灯放大成闪烁的噪点。
 */
import { clamp01, hash2, makeFbm, smoothstep } from './noise';

export interface TextureData {
  size: number;
  /** RGBA，sRGB 编码 */
  color: Uint8ClampedArray;
  /** 高度场 0–1，用于生成法线贴图 */
  height?: Float32Array;
}

export interface CachedTexturePixels {
  size: number;
  /** RGBA，sRGB 编码 */
  color: Uint8ClampedArray;
  /** RGBA 法线贴图（无高度场时为 null） */
  normal: Uint8ClampedArray | null;
}

type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 逐像素回调：把颜色写进 out（0–255），返回高度 0–1 */
type PixelFn = (u: number, v: number, out: Rgb) => number;

function paint(size: number, fn: PixelFn): TextureData {
  const color = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  const out: Rgb = [0, 0, 0];
  let p = 0;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      height[y * size + x] = clamp01(fn(u, v, out));
      color[p++] = out[0];
      color[p++] = out[1];
      color[p++] = out[2];
      color[p++] = 255;
    }
  }
  return { size, color, height };
}

const TAU = Math.PI * 2;

interface MarbleSample {
  /** 云雾明暗 0–1 */
  t: number;
  /** 脉纹浓度 0–1 */
  k: number;
  /** 细颗粒 0–1 */
  f: number;
}

type MarbleSampler = (u: number, v: number) => MarbleSample;

/**
 * 大理石纹理采样器。
 *
 * 脉纹用「正弦相位 + 湍流扭曲」生成：相位里带一个线性项，方向取整数向量，
 * 这样等相位线大体沿一个方向延伸、被湍流推得蜿蜒扭曲，而不是噪声等值线那种
 * 一团一团的闭合斑块。三族脉纹以不同方向、粗细叠加，交汇处看起来像分叉。
 */
function makeMarbleSampler(opts: { seed: number; scale: number; width: number }): MarbleSampler {
  const { seed } = opts;
  const bands = Math.max(1, Math.round(opts.scale));
  const halfWidth = Math.max(0.002, opts.width * 0.14);
  const cloud = makeFbm(seed + 37, 2, 2, 5, 0.55);
  const fine = makeFbm(seed + 53, 20, 20, 3);
  const maskA = makeFbm(seed + 71, 2, 2, 3);
  const maskB = makeFbm(seed + 83, 3, 3, 3);
  const families = [
    { dirU: 1, dirV: 2, bands, warp: 2.2, k: 1, turb: makeFbm(seed + 11, 3, 3, 4, 0.55) },
    { dirU: -2, dirV: 1, bands: bands + 1, warp: 3, k: 0.5, turb: makeFbm(seed + 23, 4, 4, 4, 0.55) },
    { dirU: 3, dirV: 1, bands: bands + 2, warp: 1.6, k: 0.28, turb: makeFbm(seed + 29, 5, 5, 3, 0.55) },
  ];
  // cos 尖峰的半高宽（弧度）≈ 1.665 / √sharpness，反推出每族脉纹的锐度
  const sharpness = families.map((family, index) => {
    const gradient = TAU * family.bands * Math.hypot(family.dirU, family.dirV);
    const halfPhase = halfWidth * (index === 0 ? 1 : 0.7) * gradient;
    return (1.665 / halfPhase) ** 2;
  });

  return (u, v) => {
    const c = cloud(u, v);
    const f = fine(u, v);
    const t = clamp01(0.5 + (c - 0.5) * 1.5 + (f - 0.5) * 0.22);
    const maskPrimary = smoothstep(0.4, 0.6, maskA(u, v));
    const maskSecondary = smoothstep(0.45, 0.62, maskB(u, v));
    let k = 0;
    for (let i = 0; i < families.length; i++) {
      const family = families[i];
      const phase =
        TAU * family.bands * (family.dirU * u + family.dirV * v) +
        (family.turb(u, v) - 0.5) * TAU * family.warp;
      const peak = 0.5 + 0.5 * Math.cos(phase);
      const mask = i === 0 ? maskPrimary : maskSecondary;
      k += Math.pow(peak, sharpness[i]) * mask * family.k;
      // 主脉两侧一圈淡淡的晕，让脉纹像是嵌在石头里
      if (i === 0) k += Math.pow(peak, 10) * mask * 0.16;
    }
    return { t, k: clamp01(k), f };
  };
}

/** 大理石：云雾底色 + 蜿蜒的细脉 */
export function marble(opts: {
  size?: number;
  seed: number;
  base: string;
  shade: string;
  vein: string;
  veinStrength?: number;
  veinWidth?: number;
  veinScale?: number;
}): TextureData {
  const size = opts.size ?? 512;
  const base = hexToRgb(opts.base);
  const shade = hexToRgb(opts.shade);
  const vein = hexToRgb(opts.vein);
  const strength = opts.veinStrength ?? 0.6;
  const sample = makeMarbleSampler({
    seed: opts.seed,
    scale: opts.veinScale ?? 3,
    width: opts.veinWidth ?? 0.035,
  });

  return paint(size, (u, v, out) => {
    const { t, k, f } = sample(u, v);
    const amount = k * strength;
    for (let i = 0; i < 3; i++) {
      const c = lerp(base[i], shade[i], t);
      out[i] = lerp(c, vein[i], amount);
    }
    return 1 - amount * 0.2 + (f - 0.5) * 0.03;
  });
}

/** 双色棋盘地砖：每块砖取不同的大理石纹理，带倒角与砖缝 */
export function checkerTiles(opts: {
  size?: number;
  seed: number;
  tiles?: number;
  light: { base: string; shade: string; vein: string };
  dark: { base: string; shade: string; vein: string };
  grout: string;
  groutWidth?: number;
}): TextureData {
  const size = opts.size ?? 512;
  const n = opts.tiles ?? 2;
  const grout = hexToRgb(opts.grout);
  const gw = opts.groutWidth ?? 0.014;
  const palettes = [opts.light, opts.dark].map((p) => ({
    base: hexToRgb(p.base),
    shade: hexToRgb(p.shade),
    vein: hexToRgb(p.vein),
  }));
  const samplers = [
    makeMarbleSampler({ seed: opts.seed, scale: 3, width: 0.03 }),
    makeMarbleSampler({ seed: opts.seed + 97, scale: 3, width: 0.03 }),
  ];

  return paint(size, (u, v, out) => {
    const cu = u * n;
    const cv = v * n;
    const tx = Math.floor(cu);
    const ty = Math.floor(cv);
    const fu = cu - tx;
    const fv = cv - ty;
    const edge = Math.min(fu, 1 - fu, fv, 1 - fv);
    const joint = 1 - smoothstep(gw, gw * 2.2, edge);
    const bevel = smoothstep(gw, gw * 3.5, edge);
    // 每块砖从大理石上取不同位置；砖缝正好盖住接缝
    const isDark = (tx + ty) % 2 === 1;
    const pal = isDark ? palettes[1] : palettes[0];
    const ox = hash2(tx, ty, opts.seed);
    const oy = hash2(tx, ty, opts.seed + 1);
    const s = (isDark ? samplers[1] : samplers[0])(u + ox, v + oy);
    for (let i = 0; i < 3; i++) {
      const c = lerp(pal.base[i], pal.shade[i], s.t);
      const withVein = lerp(c, pal.vein[i], s.k * 0.5);
      // 砖面比砖缝边缘略亮，像是磨过的石面
      out[i] = lerp(withVein * (0.9 + 0.1 * bevel), grout[i], joint);
    }
    return bevel * (1 - s.k * 0.12);
  });
}

/** 方石砌体：错缝砌筑的大块石材，每块有轻微色差，砖缝带倒角与压暗 */
export function stoneBlocks(opts: {
  size?: number;
  seed: number;
  rows?: number;
  cols?: number;
  base: string;
  shade: string;
  joint: string;
}): TextureData {
  const size = opts.size ?? 512;
  const rows = opts.rows ?? 4;
  const cols = opts.cols ?? 2;
  const base = hexToRgb(opts.base);
  const shade = hexToRgb(opts.shade);
  const joint = hexToRgb(opts.joint);
  const large = makeFbm(opts.seed + 3, 4, 4, 5, 0.55);
  const fine = makeFbm(opts.seed + 13, 36, 36, 3);
  const jw = 0.0045;

  return paint(size, (u, v, out) => {
    const rv = v * rows;
    const row = Math.floor(rv);
    const fv = rv - row;
    const cu = u * cols + (row % 2 ? 0.5 : 0);
    const col = ((Math.floor(cu) % cols) + cols) % cols;
    const fu = cu - Math.floor(cu);
    const eu = Math.min(fu, 1 - fu) / cols;
    const ev = Math.min(fv, 1 - fv) / rows;
    const edge = Math.min(eu, ev);
    const line = 1 - smoothstep(jw, jw * 2.6, edge);
    const bevel = smoothstep(jw, jw * 5, edge);
    const occlusion = 0.74 + 0.26 * smoothstep(0, jw * 12, edge);
    const tint = hash2(col, row, opts.seed);
    const warmth = hash2(col, row, opts.seed + 7) - 0.5;
    const l = large(u + tint * 0.31, v + tint * 0.17);
    const f = fine(u + tint * 0.5, v + warmth * 0.5);
    const t = clamp01(l * 0.72 + f * 0.28);
    const gain = (0.86 + tint * 0.24) * occlusion;
    // 贴图 v 向上：每块石头的上沿受光、下沿背光
    const lit = 1 + (fv - 0.5) * 0.1;
    const warm = [1 + warmth * 0.09, 1, 1 - warmth * 0.09];
    for (let i = 0; i < 3; i++) {
      const c = lerp(base[i], shade[i], t) * gain * lit * warm[i];
      out[i] = lerp(c, joint[i], line * 0.85);
    }
    return bevel * (0.84 + f * 0.16);
  });
}

/** 灰泥 / 涂料墙面：云状色差 + 抹刀留下的横向细纹 */
export function plaster(opts: { size?: number; seed: number; base: string; shade: string }): TextureData {
  const size = opts.size ?? 512;
  const base = hexToRgb(opts.base);
  const shade = hexToRgb(opts.shade);
  const large = makeFbm(opts.seed + 7, 3, 3, 5, 0.55);
  const trowel = makeFbm(opts.seed + 19, 6, 26, 3, 0.5);
  const fine = makeFbm(opts.seed + 31, 40, 40, 2);

  return paint(size, (u, v, out) => {
    const l = large(u, v);
    const r = trowel(u, v);
    const f = fine(u, v);
    const t = clamp01(l * 0.6 + r * 0.3 + f * 0.1);
    for (let i = 0; i < 3; i++) out[i] = lerp(base[i], shade[i], t);
    return r * 0.55 + l * 0.33 + f * 0.12;
  });
}

/** 木板：每块板有独立色差、端头接缝和纵向木纹 */
export function planks(opts: {
  size?: number;
  seed: number;
  count?: number;
  base: string;
  shade: string;
  seam: string;
}): TextureData {
  const size = opts.size ?? 512;
  const count = opts.count ?? 4;
  const base = hexToRgb(opts.base);
  const shade = hexToRgb(opts.shade);
  const seam = hexToRgb(opts.seam);
  // 木纹沿 v 方向延伸：u 方向频率高，v 方向频率低
  const grain = makeFbm(opts.seed + 41, 36, 2, 3, 0.6);
  const fine = makeFbm(opts.seed + 59, 72, 4, 2);
  const tone = makeFbm(opts.seed + 67, 3, 3, 3);

  return paint(size, (u, v, out) => {
    const cu = u * count;
    const idx = Math.floor(cu);
    const fu = cu - idx;
    const board = hash2(idx, 0, opts.seed);
    const endAt = hash2(idx, 1, opts.seed);
    const fv = (v + endAt) % 1;
    const side = Math.min(fu, 1 - fu);
    const seamU = 1 - smoothstep(0, 0.03, side);
    const seamV = 1 - smoothstep(0, 0.004, Math.min(fv, 1 - fv));
    const line = Math.max(seamU, seamV);
    const g = grain(u + board * 0.37, v + endAt * 0.53);
    const f = fine(u + board * 0.11, v);
    const t = clamp01(g * 0.72 + f * 0.2 + tone(u, v) * 0.08);
    const gain = 0.84 + board * 0.3;
    for (let i = 0; i < 3; i++) {
      const c = lerp(base[i], shade[i], t) * gain;
      out[i] = lerp(c, seam[i], line * 0.9);
    }
    return (1 - line * 0.6) * (0.85 + t * 0.15);
  });
}

/** 拉丝金属 */
export function brushed(opts: { size?: number; seed: number; base: string; shade: string }): TextureData {
  const size = opts.size ?? 256;
  const base = hexToRgb(opts.base);
  const shade = hexToRgb(opts.shade);
  const streak = makeFbm(opts.seed + 3, 2, 40, 2);
  const fine = makeFbm(opts.seed + 9, 24, 24, 2);

  return paint(size, (u, v, out) => {
    const t = clamp01(streak(u, v) * 0.8 + fine(u, v) * 0.2);
    for (let i = 0; i < 3; i++) out[i] = lerp(base[i], shade[i], t);
    return t;
  });
}

/** 织物 / 地毯：细密绒面 + 菱格暗纹 */
export function fabric(opts: {
  size?: number;
  seed: number;
  base: string;
  shade: string;
  pattern?: string;
  patternStrength?: number;
  patternCount?: number;
}): TextureData {
  const size = opts.size ?? 256;
  const base = hexToRgb(opts.base);
  const shade = hexToRgb(opts.shade);
  const pattern = hexToRgb(opts.pattern ?? opts.shade);
  const strength = opts.patternStrength ?? 0.35;
  const count = opts.patternCount ?? 4;
  const mid = makeFbm(opts.seed + 2, 6, 6, 3);
  const fine = makeFbm(opts.seed + 4, 40, 40, 2);

  return paint(size, (u, v, out) => {
    const a = Math.abs(((u + v) * count) % 1) - 0.5;
    const b = Math.abs(((u - v + 1) * count) % 1) - 0.5;
    const line = 1 - smoothstep(0.02, 0.06, Math.min(Math.abs(a), Math.abs(b)));
    const m = mid(u, v);
    const f = fine(u, v);
    const t = clamp01(m * 0.72 + f * 0.28);
    for (let i = 0; i < 3; i++) {
      const c = lerp(base[i], shade[i], t);
      out[i] = lerp(c, pattern[i], line * strength);
    }
    return f * 0.55 + m * 0.45;
  });
}

/** 高度场 → 法线贴图（可平铺） */
export function heightToNormal(height: Float32Array, size: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  let p = 0;
  for (let y = 0; y < size; y++) {
    const y0 = (y - 1 + size) % size;
    const y1 = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const x0 = (x - 1 + size) % size;
      const x1 = (x + 1) % size;
      const dx = (height[y * size + x1] - height[y * size + x0]) * strength;
      const dy = (height[y1 * size + x] - height[y0 * size + x]) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      out[p++] = (-dx * inv * 0.5 + 0.5) * 255;
      out[p++] = (-dy * inv * 0.5 + 0.5) * 255;
      out[p++] = (inv * 0.5 + 0.5) * 255;
      out[p++] = 255;
    }
  }
  return out;
}

/** 贴图配方表：key → 生成函数 */
export const TEXTURE_RECIPES: Record<string, () => TextureData> = {
  'marble-cream': () =>
    marble({ seed: 101, base: '#ece4d2', shade: '#d9cdb5', vein: '#a08f76', veinStrength: 0.6 }),
  'marble-dark': () =>
    marble({ seed: 202, base: '#2f3a36', shade: '#1d2523', vein: '#b9b39a', veinStrength: 0.55, veinScale: 4 }),
  'marble-checker': () =>
    checkerTiles({
      seed: 303,
      tiles: 2,
      light: { base: '#e9e0cc', shade: '#d2c5a9', vein: '#9a8a70' },
      dark: { base: '#33403b', shade: '#1f2926', vein: '#a7a48f' },
      grout: '#3a342c',
    }),
  'stone-warm': () =>
    stoneBlocks({ seed: 404, base: '#b8a88c', shade: '#8f7f66', joint: '#4d4235' }),
  'stone-gray': () =>
    stoneBlocks({ seed: 505, base: '#9a9a98', shade: '#75756f', joint: '#3d3d3a', rows: 4, cols: 2 }),
  'plaster-white': () => plaster({ seed: 606, base: '#e6e0d4', shade: '#cfc8b8' }),
  'plaster-teal': () => plaster({ seed: 707, base: '#2c4a47', shade: '#1f3836' }),
  'plaster-wine': () => plaster({ seed: 808, base: '#5a2630', shade: '#3f1a22' }),
  'wood-dark': () =>
    planks({ seed: 909, count: 4, base: '#5a3a26', shade: '#3a2416', seam: '#1c110a' }),
  'wood-oak': () =>
    planks({ seed: 1010, count: 5, base: '#b08552', shade: '#8a6238', seam: '#4a3219' }),
  'gold-brushed': () => brushed({ seed: 1111, base: '#d9ae5c', shade: '#b98a3a' }),
  bronze: () => brushed({ seed: 1212, base: '#8a5a36', shade: '#5e3a22' }),
  'metal-dark': () => brushed({ seed: 1313, base: '#3a3a40', shade: '#232327' }),
  'carpet-red': () =>
    fabric({ seed: 1414, base: '#7a1f26', shade: '#55131a', pattern: '#c9a45c', patternStrength: 0.3 }),
  'carpet-teal': () =>
    fabric({ seed: 1515, base: '#24473f', shade: '#17302a', pattern: '#c9a45c', patternStrength: 0.28 }),
};

export type TextureKey = keyof typeof TEXTURE_RECIPES;

const NORMAL_STRENGTH = 6;
/** 模块级原始像素缓存：同一配方只算一次颜色与法线，各 WebGL 上下文分别上传为独立 GPU 贴图 */
const texturePixelCache = new Map<string, CachedTexturePixels>();

export function getProceduralTexturePixels(key: string): CachedTexturePixels | null {
  const cached = texturePixelCache.get(key);
  if (cached) return cached;
  const recipe = TEXTURE_RECIPES[key];
  if (!recipe) return null;
  const data = recipe();
  const entry: CachedTexturePixels = {
    size: data.size,
    color: data.color,
    normal: data.height ? heightToNormal(data.height, data.size, NORMAL_STRENGTH) : null,
  };
  texturePixelCache.set(key, entry);
  return entry;
}
