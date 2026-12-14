/**
 * 后期处理：色调映射、泛光、环境光遮蔽、暗角与调色。
 *
 * - 低档（postTier === 3）完全惰性，不实例化 CameraFrame，避免多余的 HDR 离屏缓冲开销；
 *   用户手动切到中/高档时再按需创建。
 * - 自动降档（auto: true）在未手动锁定画质且连续窗口平均帧率低于 35fps 时触发回调，
 *   由场景完整重跑 applyQuality（光照/阴影/材质/后期一并降级）。
 * - 低档下启用平滑动态分辨率缩放（DRS），按滑动平均帧率每 ≥2 秒最多调整一档缩放
 *   （范围 0.65 ~ 1.0），减少高频 resizeCanvas 带来的闪烁。
 * - 地址栏加 ?post=high 锁定最高档，?post=low 锁定最低档，?post=off 完全关闭。
 */
import * as pc from 'playcanvas';
import type { FpsCap } from './quality';

export type PostTier = 0 | 1 | 2 | 3;

export interface PostOptions {
  /** 初始档位；地址栏 ?post= 的优先级更高 */
  tier?: PostTier;
  /** 固定像素比；档位变化时不变（由画质档位决定） */
  pixelRatio?: number;
  /** 是否允许按帧率自动降档，默认允许 */
  auto?: boolean;
  /** 帧率上限（30fps 省电模式下放宽降档阈值，避免误判） */
  fpsCap?: FpsCap;
  /** 触发自动降档时通知外部完整降级画质；未提供时仅降后期档位 */
  onDowngrade?: () => void;
  /** 低档下是否启用动态分辨率缩放（DRS），默认启用 */
  drs?: boolean;
}

export interface PostRig {
  /** 每帧调用，统计帧时间，必要时触发自动降档或低档 DRS */
  update(dt: number): void;
  /** 手动换档（画质设置），像素比可选 */
  setTier(tier: PostTier, pixelRatio?: number): void;
  /** 开关自动降档（用户手动锁档后关闭） */
  setAuto(enabled: boolean): void;
  /** 同步 30fps 节能上限，避免把主动限帧误判为卡顿 */
  setFpsCap(cap: FpsCap): void;
  /** 从后台切回或解除暂停时重置统计窗口，避免 dt 跳变误触发 */
  resetMetrics(): void;
  readonly tier: PostTier;
  readonly drsScale: number;
  destroy(): void;
}

export type PostVariant = 'hall' | 'arena';

/** 0 = 全部效果；1 = 关掉环境光遮蔽；2 = 只留色调映射、暗角与调色；3 = 关闭后期 */
type Tier = PostTier;

interface Look {
  bloom: number;
  vignette: number;
  contrast: number;
  saturation: number;
}

const LOOKS: Record<PostVariant, Look> = {
  hall: { bloom: 0.022, vignette: 0.24, contrast: 1.05, saturation: 1.06 },
  arena: { bloom: 0.04, vignette: 0.42, contrast: 1.06, saturation: 1.08 },
};

/** 连续窗口平均帧率低于 35fps 时自动降档 */
const AUTO_DOWNGRADE_FPS = 35;
/** 30fps 省电模式下低于 22fps 才降档 */
const AUTO_DOWNGRADE_FPS_CAPPED = 22;
/** 自动降档统计窗口（帧） */
const WINDOW_FRAMES = 90;
/** 启动或换档后先跳过这么多帧（着色器编译会卡一下，不算进统计） */
const WARMUP_FRAMES = 60;
/** 超过这个时长的帧多半是切到后台再回来，不计入统计 */
const MAX_SAMPLE = 0.2;

/** 低档动态分辨率缩放档位（0.65 ~ 1.0） */
const DRS_STEPS = [0.65, 0.72, 0.8, 0.9, 1.0] as const;
/** 每次调整 DRS 至少间隔 2 秒，避免频繁 resizeCanvas 闪烁 */
const DRS_INTERVAL_SEC = 2.0;

function requestedTier(): Tier | 'off' | undefined {
  if (typeof window === 'undefined') return undefined;
  const value = new URLSearchParams(window.location.search).get('post');
  if (value === 'high') return 0;
  if (value === 'low') return 3;
  if (value === 'off') return 'off';
  return undefined;
}

export function createPost(
  app: pc.Application,
  cameraEntity: pc.Entity,
  variant: PostVariant,
  options: PostOptions = {},
): PostRig | null {
  const camera = cameraEntity.camera;
  if (!camera) return null;
  const requested = requestedTier();
  if (requested === 'off') return null;

  const device = app.graphicsDevice;
  const look = LOOKS[variant];
  let frame: pc.CameraFrame | null = null;
  let frameUnavailable = false;

  let tier: Tier = requested === undefined ? (options.tier ?? 0) : requested;
  let fixedRatio = options.pixelRatio;
  let autoEnabled = requested === undefined && (options.auto ?? true);
  let fpsCap: FpsCap = options.fpsCap ?? 0;
  const drsEnabled = options.drs ?? true;

  let drsIndex = DRS_STEPS.length - 1;
  let drsElapsed = 0;
  let drsFrames = 0;

  let skipped = WARMUP_FRAMES;
  let frames = 0;
  let elapsed = 0;
  let destroyed = false;

  const ratioFor = (next: Tier): number =>
    fixedRatio ?? (next === 0 ? 2 : next === 1 ? 1.25 : 1);

  const ensureFrame = (): pc.CameraFrame | null => {
    if (frame) return frame;
    if (frameUnavailable) return null;
    try {
      frame = new pc.CameraFrame(app, camera);
      if (import.meta.env.DEV) {
        (window as unknown as { __and888PostFrame?: pc.CameraFrame }).__and888PostFrame = frame;
      }
      return frame;
    } catch (error) {
      frameUnavailable = true;
      console.warn('[hall] 后期处理不可用，改用相机自带的色调映射', error);
      return null;
    }
  };

  const applyPixelRatio = (): void => {
    const scale = tier === 3 && drsEnabled ? DRS_STEPS[drsIndex] : 1;
    const nextRatio = Math.max(0.5, ratioFor(tier) * scale);
    if (Math.abs(device.maxPixelRatio - nextRatio) > 0.005) {
      device.maxPixelRatio = nextRatio;
      app.resizeCanvas();
    }
  };

  const resetMetrics = (): void => {
    skipped = WARMUP_FRAMES;
    frames = 0;
    elapsed = 0;
    drsElapsed = 0;
    drsFrames = 0;
  };

  const apply = (next: Tier): void => {
    const prevTier = tier;
    tier = next;
    if (next < 3) {
      drsIndex = DRS_STEPS.length - 1;
    } else if (prevTier !== 3) {
      drsIndex = DRS_STEPS.length - 1;
    }
    drsElapsed = 0;
    drsFrames = 0;

    const on = next < 3;
    const targetRatio = Math.max(0.5, ratioFor(next) * (on || !drsEnabled ? 1 : DRS_STEPS[drsIndex]));
    device.maxPixelRatio = targetRatio;
    app.resizeCanvas();

    if (!on) {
      if (frame) {
        frame.enabled = false;
      }
      return;
    }

    const activeFrame = ensureFrame();
    if (!activeFrame) return;

    activeFrame.enabled = true;
    activeFrame.rendering.toneMapping = pc.TONEMAP_ACES;
    // high 档 4x MSAA + 14 级泛光；medium 档 2x MSAA + 6 级泛光
    activeFrame.rendering.samples = next === 0 ? 4 : 2;
    activeFrame.ssao.type = next === 0 ? pc.SSAOTYPE_LIGHTING : pc.SSAOTYPE_NONE;
    activeFrame.ssao.intensity = 1;
    activeFrame.ssao.radius = 0.9;
    activeFrame.ssao.samples = 12;
    activeFrame.ssao.power = 2.2;
    activeFrame.ssao.minAngle = 8;
    activeFrame.ssao.blurEnabled = true;
    activeFrame.bloom.intensity = next === 2 ? 0 : look.bloom;
    activeFrame.bloom.blurLevel = next === 0 ? 14 : 6;
    activeFrame.vignette.intensity = look.vignette;
    activeFrame.vignette.inner = 0.55;
    activeFrame.vignette.outer = 1.15;
    activeFrame.vignette.curvature = 0.6;
    activeFrame.grading.enabled = true;
    activeFrame.grading.contrast = look.contrast;
    activeFrame.grading.saturation = look.saturation;
    activeFrame.update();
  };

  apply(tier);

  return {
    get tier(): Tier {
      return tier;
    },
    get drsScale(): number {
      return tier === 3 && drsEnabled ? DRS_STEPS[drsIndex] : 1;
    },
    update(dt: number): void {
      if (destroyed) return;
      if (dt <= 0 || dt > MAX_SAMPLE) return;

      if (skipped > 0) {
        skipped -= 1;
        return;
      }

      // 高/中档：帧率过低时自动降档
      if (autoEnabled && tier < 3) {
        frames += 1;
        elapsed += dt;
        if (frames >= WINDOW_FRAMES && elapsed >= 1.5) {
          const avgFps = frames / elapsed;
          frames = 0;
          elapsed = 0;
          const threshold = fpsCap === 30 ? AUTO_DOWNGRADE_FPS_CAPPED : AUTO_DOWNGRADE_FPS;
          if (avgFps < threshold) {
            skipped = WARMUP_FRAMES;
            if (options.onDowngrade) {
              options.onDowngrade();
            } else {
              apply((tier + 1) as Tier);
            }
          }
        }
        return;
      }

      // 低档：每 ≥2 秒按滑动平均帧率最多调整一档 DRS 缩放（0.65 ~ 1.0）
      if (tier === 3 && drsEnabled) {
        drsFrames += 1;
        drsElapsed += dt;
        if (drsElapsed >= DRS_INTERVAL_SEC) {
          const avgFps = drsFrames / drsElapsed;
          drsFrames = 0;
          drsElapsed = 0;
          const downFps = fpsCap === 30 ? 24 : 40;
          const upFps = fpsCap === 30 ? 28.5 : 54;
          let nextIdx = drsIndex;
          if (avgFps < downFps && drsIndex > 0) {
            nextIdx = drsIndex - 1;
          } else if (avgFps > upFps && drsIndex < DRS_STEPS.length - 1) {
            nextIdx = drsIndex + 1;
          }
          if (nextIdx !== drsIndex) {
            drsIndex = nextIdx;
            applyPixelRatio();
          }
        }
      }
    },
    setTier(next: Tier, pixelRatio?: number): void {
      if (destroyed) return;
      if (pixelRatio !== undefined) fixedRatio = pixelRatio;
      resetMetrics();
      apply(next);
    },
    setAuto(enabled: boolean): void {
      autoEnabled = requested === undefined && enabled;
      resetMetrics();
    },
    setFpsCap(cap: FpsCap): void {
      if (fpsCap === cap) return;
      fpsCap = cap;
      resetMetrics();
    },
    resetMetrics,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (frame) {
        frame.destroy();
        frame = null;
      }
    },
  };
}
