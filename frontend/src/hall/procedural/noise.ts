/**
 * 可平铺的程序化噪声。
 *
 * 所有贴图都要无缝平铺，所以噪声必须在整数周期上回绕。
 * 这些函数是纯计算，浏览器运行时和 Node 导出脚本共用。
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** 整数哈希 → [0,1) */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 周期为 (px, py) 的值噪声，坐标以晶格为单位 */
export class TileNoise {
  private readonly grid: Float32Array;

  constructor(
    readonly px: number,
    readonly py: number,
    seed: number,
  ) {
    const rnd = mulberry32(seed);
    this.grid = new Float32Array(px * py);
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = rnd();
  }

  sample(x: number, y: number): number {
    const px = this.px;
    const py = this.py;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % px) + px) % px;
    const y0 = ((yi % py) + py) % py;
    const x1 = (x0 + 1) % px;
    const y1 = (y0 + 1) % py;
    const g = this.grid;
    const a = g[y0 * px + x0];
    const b = g[y0 * px + x1];
    const c = g[y1 * px + x0];
    const d = g[y1 * px + x1];
    const top = a + (b - a) * u;
    const bottom = c + (d - c) * u;
    return top + (bottom - top) * v;
  }
}

export type NoiseFn = (u: number, v: number) => number;

/**
 * 分形噪声。u、v ∈ [0,1) 为贴图坐标，函数在两个方向上都以 1 为周期。
 * periodX / periodY 是最低频的晶格数（可以各向异性，用来做木纹、拉丝）。
 */
export function makeFbm(
  seed: number,
  periodX: number,
  periodY: number,
  octaves: number,
  gain = 0.5,
): NoiseFn {
  const layers: TileNoise[] = [];
  let norm = 0;
  let amp = 1;
  for (let o = 0; o < octaves; o++) {
    const scale = 2 ** o;
    layers.push(new TileNoise(Math.max(1, Math.round(periodX * scale)), Math.max(1, Math.round(periodY * scale)), seed + o * 7919));
    norm += amp;
    amp *= gain;
  }
  return (u, v) => {
    let sum = 0;
    let a = 1;
    for (let o = 0; o < layers.length; o++) {
      const layer = layers[o];
      sum += a * layer.sample(u * layer.px, v * layer.py);
      a *= gain;
    }
    return sum / norm;
  };
}
