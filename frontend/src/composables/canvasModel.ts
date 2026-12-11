// 画布文档模型：类型、默认值、纯绘制工具，与 Vue 组合式逻辑解耦。

/** 默认尺寸（旧作品没有尺寸字段时按此处理） */
export const CANVAS_W = 1600;
export const CANVAS_H = 1000;
export const HISTORY_LIMIT = 60;

/** 常用画布比例预设 */
export const CANVAS_PRESETS: Array<{ key: string; label: string; w: number; h: number }> = [
  { key: '8-5', label: '8 : 5 横版', w: 1600, h: 1000 },
  { key: '1-1', label: '1 : 1 方形', w: 1200, h: 1200 },
  { key: '4-5', label: '4 : 5 竖版', w: 1200, h: 1500 },
  { key: '3-4', label: '3 : 4', w: 1200, h: 1600 },
  { key: '9-16', label: '9 : 16 手机', w: 1080, h: 1920 },
  { key: '16-9', label: '16 : 9 宽屏', w: 1920, h: 1080 },
  { key: '2-1', label: '2 : 1 横幅', w: 2000, h: 1000 },
  { key: '3-2', label: '3 : 2 照片', w: 1500, h: 1000 },
];

export type Tool = 'brush' | 'eraser' | 'text' | 'move' | 'image';

/**
 * 画笔样式。
 * pen / brush / highlighter / spray 是旧版样式：已从界面移除，
 * 但旧作品里保存的笔迹仍要按原样渲染，不能删。
 */
export type BrushStyle =
  | 'pen'
  | 'brush'
  | 'marker'
  | 'highlighter'
  | 'spray'
  | 'square'
  | 'stamp';

/** 形状笔刷的内置图章形状 */
export type StampShape =
  | 'circle'
  | 'square'
  | 'triangle'
  | 'star'
  | 'heart'
  | 'leaf'
  | 'diamond'
  | 'cross'
  | 'cloud'
  | 'petal';
export type BackgroundStyle = 'dark' | 'solid' | 'gradient' | 'paper' | 'grid' | 'transparent';

export interface Stroke {
  tool: 'brush' | 'eraser';
  color: string;
  width: number;
  opacity: number;
  points: number[];
  /** 画笔质感，缺省视为 pen */
  style?: BrushStyle;
  /** 每段线宽（速度/压感驱动），长度 = points.length/2 */
  widths?: number[];
  /** 归属图层，缺省按笔迹层 */
  layerId?: string;
  /** 形状笔刷的图章形状（style === 'stamp' 时有效） */
  shape?: StampShape;
  /** 图章间距倍数（相对图章尺寸，1 = 首尾相接） */
  spacing?: number;
  /** 图章整体旋转（角度） */
  stampRotation?: number;
  /** 图章随机角度抖动（角度，0 = 不抖动） */
  stampJitter?: number;
  /** 图章随机大小抖动（0~1，0 = 不抖动） */
  stampSizeJitter?: number;
}

export interface TextItem {
  id: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  color: string;
  fontFamily: string;
  rotation: number;
  weight: number;
  /** 字间距 px */
  letterSpacing?: number;
  /** 行高倍数 */
  lineHeight?: number;
  /** 描边宽度，0 = 无 */
  strokeWidth?: number;
  /** 描边颜色 */
  strokeColor?: string;
  /** 阴影开关 */
  shadow?: boolean;
  /** 对齐 */
  align?: 'left' | 'center' | 'right';
  /** 归属图层，缺省按文字层 */
  layerId?: string;
}

export interface ImageItem {
  id: string;
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  /** 归属图层，缺省按图片层 */
  layerId?: string;
  /** 简化圆角/边框不需要，先不做 */
}

export interface Background {
  style: BackgroundStyle;
  colorA: string;
  colorB: string;
}

export interface CanvasDoc {
  version: 2;
  /** 画布尺寸（旧作品缺省按 1600×1000） */
  width: number;
  height: number;
  background: Background;
  images: ImageItem[];
  strokes: Stroke[];
  texts: TextItem[];
  /**
   * 图层顺序（从下到上）。元素通过 layerId 归属到某一层。
   * 旧作品没有该字段时，按内置默认顺序「图片 → 笔迹 → 文字」渲染。
   */
  layers?: LayerMeta[];
}

/**
 * 图层元数据。不承载内容，只描述「顺序 / 可见性 / 名称」。
 * 实际内容仍在 strokes / texts / images 里，通过 layerId 关联。
 */
export interface LayerMeta {
  id: string;
  name: string;
  visible: boolean;
  locked?: boolean;
}

/** 内置三种图层类型，元素按 layerId 归类 */
export const LAYER_IMAGE = 'layer-image';
export const LAYER_STROKE = 'layer-stroke';
export const LAYER_TEXT = 'layer-text';

export function defaultLayers(): LayerMeta[] {
  return [
    { id: LAYER_IMAGE, name: '图片层', visible: true },
    { id: LAYER_STROKE, name: '笔迹层', visible: true },
    { id: LAYER_TEXT, name: '文字层', visible: true },
  ];
}

export const FONT_OPTIONS = [
  { label: '思源宋体 / 宋体', value: '"Noto Serif SC", "Songti SC", "SimSun", serif' },
  { label: '苹方 / 黑体', value: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif' },
  { label: '楷体', value: '"Kaiti SC", "KaiTi", "STKaiti", serif' },
  { label: '等宽 / 代码', value: '"JetBrains Mono", "SF Mono", Consolas, monospace' },
] as const;

/** 界面上可选的画笔样式（旧样式仅保留渲染兼容，不再列出） */
export const BRUSH_OPTIONS: Array<{ key: BrushStyle; label: string; hint: string }> = [
  { key: 'marker', label: '马克笔', hint: '宽而柔' },
  { key: 'square', label: '方笔', hint: '等宽方头，直角转角' },
  { key: 'stamp', label: '形状笔', hint: '内置图章形状沿笔画连续盖章' },
];

/** 形状笔刷可选的图章形状 */
export const STAMP_SHAPES: Array<{ key: StampShape; label: string }> = [
  { key: 'circle', label: '圆形' },
  { key: 'square', label: '方形' },
  { key: 'triangle', label: '三角' },
  { key: 'star', label: '星形' },
  { key: 'heart', label: '心形' },
  { key: 'leaf', label: '叶子' },
  { key: 'diamond', label: '钻石' },
  { key: 'cross', label: '十字' },
  { key: 'cloud', label: '云朵' },
  { key: 'petal', label: '花瓣' },
];

export const BACKGROUND_OPTIONS: Array<{ key: BackgroundStyle; label: string }> = [
  { key: 'dark', label: '深色展厅' },
  { key: 'solid', label: '纯色' },
  { key: 'gradient', label: '渐变' },
  { key: 'paper', label: '纸纹' },
  { key: 'grid', label: '网格' },
  { key: 'transparent', label: '透明' },
];

export function defaultBackground(): Background {
  return { style: 'dark', colorA: '#17131f', colorB: '#0f0d14' };
}

export function emptyDoc(): CanvasDoc {
  return {
    version: 2,
    width: CANVAS_W,
    height: CANVAS_H,
    background: defaultBackground(),
    images: [],
    strokes: [],
    texts: [],
  };
}

export function cloneDoc(doc: CanvasDoc): CanvasDoc {
  return {
    version: 2,
    width: doc.width,
    height: doc.height,
    background: { ...doc.background },
    images: doc.images.map((i) => ({ ...i })),
    strokes: doc.strokes.map((s) => ({
      ...s,
      points: s.points.slice(),
      widths: s.widths ? s.widths.slice() : undefined,
    })),
    texts: doc.texts.map((t) => ({ ...t })),
  };
}

/** 纸纹图案（惰性创建，避免在模块顶层依赖 DOM） */
let paperPattern: CanvasPattern | null = null;
let paperPatternCtx: CanvasRenderingContext2D | null = null;

export function getPaperPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (paperPattern && paperPatternCtx === ctx) return paperPattern;
  const tile = document.createElement('canvas');
  tile.width = 140;
  tile.height = 140;
  const tctx = tile.getContext('2d')!;
  tctx.fillStyle = '#17131f';
  tctx.fillRect(0, 0, 140, 140);
  // 细碎噪点
  for (let i = 0; i < 2600; i += 1) {
    const x = Math.random() * 140;
    const y = Math.random() * 140;
    const a = Math.random() * 0.05;
    tctx.fillStyle = `rgba(242,239,232,${a})`;
    tctx.fillRect(x, y, 1, 1);
  }
  paperPattern = ctx.createPattern(tile, 'repeat');
  paperPatternCtx = ctx;
  return paperPattern;
}

export function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(242,239,232,0.055)';
  ctx.lineWidth = 1;
  const step = 50;
  ctx.beginPath();
  for (let x = 0; x <= width; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
  }
  for (let y = 0; y <= height; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();
}
