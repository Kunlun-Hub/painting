/**
 * 展厅与小游戏画质档位：进入时按显卡与硬件信息自动匹配，用户手动切换后记住选择。
 *
 * 档位影响渲染像素比、后期管线、阴影分辨率、装饰补光、法线贴图、贴图分辨率与各向异性过滤，
 * 低档牺牲一部分观感，换来核显/轻薄本上也能流畅走动。
 */
export type HallQuality = 'high' | 'medium' | 'low';
export type FpsCap = 0 | 30;
export type MeshDetail = 'high' | 'medium' | 'low';

export const HALL_QUALITY_KEY = 'and888-hall-quality';
export const HALL_FPS_CAP_KEY = 'and888-hall-fps-cap';

export const HALL_QUALITY_LABELS: Record<HallQuality, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

export interface HallQualityProfile {
  /** 渲染像素比上限 */
  pixelRatio: number;
  /** 后期档位：0 全效果，1 关环境光遮蔽，3 关闭后期 */
  postTier: 0 | 1 | 3;
  /** 是否绘制展厅阴影（单帧烘焙） */
  shadows: boolean;
  /** 平行光阴影分辨率 */
  shadowResolution: number;
  /** 是否保留画作射灯与光圈补光 */
  accentLights: boolean;
  /** 程序化贴图尺寸上限 */
  textureSize: 512 | 256;
  /** 贴图各向异性过滤等级 */
  anisotropy: number;
  /** 建筑材质是否启用法线贴图 */
  normalMaps: boolean;
  /** 曲面几何细分等级 */
  meshDetail: MeshDetail;
  /** 环境光亮度补偿系数（低档关闭补光后适当提亮底光） */
  ambientBoost: number;
}

export const HALL_QUALITY_PROFILES: Record<HallQuality, HallQualityProfile> = {
  high: {
    pixelRatio: 2,
    postTier: 0,
    shadows: true,
    shadowResolution: 2048,
    accentLights: true,
    textureSize: 512,
    anisotropy: 8,
    normalMaps: true,
    meshDetail: 'high',
    ambientBoost: 1,
  },
  medium: {
    pixelRatio: 1.25,
    postTier: 1,
    shadows: true,
    shadowResolution: 1024,
    accentLights: true,
    textureSize: 512,
    anisotropy: 4,
    normalMaps: true,
    meshDetail: 'medium',
    ambientBoost: 1,
  },
  low: {
    pixelRatio: 1,
    postTier: 3,
    shadows: false,
    shadowResolution: 512,
    accentLights: false,
    textureSize: 256,
    anisotropy: 1,
    normalMaps: false,
    meshDetail: 'low',
    ambientBoost: 1.35,
  },
};

export function isHallQuality(value: unknown): value is HallQuality {
  return value === 'high' || value === 'medium' || value === 'low';
}

export function isFpsCap(value: unknown): value is FpsCap {
  return value === 0 || value === 30;
}

/** 降一档画质；已是低档则返回 null */
export function downgradeQuality(quality: HallQuality): HallQuality | null {
  if (quality === 'high') return 'medium';
  if (quality === 'medium') return 'low';
  return null;
}

/**
 * 计算实际渲染像素比上限：
 * 低档在高分辨率屏幕（>1920）上进一步限制到 0.8，降低像素填充压力。
 */
export function effectivePixelRatio(
  quality: HallQuality,
  viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1920,
  viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 1080,
): number {
  const base = HALL_QUALITY_PROFILES[quality].pixelRatio;
  if (quality === 'low' && Math.max(viewportWidth, viewportHeight) > 1920) {
    return 0.8;
  }
  return base;
}

/** 读取用户上次手动选择的档位；没选过返回 null */
export function loadHallQuality(): HallQuality | null {
  try {
    const value = localStorage.getItem(HALL_QUALITY_KEY);
    return isHallQuality(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveHallQuality(quality: HallQuality): void {
  try {
    localStorage.setItem(HALL_QUALITY_KEY, quality);
  } catch {
    // 隐私模式下 localStorage 可能不可用，忽略即可
  }
}

/** 读取帧率上限设置（0 = 不限，30 = 30fps 省电模式） */
export function loadFpsCap(): FpsCap {
  try {
    const raw = localStorage.getItem(HALL_FPS_CAP_KEY);
    return raw === '30' ? 30 : 0;
  } catch {
    return 0;
  }
}

export function saveFpsCap(cap: FpsCap): void {
  try {
    localStorage.setItem(HALL_FPS_CAP_KEY, String(cap));
  } catch {
    // 隐私模式下忽略
  }
}

function rendererName(): string {
  try {
    if (typeof document === 'undefined') return '';
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ??
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info
      ? String(gl.getParameter((info as { UNMASKED_RENDERER_WEBGL: number }).UNMASKED_RENDERER_WEBGL) ?? '')
      : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name.toLowerCase();
  } catch {
    return '';
  }
}

export interface HardwareProbe {
  renderer?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

const SOFTWARE_RENDERER_RE =
  /(swiftshader|llvmpipe|softpipe|software rasterizer|basic render|microsoft basic|warp)/;
const INTEL_OR_INTEGRATED_RE = /(intel|uhd graphics|hd graphics|iris|integrated)/;
const AMD_IGPU_RE =
  /radeon.*(graphics|r[2-7]|vega|6[168]0m|7[468]0m|8[4689]0m|renoir|cezanne|picasso|raven|rembrandt|phoenix|hawk)/;
const MOBILE_GPU_RE = /(adreno|mali|powervr|apple gpu)/;
const LOW_END_DGPU_RE = /(mx\d{3}|gt \d{3,4}|gtx [4-7]\d{2}|9[1-4]0m)/;
const DISCRETE_INTEL_ARC_RE = /\barc\s+[ab]\d{3}\b/;
const HIGH_END_GPU_RE =
  /(apple m\d|geforce|rtx|gtx|quadro|radeon rx|radeon pro|radeon vii|arc [ab]\d{3})/;

/**
 * 纯函数：按显卡名称、CPU 核心数与内存大小判定画质档位。
 *
 * 低配保守优先：未知/空渲染器、低核数/低内存设备、软件渲染、Intel/AMD 核显、
 * 移动 GPU 与老旧入门独显一律判为 low；明确的现代独显或 Apple Silicon 判为 high。
 */
export function classifyHallQuality(probe: HardwareProbe): HallQuality {
  if (
    typeof probe.hardwareConcurrency === 'number' &&
    probe.hardwareConcurrency > 0 &&
    probe.hardwareConcurrency <= 4
  ) {
    return 'low';
  }
  if (
    typeof probe.deviceMemory === 'number' &&
    probe.deviceMemory > 0 &&
    probe.deviceMemory <= 4
  ) {
    return 'low';
  }

  const name = (probe.renderer ?? '').trim().toLowerCase();
  if (!name) return 'low';
  if (SOFTWARE_RENDERER_RE.test(name)) return 'low';
  if (INTEL_OR_INTEGRATED_RE.test(name) && !DISCRETE_INTEL_ARC_RE.test(name)) return 'low';
  if (AMD_IGPU_RE.test(name)) return 'low';
  if (MOBILE_GPU_RE.test(name)) return 'low';
  if (LOW_END_DGPU_RE.test(name)) return 'low';
  if (HIGH_END_GPU_RE.test(name)) return 'high';
  return 'low';
}

/** 按当前浏览器显卡与硬件配置自动匹配初始画质档位 */
export function detectHallQuality(): HallQuality {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  return classifyHallQuality({
    renderer: rendererName(),
    hardwareConcurrency: nav?.hardwareConcurrency,
    deviceMemory: nav?.deviceMemory,
  });
}
