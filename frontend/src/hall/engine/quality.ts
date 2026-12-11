/**
 * 展厅画质档位：进入时按显卡信息自动匹配，用户手动切换后记住选择。
 *
 * 档位影响渲染像素比、后期管线、阴影分辨率与装饰性补光，
 * 低档牺牲一部分观感，换来核显上也能流畅走动。
 */
export type HallQuality = 'high' | 'medium' | 'low';

export const HALL_QUALITY_KEY = 'and888-hall-quality';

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
  /** 是否绘制实时阴影 */
  shadows: boolean;
  /** 平行光阴影分辨率 */
  shadowResolution: number;
  /** 是否保留画作射灯与光圈补光 */
  accentLights: boolean;
}

export const HALL_QUALITY_PROFILES: Record<HallQuality, HallQualityProfile> = {
  high: { pixelRatio: 2, postTier: 0, shadows: true, shadowResolution: 2048, accentLights: true },
  medium: { pixelRatio: 1.5, postTier: 1, shadows: true, shadowResolution: 1024, accentLights: true },
  low: { pixelRatio: 1, postTier: 3, shadows: false, shadowResolution: 512, accentLights: false },
};

export function isHallQuality(value: unknown): value is HallQuality {
  return value === 'high' || value === 'medium' || value === 'low';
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

function rendererName(): string {
  try {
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

/**
 * 按渲染器名称粗略分档：
 * 软件渲染与核显给低档，独显给高档，识别不了的保守给中档。
 */
export function detectHallQuality(): HallQuality {
  const name = rendererName();
  if (!name) return 'medium';
  if (/(swiftshader|llvmpipe|softpipe|software rasterizer|basic render|microsoft basic|warp)/.test(name)) {
    return 'low';
  }
  if (/(intel|uhd graphics|hd graphics|iris|radeon graphics|vega \d|integrated)/.test(name)) {
    return 'low';
  }
  if (/(apple m\d|geforce|rtx|gtx|quadro|radeon rx|radeon pro|radeon vii|arc a\d|arc b\d)/.test(name)) {
    return 'high';
  }
  return 'medium';
}
