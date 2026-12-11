/**
 * 后期处理：色调映射、泛光、环境光遮蔽、暗角与调色。
 *
 * 用引擎自带的 CameraFrame：场景先画到 HDR 离屏目标，再由合成通道统一出片，
 * 所以金属高光、灯罩、门廊和光圈会有柔和的溢光，物体与地面的交接处也有接触阴影。
 *
 * 画质分四档，默认按实际帧率自动降档（只降不升，避免来回抖动）；
 * 展厅画质设置接管时关闭自动降档，由用户手动选择。
 * 带不动时整条管线关掉，退回相机自带的色调映射。
 * 地址栏加 ?post=high 锁定最高档，?post=low 锁定最低档，?post=off 完全关闭。
 */
import * as pc from 'playcanvas';

export type PostTier = 0 | 1 | 2 | 3;

export interface PostOptions {
  /** 初始档位；地址栏 ?post= 的优先级更高 */
  tier?: PostTier;
  /** 固定像素比；档位变化时不变（由画质档位决定） */
  pixelRatio?: number;
  /** 是否允许按帧率自动降档，默认允许 */
  auto?: boolean;
}

export interface PostRig {
  /** 每帧调用，统计帧时间，必要时降档 */
  update(dt: number): void;
  /** 手动换档（画质设置），像素比可选 */
  setTier(tier: PostTier, pixelRatio?: number): void;
  readonly tier: PostTier;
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

/** 平均帧时间超过这个值（低于约 42 帧）就降一档 */
const FRAME_BUDGET = 1 / 42;
/** 每这么多帧统计一次平均帧时间 */
const WINDOW_FRAMES = 90;
/** 启动或换档后先跳过这么多帧（着色器编译会卡一下，不算进统计） */
const WARMUP_FRAMES = 60;
/** 超过这个时长的帧多半是切到后台再回来，不计入统计 */
const MAX_SAMPLE = 0.2;

function requestedTier(): Tier | 'off' | undefined {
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
  let frame: pc.CameraFrame;
  try {
    frame = new pc.CameraFrame(app, camera);
  } catch (error) {
    console.warn('[hall] 后期处理不可用，改用相机自带的色调映射', error);
    return null;
  }

  let tier: Tier = requested === undefined ? (options.tier ?? 0) : requested;
  let fixedRatio = options.pixelRatio;
  let skipped = WARMUP_FRAMES;
  let frames = 0;
  let elapsed = 0;
  let destroyed = false;

  const ratioFor = (next: Tier): number =>
    fixedRatio ?? (next === 0 ? 2 : next === 1 ? 1.5 : 1.25);

  const apply = (next: Tier): void => {
    tier = next;
    const on = next < 3;
    frame.enabled = on;
    device.maxPixelRatio = ratioFor(next);
    app.resizeCanvas();
    if (!on) return;
    frame.rendering.toneMapping = pc.TONEMAP_ACES;
    frame.rendering.samples = next === 2 ? 2 : 4;
    frame.ssao.type = next === 0 ? pc.SSAOTYPE_LIGHTING : pc.SSAOTYPE_NONE;
    frame.ssao.intensity = 1;
    frame.ssao.radius = 0.9;
    frame.ssao.samples = 12;
    frame.ssao.power = 2.2;
    frame.ssao.minAngle = 8;
    frame.ssao.blurEnabled = true;
    frame.bloom.intensity = next === 2 ? 0 : look.bloom;
    frame.bloom.blurLevel = 14;
    frame.vignette.intensity = look.vignette;
    frame.vignette.inner = 0.55;
    frame.vignette.outer = 1.15;
    frame.vignette.curvature = 0.6;
    frame.grading.enabled = true;
    frame.grading.contrast = look.contrast;
    frame.grading.saturation = look.saturation;
    frame.update();
  };

  apply(tier);

  if (import.meta.env.DEV) {
    (window as unknown as { __and888PostFrame?: pc.CameraFrame }).__and888PostFrame = frame;
  }

  return {
    get tier(): Tier {
      return tier;
    },
    update(dt: number): void {
      if (options.auto === false) return;
      if (destroyed || tier >= 3) return;
      if (skipped > 0) {
        skipped -= 1;
        return;
      }
      if (dt > MAX_SAMPLE) return;
      frames += 1;
      elapsed += dt;
      if (frames < WINDOW_FRAMES) return;
      const average = elapsed / frames;
      frames = 0;
      elapsed = 0;
      if (average > FRAME_BUDGET) {
        skipped = WARMUP_FRAMES;
        apply((tier + 1) as Tier);
      }
    },
    setTier(next: Tier, pixelRatio?: number): void {
      if (destroyed) return;
      if (pixelRatio !== undefined) fixedRatio = pixelRatio;
      skipped = WARMUP_FRAMES;
      frames = 0;
      elapsed = 0;
      apply(next);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      frame.destroy();
    },
  };
}
