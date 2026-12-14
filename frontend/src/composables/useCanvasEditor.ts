import { onBeforeUnmount, reactive, ref, shallowRef } from 'vue';
import {
  CANVAS_H,
  CANVAS_W,
  FONT_OPTIONS,
  HISTORY_LIMIT,
  LAYER_IMAGE,
  LAYER_STROKE,
  LAYER_TEXT,
  cloneDoc,
  defaultBackground,
  defaultLayers,
  drawGrid,
  emptyDoc,
  getPaperPattern,
  type Background,
  type BrushStyle,
  type CanvasDoc,
  type ImageItem,
  type LayerMeta,
  type StampShape,
  type Stroke,
  type TextItem,
  type Tool,
} from './canvasModel';

// 保持原有导入路径可用（视图从 useCanvasEditor 取类型和选项）
export * from './canvasModel';

export function useCanvasEditor() {
  const doc = reactive<CanvasDoc>(emptyDoc());

  const editor = reactive({
    tool: 'brush' as Tool,
    color: '#e8734a',
    width: 8,
    opacity: 1,
    brushStyle: 'marker' as BrushStyle,
    /** 形状笔刷参数 */
    stampShape: 'circle' as StampShape,
    stampSpacing: 0.7,
    stampRotation: 0,
    stampJitter: 0,
    stampSizeJitter: 0,
    fontSize: 96,
    fontFamily: FONT_OPTIONS[0].value as string,
    rotationDeg: 0,
    letterSpacing: 0,
    lineHeight: 1.4,
    strokeWidth: 0,
    strokeColor: '#0a090d',
    shadow: true,
    align: 'center' as 'left' | 'center' | 'right',
    bgColorA: '#17131f',
    bgColorB: '#5d2f6b',
    selectedTextId: null as string | null,
    /** 新建元素归属的图层；空 = 按工具落到对应默认层 */
    activeLayerId: '' as string,
    selectedImageId: null as string | null,
    showGuides: false,
  });

  const history = shallowRef<CanvasDoc[]>([]);
  const future = shallowRef<CanvasDoc[]>([]);
  const dirty = ref(false);

  const brushCanvas = document.createElement('canvas');
  brushCanvas.width = doc.width;
  brushCanvas.height = doc.height;
  const brushCtx = brushCanvas.getContext('2d')!;

  const textCanvas = document.createElement('canvas');
  textCanvas.width = doc.width;
  textCanvas.height = doc.height;
  const textCtx = textCanvas.getContext('2d')!;

  const imageCanvas = document.createElement('canvas');
  imageCanvas.width = doc.width;
  imageCanvas.height = doc.height;
  const imageCtx = imageCanvas.getContext('2d')!;

  /** 自定义图层按需离屏画布缓存：避免每帧全量重绘自定义图层，同时保持橡皮擦与背景/底层隔离 */
  interface CustomLayerBuffer {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    dirty: boolean;
  }
  const customLayerBuffers = new Map<string, CustomLayerBuffer>();

  const renderListeners = new Set<() => void>();
  function notifyRender(): void {
    for (const fn of renderListeners) fn();
  }
  function onRenderDirty(fn: () => void): () => void {
    renderListeners.add(fn);
    return () => renderListeners.delete(fn);
  }

  function getCustomLayerBuffer(layerId: string): CustomLayerBuffer {
    let entry = customLayerBuffers.get(layerId);
    if (!entry) {
      const canvas = document.createElement('canvas');
      canvas.width = doc.width;
      canvas.height = doc.height;
      entry = { canvas, ctx: canvas.getContext('2d')!, dirty: true };
      customLayerBuffers.set(layerId, entry);
    } else if (entry.canvas.width !== doc.width || entry.canvas.height !== doc.height) {
      entry.canvas.width = doc.width;
      entry.canvas.height = doc.height;
      entry.dirty = true;
    }
    return entry;
  }

  function invalidateCustomLayers(layerId?: string): void {
    if (layerId) {
      const buf = customLayerBuffers.get(layerId);
      if (buf) buf.dirty = true;
      return;
    }
    for (const buf of customLayerBuffers.values()) buf.dirty = true;
  }

  function renderCustomLayer(layerId: string): HTMLCanvasElement {
    const buf = getCustomLayerBuffer(layerId);
    if (!buf.dirty) return buf.canvas;
    buf.ctx.clearRect(0, 0, doc.width, doc.height);
    for (const img of doc.images) {
      if ((img.layerId ?? LAYER_IMAGE) === layerId) drawImageItem(buf.ctx, img);
    }
    for (const stroke of doc.strokes) {
      if ((stroke.layerId ?? LAYER_STROKE) === layerId) drawStroke(buf.ctx, stroke);
    }
    for (const item of doc.texts) {
      if ((item.layerId ?? LAYER_TEXT) === layerId) drawMultilineText(buf.ctx, item);
    }
    buf.dirty = false;
    return buf.canvas;
  }

  /** 图片元素缓存：src -> HTMLImageElement */
  const imageCache = new Map<string, HTMLImageElement>();

  let drawing = false;
  let activeStroke: Stroke | null = null;
  let activeWidths: number[] = [];
  let lastPointTime = 0;
  let draggingText: { id: string; offsetX: number; offsetY: number } | null = null;
  let draggingImage: { id: string; offsetX: number; offsetY: number } | null = null;

  // ---------- 历史 ----------

  function pushHistory(): void {
    const next = [...history.value, cloneDoc(doc)];
    if (next.length > HISTORY_LIMIT) next.shift();
    history.value = next;
    future.value = [];
    dirty.value = true;
  }

  function applyDoc(source: CanvasDoc): void {
    doc.background = { ...source.background };
    doc.images = source.images.map((i) => ({ ...i }));
    doc.strokes = source.strokes.map((s) => ({
      ...s,
      points: s.points.slice(),
      widths: s.widths ? s.widths.slice() : undefined,
    }));
    doc.texts = source.texts.map((t) => ({ ...t }));
    renderAll();
    dirty.value = true;
  }

  function undo(): boolean {
    const stack = history.value;
    if (stack.length === 0) return false;
    const previous = stack[stack.length - 1];
    future.value = [...future.value, cloneDoc(doc)];
    history.value = stack.slice(0, -1);
    applyDoc(previous);
    return true;
  }

  function redo(): boolean {
    const stack = future.value;
    if (stack.length === 0) return false;
    const next = stack[stack.length - 1];
    history.value = [...history.value, cloneDoc(doc)];
    future.value = stack.slice(0, -1);
    applyDoc(next);
    return true;
  }

  // ---------- 笔刷绘制 ----------

  /** 毛笔：中段最粗，两端收细 */
  function brushWidthFactor(t: number): number {
    // t ∈ [0,1]，钟形
    return 0.35 + 0.9 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
  }

  // ---------- 形状笔刷（内置图章） ----------

  /** 固定种子的伪随机：保证预览、最终渲染、重新打开作品时图章完全一致 */
  function hash01(n: number): number {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  /** 以 (0,0) 为中心、尺寸为 size 的图章路径；调用方负责填充 */
  function traceStampShape(ctx: CanvasRenderingContext2D, shape: StampShape, size: number): void {
    const h = size / 2;
    ctx.beginPath();
    switch (shape) {
      case 'square':
        ctx.rect(-h, -h, size, size);
        break;
      case 'triangle':
        ctx.moveTo(0, -h);
        ctx.lineTo(h * 0.95, h * 0.8);
        ctx.lineTo(-h * 0.95, h * 0.8);
        ctx.closePath();
        break;
      case 'star': {
        const inner = h * 0.44;
        for (let i = 0; i < 10; i += 1) {
          const radius = i % 2 === 0 ? h : inner;
          const angle = -Math.PI / 2 + (i * Math.PI) / 5;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        break;
      }
      case 'heart':
        ctx.moveTo(0, h * 0.8);
        ctx.bezierCurveTo(-h * 1.25, h * 0.05, -h * 0.8, -h * 0.95, 0, -h * 0.35);
        ctx.bezierCurveTo(h * 0.8, -h * 0.95, h * 1.25, h * 0.05, 0, h * 0.8);
        break;
      case 'leaf':
        ctx.moveTo(0, h);
        ctx.quadraticCurveTo(-h * 1.15, 0, 0, -h);
        ctx.quadraticCurveTo(h * 1.15, 0, 0, h);
        break;
      case 'diamond':
        ctx.moveTo(0, -h);
        ctx.lineTo(h, 0);
        ctx.lineTo(0, h);
        ctx.lineTo(-h, 0);
        ctx.closePath();
        break;
      case 'cross':
        ctx.rect(-h, -h * 0.34, size, size * 0.34);
        ctx.rect(-h * 0.34, -h, size * 0.34, size);
        break;
      case 'cloud': {
        // 每个圆弧前先 moveTo，避免 Canvas 在子路径之间自动连线
        const blob = (x: number, y: number, radius: number): void => {
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        };
        blob(-h * 0.42, h * 0.12, h * 0.4);
        blob(0, -h * 0.12, h * 0.5);
        blob(h * 0.42, h * 0.12, h * 0.4);
        ctx.rect(-h * 0.8, h * 0.12, h * 1.6, h * 0.42);
        break;
      }
      case 'petal':
        ctx.moveTo(0, h);
        ctx.bezierCurveTo(-h, h * 0.35, -h * 0.8, -h * 0.9, 0, -h);
        ctx.bezierCurveTo(h * 0.8, -h * 0.9, h, h * 0.35, 0, h);
        break;
      case 'circle':
      default:
        ctx.arc(0, 0, h, 0, Math.PI * 2);
        break;
    }
  }

  /**
   * 沿笔画路径按固定间距盖章。
   * fromIndex 用于实时预览的增量绘制：只补画新进入路径的那一段，
   * 图章位置由「从笔画起点的累计距离」决定，所以增量预览与最终整笔渲染完全一致。
   */
  function drawStrokeStamps(
    ctx: CanvasRenderingContext2D,
    stroke: Stroke,
    fromIndex: number,
  ): void {
    const pts = stroke.points;
    const pointCount = pts.length / 2;
    if (pointCount < 1) return;

    const size = Math.max(1, stroke.width);
    // 最小步长允许到 0.5px：间距调得足够小时图章彼此重叠，形成连贯笔画
    const step = Math.max(0.5, size * (stroke.spacing ?? 0.7));
    const baseRot = ((stroke.stampRotation ?? 0) * Math.PI) / 180;
    const jitterA = ((stroke.stampJitter ?? 0) * Math.PI) / 180;
    const sizeJitter = Math.max(0, Math.min(1, stroke.stampSizeJitter ?? 0));
    const shape = stroke.shape ?? 'circle';

    ctx.globalAlpha = stroke.opacity;
    ctx.fillStyle = stroke.color;

    const stampAt = (x: number, y: number, index: number): void => {
      const rot = baseRot + (hash01(index * 2.13 + 1) * 2 - 1) * jitterA;
      const scale = 1 + (hash01(index * 3.71 + 7) * 2 - 1) * sizeJitter;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(scale, scale);
      traceStampShape(ctx, shape, size);
      ctx.fill();
      ctx.restore();
    };

    // 只点了一下：盖一枚图章
    if (pointCount < 2) {
      stampAt(pts[0], pts[1], 0);
      return;
    }

    const startPt = Math.max(0, Math.floor(fromIndex / 2));
    let distance = 0;
    for (let i = 0; i < startPt && i < pointCount - 1; i += 1) {
      distance += Math.hypot(pts[i * 2 + 2] - pts[i * 2], pts[i * 2 + 3] - pts[i * 2 + 1]);
    }
    // 从全局间距网格上的下一个落点继续，避免重复盖同一枚图章
    let next = fromIndex === 0 ? 0 : Math.ceil((distance + 0.001) / step) * step;

    let stampIndex = Math.round(next / step);
    for (let i = startPt; i < pointCount - 1; i += 1) {
      const x1 = pts[i * 2];
      const y1 = pts[i * 2 + 1];
      const x2 = pts[i * 2 + 2];
      const y2 = pts[i * 2 + 3];
      const segLen = Math.hypot(x2 - x1, y2 - y1);
      if (segLen <= 0) continue;
      const segEnd = distance + segLen;
      while (next <= segEnd) {
        const t = (next - distance) / segLen;
        stampAt(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, stampIndex);
        next += step;
        stampIndex += 1;
      }
      distance = segEnd;
    }
  }

  function drawStrokeSegment(
    ctx: CanvasRenderingContext2D,
    stroke: Stroke,
    fromIndex: number,
  ): void {
    const pts = stroke.points;
    const style = stroke.style ?? 'pen';

    if (style === 'spray') {
      // 喷枪：在两点之间撒点
      const spacing = Math.max(1, stroke.width / 6);
      for (let i = fromIndex; i < pts.length - 2; i += 2) {
        const x1 = pts[i];
        const y1 = pts[i + 1];
        const x2 = pts[i + 2];
        const y2 = pts[i + 3];
        const dist = Math.hypot(x2 - x1, y2 - y1);
        const steps = Math.max(1, Math.floor(dist / spacing));
        for (let s = 0; s < steps; s += 1) {
          const r = (stroke.width / 2) * Math.sqrt(Math.random());
          const angle = Math.random() * Math.PI * 2;
          ctx.globalAlpha = stroke.opacity * (0.25 + Math.random() * 0.5);
          ctx.fillStyle = stroke.color;
          ctx.beginPath();
          ctx.arc(x1 + (x2 - x1) * (s / steps) + Math.cos(angle) * r, y1 + (y2 - y1) * (s / steps) + Math.sin(angle) * r, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return;
    }

    if (style === 'stamp') {
      drawStrokeStamps(ctx, stroke, fromIndex);
      return;
    }

    ctx.globalAlpha = stroke.opacity;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = stroke.color;

    if (style === 'highlighter') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = Math.min(stroke.opacity, 0.35);
      ctx.lineWidth = stroke.width * 2.2;
    } else if (style === 'marker') {
      ctx.lineWidth = stroke.width * 1.6;
    } else if (style === 'square') {
      // 等宽方头：平端点、直角转角
      ctx.lineJoin = 'miter';
      ctx.lineCap = 'butt';
      ctx.miterLimit = 4;
      ctx.lineWidth = stroke.width;
    }

    // 逐段绘制以支持变宽
    for (let i = fromIndex; i < pts.length - 2; i += 2) {
      const x1 = pts[i];
      const y1 = pts[i + 1];
      const x2 = pts[i + 2];
      const y2 = pts[i + 3];

      if (style === 'brush') {
        const total = pts.length / 2;
        const t = (i / 2) / Math.max(1, total - 1);
        ctx.lineWidth = stroke.width * brushWidthFactor(t);
      } else if (style === 'pen' || style === 'square') {
        ctx.lineWidth = stroke.width;
      }

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 单点（点击一下）：圆笔点圆，方笔画方块
    if (pts.length === 2) {
      if (style === 'square') {
        const half = stroke.width / 2;
        ctx.fillStyle = stroke.color;
        ctx.fillRect(pts[0] - half, pts[1] - half, stroke.width, stroke.width);
      } else {
        const r = style === 'highlighter' ? stroke.width * 1.1 : style === 'marker' ? stroke.width * 0.8 : stroke.width / 2;
        ctx.beginPath();
        ctx.arc(pts[0], pts[1], r, 0, Math.PI * 2);
        ctx.fillStyle = stroke.color;
        ctx.fill();
      }
    }
  }

  function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke): void {
    if (stroke.points.length < 2) return;
    ctx.save();
    if (stroke.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = stroke.width;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(stroke.points[0], stroke.points[1]);
      for (let i = 2; i < stroke.points.length; i += 2) {
        ctx.lineTo(stroke.points[i], stroke.points[i + 1]);
      }
      ctx.stroke();
    } else {
      drawStrokeSegment(ctx, stroke, 0);
    }
    ctx.restore();
  }

  // ---------- 渲染 ----------

  function drawMultilineText(ctx: CanvasRenderingContext2D, item: TextItem): void {
    const lines = item.text.split('\n');
    const lineHeight = (item.lineHeight ?? 1.4) * item.fontSize;
    const totalHeight = lines.length * lineHeight;

    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.rotation);
    ctx.font = `${item.weight} ${item.fontSize}px ${item.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = item.align ?? 'center';

    if (item.shadow !== false) {
      ctx.shadowColor = 'rgba(0,0,0,.4)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 2;
    }

    const startY = -totalHeight / 2 + lineHeight / 2;

    lines.forEach((line, index) => {
      const y = startY + index * lineHeight;

      // 字间距：逐字绘制
      if ((item.letterSpacing ?? 0) !== 0) {
        const chars = [...line];
        const metrics = chars.map((ch) => ctx.measureText(ch).width + (item.letterSpacing ?? 0));
        const sum = metrics.reduce((a, b) => a + b, 0);
        let cursor = item.align === 'left' ? 0 : item.align === 'right' ? -sum : -sum / 2;
        chars.forEach((ch, i) => {
          if ((item.strokeWidth ?? 0) > 0) {
            ctx.lineWidth = item.strokeWidth!;
            ctx.strokeStyle = item.strokeColor ?? '#0a090d';
            ctx.strokeText(ch, cursor, y);
          }
          ctx.fillStyle = item.color;
          ctx.fillText(ch, cursor, y);
          cursor += metrics[i];
        });
      } else {
        if ((item.strokeWidth ?? 0) > 0) {
          ctx.lineWidth = item.strokeWidth!;
          ctx.strokeStyle = item.strokeColor ?? '#0a090d';
          ctx.strokeText(line, 0, y);
        }
        ctx.fillStyle = item.color;
        ctx.fillText(line, 0, y);
      }
    });

    ctx.restore();
  }

  function renderStrokes(): void {
    brushCtx.clearRect(0, 0, doc.width, doc.height);
    for (const stroke of doc.strokes) {
      if ((stroke.layerId ?? LAYER_STROKE) === LAYER_STROKE) {
        drawStroke(brushCtx, stroke);
      }
    }
    invalidateCustomLayers();
    notifyRender();
  }

  function renderTexts(): void {
    textCtx.clearRect(0, 0, doc.width, doc.height);
    for (const item of doc.texts) {
      if ((item.layerId ?? LAYER_TEXT) === LAYER_TEXT) {
        drawMultilineText(textCtx, item);
      }
    }
    invalidateCustomLayers();
    notifyRender();
  }

  function renderImages(): void {
    imageCtx.clearRect(0, 0, doc.width, doc.height);
    for (const item of doc.images) {
      if ((item.layerId ?? LAYER_IMAGE) !== LAYER_IMAGE) continue;
      const img = imageCache.get(item.src);
      if (!img || !img.complete) continue;
      imageCtx.save();
      imageCtx.globalAlpha = item.opacity ?? 1;
      imageCtx.translate(item.x, item.y);
      if (item.rotation) imageCtx.rotate(item.rotation);
      imageCtx.drawImage(img, -item.width / 2, -item.height / 2, item.width, item.height);
      imageCtx.restore();
    }
    invalidateCustomLayers();
    notifyRender();
  }

  // ---------- 图层 ----------

  /** 当前图层顺序（旧作品无 layers 时用默认） */
  function activeLayers(): LayerMeta[] {
    if (Array.isArray(doc.layers) && doc.layers.length > 0) return doc.layers;
    return defaultLayers();
  }

  function layerOf(id: string): LayerMeta | undefined {
    return activeLayers().find((l) => l.id === id);
  }

  /** 按图层顺序绘制所有内容（预览与导出共用） */
  function drawLayers(ctx: CanvasRenderingContext2D): void {
    const order = activeLayers();
    const source: Record<string, HTMLCanvasElement> = {
      [LAYER_IMAGE]: imageCanvas,
      [LAYER_STROKE]: brushCanvas,
      [LAYER_TEXT]: textCanvas,
    };

    for (const layer of order) {
      if (layer.visible === false) continue;
      const canvas = source[layer.id];
      if (canvas) {
        ctx.drawImage(canvas, 0, 0);
        continue;
      }
      ctx.drawImage(renderCustomLayer(layer.id), 0, 0);
    }
  }

  function renderAll(): void {
    // 三张离屏画布各自渲染自己的内容，自定义图层标记脏待按需渲染
    renderImages();
    renderStrokes();
    renderTexts();
  }

  /** 绘制单个图片图层（供自定义图层使用） */
  function drawImageItem(ctx: CanvasRenderingContext2D, item: ImageItem): void {
    const img = imageCache.get(item.src);
    if (!img || !img.complete) return;
    ctx.save();
    ctx.globalAlpha = item.opacity ?? 1;
    ctx.translate(item.x, item.y);
    if (item.rotation) ctx.rotate(item.rotation);
    ctx.drawImage(img, -item.width / 2, -item.height / 2, item.width, item.height);
    ctx.restore();
  }

  /**
   * 绘制到指定 ctx 的「除文字层内容外」的部分，供 Studio 底层显示画布使用。
   * 文字统一交给上层画布，保证拖拽文字时的交互清晰。
   */
  function paintLayersBelowText(ctx: CanvasRenderingContext2D): void {
    for (const layer of activeLayers()) {
      if (layer.visible === false) continue;
      if (layer.id === LAYER_TEXT) continue; // 文字由上层画布负责
      drawLayerContent(ctx, layer);
    }
  }

  /** 只绘制文字层（顶层画布）：直接复用离屏 textCanvas，避免逐帧重绘文字与阴影 */
  function paintTextLayer(ctx: CanvasRenderingContext2D): void {
    const meta = layerOf(LAYER_TEXT);
    if (!meta || meta.visible === false) return;
    ctx.drawImage(textCanvas, 0, 0);
  }

  /** 绘制单个图层的内容 */
  function drawLayerContent(ctx: CanvasRenderingContext2D, layer: LayerMeta): void {
    const source: Record<string, HTMLCanvasElement> = {
      [LAYER_IMAGE]: imageCanvas,
      [LAYER_STROKE]: brushCanvas,
    };
    const canvas = source[layer.id];
    if (canvas) {
      ctx.drawImage(canvas, 0, 0);
      return;
    }
    ctx.drawImage(renderCustomLayer(layer.id), 0, 0);
  }

  /** 图层操作：切换可见性 */
  function toggleLayerVisible(layerId: string): void {
    const layers = activeLayers().map((l) => ({ ...l }));
    const target = layers.find((l) => l.id === layerId);
    if (!target) return;
    target.visible = !target.visible;
    doc.layers = layers;
    dirty.value = true;
    notifyRender();
  }

  /** 图层操作：上移 / 下移 */
  function moveLayer(layerId: string, dir: -1 | 1): void {
    const layers = activeLayers().map((l) => ({ ...l }));
    const index = layers.findIndex((l) => l.id === layerId);
    if (index === -1) return;
    const next = index + dir;
    if (next < 0 || next >= layers.length) return;
    [layers[index], layers[next]] = [layers[next], layers[index]];
    doc.layers = layers;
    dirty.value = true;
    notifyRender();
  }

  /** 把选中元素移到指定图层 */
  function assignSelectedToLayer(layerId: string): void {
    if (editor.selectedTextId) {
      const item = doc.texts.find((t) => t.id === editor.selectedTextId);
      if (item) {
        pushHistory();
        item.layerId = layerId;
        renderAll();
        dirty.value = true;
      }
      return;
    }
    if (editor.selectedImageId) {
      const item = doc.images.find((i) => i.id === editor.selectedImageId);
      if (item) {
        pushHistory();
        item.layerId = layerId;
        renderAll();
        dirty.value = true;
      }
    }
  }

  /** 新建自定义图层 */
  function addLayer(name: string): LayerMeta {
    const layers = activeLayers().map((l) => ({ ...l }));
    const meta: LayerMeta = {
      id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name || `图层 ${layers.length + 1}`,
      visible: true,
    };
    layers.push(meta);
    doc.layers = layers;
    dirty.value = true;
    return meta;
  }

  function removeLayer(layerId: string): void {
    const layers = activeLayers().filter((l) => l.id !== layerId);
    if (layers.length === 0) return;
    pushHistory();
    doc.layers = layers;
    customLayerBuffers.delete(layerId);
    // 把该层元素回收到底层，而不是删除内容
    for (const s of doc.strokes) if (s.layerId === layerId) s.layerId = LAYER_STROKE;
    for (const t of doc.texts) if (t.layerId === layerId) t.layerId = LAYER_TEXT;
    for (const i of doc.images) if (i.layerId === layerId) i.layerId = LAYER_IMAGE;
    renderAll();
    dirty.value = true;
  }

  /** 绘制背景到目标 ctx（导出与预览都走这里） */
  function paintBackground(ctx: CanvasRenderingContext2D): void {
    const bg = doc.background;
    ctx.clearRect(0, 0, doc.width, doc.height);

    switch (bg.style) {
      case 'transparent':
        return;
      case 'solid':
        ctx.fillStyle = bg.colorA;
        ctx.fillRect(0, 0, doc.width, doc.height);
        return;
      case 'gradient': {
        const g = ctx.createLinearGradient(0, 0, doc.width, doc.height);
        g.addColorStop(0, bg.colorA);
        g.addColorStop(1, bg.colorB);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, doc.width, doc.height);
        return;
      }
      case 'paper': {
        const pattern = getPaperPattern(ctx);
        ctx.fillStyle = pattern ?? '#17131f';
        ctx.fillRect(0, 0, doc.width, doc.height);
        return;
      }
      case 'grid':
        ctx.fillStyle = '#0e0c12';
        ctx.fillRect(0, 0, doc.width, doc.height);
        drawGrid(ctx, doc.width, doc.height);
        return;
      case 'dark':
      default: {
        ctx.fillStyle = '#0e0c12';
        ctx.fillRect(0, 0, doc.width, doc.height);
        const g = ctx.createRadialGradient(
          doc.width * 0.32, doc.height * 0.28, 60,
          doc.width * 0.5, doc.height * 0.5, doc.width * 0.85,
        );
        g.addColorStop(0, 'rgba(124,92,255,.10)');
        g.addColorStop(0.55, 'rgba(232,115,74,.05)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, doc.width, doc.height);
        return;
      }
    }
  }

  /** 合成到目标画布（导出 / 提交） */
  function compose(target: HTMLCanvasElement): void {
    const ctx = target.getContext('2d')!;
    ctx.clearRect(0, 0, doc.width, doc.height);
    paintBackground(ctx);
    drawLayers(ctx);
  }

  // ---------- 命中测试 ----------

  function toLogical(clientX: number, clientY: number, canvas: HTMLCanvasElement): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * doc.width,
      y: ((clientY - rect.top) / rect.height) * doc.height,
    };
  }

  function measureTextBlock(item: TextItem): { width: number; height: number } {
    const lines = item.text.split('\n');
    textCtx.save();
    textCtx.font = `${item.weight} ${item.fontSize}px ${item.fontFamily}`;
    let maxWidth = 0;
    for (const line of lines) {
      const width = textCtx.measureText(line).width + (item.letterSpacing ?? 0) * Math.max(0, line.length - 1);
      maxWidth = Math.max(maxWidth, width);
    }
    textCtx.restore();
    return {
      width: maxWidth,
      height: lines.length * (item.lineHeight ?? 1.4) * item.fontSize,
    };
  }

  function hitTestText(x: number, y: number): TextItem | null {
    for (let i = doc.texts.length - 1; i >= 0; i -= 1) {
      const item = doc.texts[i];
      const size = measureTextBlock(item);
      const dx = x - item.x;
      const dy = y - item.y;
      const cos = Math.cos(-item.rotation);
      const sin = Math.sin(-item.rotation);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const halfW = size.width / 2 + 8;
      const halfH = size.height / 2 + 8;
      if (lx >= -halfW && lx <= halfW && ly >= -halfH && ly <= halfH) {
        return item;
      }
    }
    return null;
  }

  function hitTestImage(x: number, y: number): ImageItem | null {
    for (let i = doc.images.length - 1; i >= 0; i -= 1) {
      const item = doc.images[i];
      const dx = x - item.x;
      const dy = y - item.y;
      const cos = Math.cos(-item.rotation);
      const sin = Math.sin(-item.rotation);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      if (
        Math.abs(lx) <= item.width / 2 + 4 &&
        Math.abs(ly) <= item.height / 2 + 4
      ) {
        return item;
      }
    }
    return null;
  }

  // ---------- 指针交互 ----------

  function pointerDown(clientX: number, clientY: number, canvas: HTMLCanvasElement): void {
    const p = toLogical(clientX, clientY, canvas);

    // 只有「移动」工具才做拖拽；「文字」工具点击一律落到插入逻辑上
    if (editor.tool === 'move') {
      // 命中顺序必须与视觉层级一致：文字层在最上，先测文字；再测图片。
      // 否则文字叠在图片上时，点文字会误抓底下的图片。
      const textHit = hitTestText(p.x, p.y);
      if (textHit) {
        editor.selectedTextId = textHit.id;
        editor.selectedImageId = null;
        draggingText = { id: textHit.id, offsetX: p.x - textHit.x, offsetY: p.y - textHit.y };
        pushHistory();
        return;
      }

      const imageHit = hitTestImage(p.x, p.y);
      if (imageHit) {
        editor.selectedImageId = imageHit.id;
        editor.selectedTextId = null;
        draggingImage = { id: imageHit.id, offsetX: p.x - imageHit.x, offsetY: p.y - imageHit.y };
        pushHistory();
        return;
      }

      // 点空白处：取消选中
      editor.selectedTextId = null;
      editor.selectedImageId = null;
      return;
    }

    if (editor.tool === 'text' || editor.tool === 'image') return;

    pushHistory();
    drawing = true;
    lastPointTime = performance.now();
    activeStroke = {
      tool: editor.tool === 'eraser' ? 'eraser' : 'brush',
      color: editor.color,
      width: editor.tool === 'eraser' ? Math.max(editor.width * 2.2, 16) : editor.width,
      opacity: editor.opacity,
      points: [p.x, p.y],
      style: editor.tool === 'eraser' ? 'pen' : editor.brushStyle,
      layerId: editor.activeLayerId || LAYER_STROKE,
    };
    if (editor.brushStyle === 'brush' || editor.brushStyle === 'pen') {
      activeWidths = [editor.width];
      activeStroke.widths = activeWidths;
    }
    if (editor.tool !== 'eraser' && editor.brushStyle === 'stamp') {
      activeStroke.shape = editor.stampShape;
      activeStroke.spacing = editor.stampSpacing;
      activeStroke.stampRotation = editor.stampRotation;
      activeStroke.stampJitter = editor.stampJitter;
      activeStroke.stampSizeJitter = editor.stampSizeJitter;
    }
  }

  function strokeTargetCtx(layerId?: string): CanvasRenderingContext2D {
    const targetId = layerId || LAYER_STROKE;
    if (targetId === LAYER_STROKE) return brushCtx;
    const buf = getCustomLayerBuffer(targetId);
    if (buf.dirty) renderCustomLayer(targetId);
    return buf.ctx;
  }

  function pointerMove(clientX: number, clientY: number, canvas: HTMLCanvasElement): void {
    if (draggingImage) {
      const p = toLogical(clientX, clientY, canvas);
      const item = doc.images.find((i) => i.id === draggingImage!.id);
      if (item) {
        item.x = p.x - draggingImage.offsetX;
        item.y = p.y - draggingImage.offsetY;
        renderImages();
        dirty.value = true;
      }
      return;
    }

    if (draggingText) {
      const p = toLogical(clientX, clientY, canvas);
      const item = doc.texts.find((t) => t.id === draggingText!.id);
      if (item) {
        item.x = p.x - draggingText.offsetX;
        item.y = p.y - draggingText.offsetY;
        renderTexts();
        dirty.value = true;
      }
      return;
    }

    if (!drawing || !activeStroke) return;

    const p = toLogical(clientX, clientY, canvas);
    const pts = activeStroke.points;
    const lastX = pts[pts.length - 2];
    const lastY = pts[pts.length - 1];
    const distance = Math.hypot(p.x - lastX, p.y - lastY);
    if (distance < 1.2) return;

    // 速度 → 线宽（仅毛笔/硬笔参与）
    const nowTime = performance.now();
    const dt = Math.max(1, nowTime - lastPointTime);
    const speed = distance / dt; // px/ms
    lastPointTime = nowTime;

    if (activeStroke.style === 'brush') {
      const factor = Math.max(0.25, Math.min(1.15, 1.25 - speed * 0.35));
      activeWidths.push(Math.max(1, editor.width * factor));
      activeStroke.widths = activeWidths;
    } else if (activeStroke.style === 'pen') {
      activeWidths.push(editor.width);
    }

    pts.push(p.x, p.y);

    // 实时预览：只增量绘制这一段到目标图层离屏画布
    const targetCtx = strokeTargetCtx(activeStroke.layerId);
    targetCtx.save();
    if (activeStroke.tool === 'eraser') {
      targetCtx.globalCompositeOperation = 'destination-out';
      targetCtx.strokeStyle = 'rgba(0,0,0,1)';
      targetCtx.lineWidth = activeStroke.width;
      targetCtx.lineJoin = 'round';
      targetCtx.lineCap = 'round';
      targetCtx.beginPath();
      targetCtx.moveTo(lastX, lastY);
      targetCtx.lineTo(p.x, p.y);
      targetCtx.stroke();
    } else {
      const idx = pts.length - 4;
      drawStrokeSegment(targetCtx, activeStroke, idx);
    }
    targetCtx.restore();
    dirty.value = true;
    notifyRender();
  }

  function pointerUp(): void {
    if (draggingImage) {
      draggingImage = null;
      return;
    }
    if (draggingText) {
      draggingText = null;
      return;
    }
    if (!drawing || !activeStroke) return;
    drawing = false;
    const finished = activeStroke;
    if (finished.style === 'brush') {
      finished.widths = activeWidths.slice(0, finished.points.length / 2);
    } else {
      delete finished.widths;
    }
    doc.strokes.push(finished);
    activeStroke = null;
    activeWidths = [];

    // 单点点击（无 pointerMove）：只增量补画这一笔，不重绘全部历史笔画
    if (finished.points.length === 2) {
      drawStroke(strokeTargetCtx(finished.layerId), finished);
      notifyRender();
      return;
    }

    // 仅毛笔变宽依赖整笔总点数需重绘；常规/定宽/橡皮/图章/喷枪增量预览已完整，跳过全量重绘
    if (finished.tool !== 'eraser' && finished.style === 'brush') {
      const layerId = finished.layerId || LAYER_STROKE;
      if (layerId === LAYER_STROKE) {
        renderStrokes();
      } else {
        invalidateCustomLayers(layerId);
        notifyRender();
      }
    } else {
      notifyRender();
    }
  }

  // ---------- 文字 ----------

  function addText(text: string, x: number, y: number): TextItem {
    pushHistory();
    const item: TextItem = {
      id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      x,
      y,
      fontSize: editor.fontSize,
      color: editor.color,
      fontFamily: editor.fontFamily,
      rotation: (editor.rotationDeg * Math.PI) / 180,
      weight: 800,
      letterSpacing: editor.letterSpacing,
      lineHeight: editor.lineHeight,
      strokeWidth: editor.strokeWidth,
      strokeColor: editor.strokeColor,
      shadow: editor.shadow,
      align: editor.align,
      layerId: editor.activeLayerId || LAYER_TEXT,
    };
    doc.texts.push(item);
    renderTexts();
    editor.selectedTextId = item.id;
    dirty.value = true;
    return item;
  }

  function updateSelected(patch: Partial<TextItem>): void {
    const item = doc.texts.find((t) => t.id === editor.selectedTextId);
    if (!item) return;
    Object.assign(item, patch);
    renderTexts();
    dirty.value = true;
  }

  const selectedText = () => doc.texts.find((t) => t.id === editor.selectedTextId) ?? null;
  const selectedImage = () => doc.images.find((i) => i.id === editor.selectedImageId) ?? null;

  function removeSelected(): void {
    const ti = doc.texts.findIndex((t) => t.id === editor.selectedTextId);
    if (ti >= 0) {
      pushHistory();
      doc.texts.splice(ti, 1);
      editor.selectedTextId = null;
      renderTexts();
      dirty.value = true;
      return;
    }
    const ii = doc.images.findIndex((i) => i.id === editor.selectedImageId);
    if (ii >= 0) {
      pushHistory();
      doc.images.splice(ii, 1);
      editor.selectedImageId = null;
      renderImages();
      dirty.value = true;
    }
  }

  // ---------- 图片 ----------

  function loadImageElement(src: string): Promise<HTMLImageElement> {
    const cached = imageCache.get(src);
    if (cached) return Promise.resolve(cached);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        imageCache.set(src, img);
        resolve(img);
      };
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
  }

  /** 添加图片图层：按画布比例缩放到不超过 40% 宽 */
  async function addImage(src: string, extra: Partial<ImageItem> = {}): Promise<ImageItem> {
    const img = await loadImageElement(src);
    pushHistory();
    const maxW = doc.width * 0.4;
    const scale = Math.min(1, maxW / img.naturalWidth);
    const item: ImageItem = {
      id: `i-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      src,
      x: doc.width / 2,
      y: doc.height / 2,
      width: img.naturalWidth * scale,
      height: img.naturalHeight * scale,
      rotation: 0,
      opacity: 1,
      layerId: editor.activeLayerId || LAYER_IMAGE,
      ...extra,
    };
    doc.images.push(item);
    renderImages();
    editor.selectedImageId = item.id;
    dirty.value = true;
    return item;
  }

  function updateImage(patch: Partial<ImageItem>): void {
    const item = doc.images.find((i) => i.id === editor.selectedImageId);
    if (!item) return;
    Object.assign(item, patch);
    renderImages();
    dirty.value = true;
  }

  // ---------- 其他 ----------

  function setBackground(patch: Partial<Background>): void {
    Object.assign(doc.background, patch);
    dirty.value = true;
    notifyRender();
  }

  /**
   * 调整画布尺寸。两种模式：
   * - fit：所有内容按比例缩放，完整保留（适合换比例、改分辨率）
   * - crop：内容居中裁切，超出部分丢弃（适合裁成方形头像之类）
   * 旧内容不会被直接删除，crop 时仅视觉上裁掉，可用撤销恢复。
   */
  function resizeCanvas(
    nextW: number,
    nextH: number,
    mode: 'fit' | 'crop' = 'fit',
  ): void {
    const w = Math.max(200, Math.min(4000, Math.round(nextW)));
    const h = Math.max(200, Math.min(4000, Math.round(nextH)));
    if (w === doc.width && h === doc.height) return;

    pushHistory();

    const oldW = doc.width;
    const oldH = doc.height;

    if (mode === 'fit') {
      // 等比缩放：取较小的缩放系数，保证内容完整落在新画布内
      const sx = w / oldW;
      const sy = h / oldH;
      // 用不裁切的策略：分别缩放 x/y（可能变形）
      for (const s of doc.strokes) {
        for (let i = 0; i < s.points.length; i += 2) {
          s.points[i] *= sx;
          s.points[i + 1] *= sy;
        }
        s.width = s.width * Math.sqrt(sx * sy);
        if (s.widths) s.widths = s.widths.map((v) => v * Math.sqrt(sx * sy));
      }
      for (const t of doc.texts) {
        t.x *= sx;
        t.y *= sy;
        t.fontSize = Math.max(8, t.fontSize * Math.sqrt(sx * sy));
        if (t.letterSpacing) t.letterSpacing *= sx;
        if (t.strokeWidth) t.strokeWidth *= Math.sqrt(sx * sy);
      }
      for (const img of doc.images) {
        img.x *= sx;
        img.y *= sy;
        img.width *= sx;
        img.height *= sy;
      }
    } else {
      // 居中不缩放：只把旧画布中心对齐到新画布中心（超出即裁切）
      const dx = (w - oldW) / 2;
      const dy = (h - oldH) / 2;
      for (const s of doc.strokes) {
        for (let i = 0; i < s.points.length; i += 2) {
          s.points[i] += dx;
          s.points[i + 1] += dy;
        }
      }
      for (const t of doc.texts) {
        t.x += dx;
        t.y += dy;
      }
      for (const img of doc.images) {
        img.x += dx;
        img.y += dy;
      }
    }

    doc.width = w;
    doc.height = h;

    // 离屏画布尺寸同步
    brushCanvas.width = w;
    brushCanvas.height = h;
    textCanvas.width = w;
    textCanvas.height = h;
    imageCanvas.width = w;
    imageCanvas.height = h;

    renderAll();
    dirty.value = true;
  }

  /** 切换比例（保持长边不变） */
  function setAspect(w: number, h: number, mode: 'fit' | 'crop' = 'fit'): void {
    const longSide = Math.max(doc.width, doc.height, 1600);
    const ratio = w / h;
    let nextW: number;
    let nextH: number;
    if (ratio >= 1) {
      nextW = longSide;
      nextH = Math.round(longSide / ratio);
    } else {
      nextH = longSide;
      nextW = Math.round(longSide * ratio);
    }
    resizeCanvas(nextW, nextH, mode);
  }

  function clear(): void {
    pushHistory();
    doc.images = [];
    doc.strokes = [];
    doc.texts = [];
    editor.selectedTextId = null;
    editor.selectedImageId = null;
    renderAll();
  }

  function canvasToDataUrlAsync(
    canvas: HTMLCanvasElement,
    type = 'image/png',
    quality?: number,
  ): Promise<string> {
    return new Promise((resolve) => {
      if (typeof canvas.toBlob !== 'function') {
        resolve(canvas.toDataURL(type, quality));
        return;
      }
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(canvas.toDataURL(type, quality));
            return;
          }
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => resolve(canvas.toDataURL(type, quality));
          reader.readAsDataURL(blob);
        },
        type,
        quality,
      );
    });
  }

  function exportPng(): string {
    const out = document.createElement('canvas');
    out.width = doc.width;
    out.height = doc.height;
    compose(out);
    return out.toDataURL('image/png');
  }

  /** 异步导出 PNG（基于 canvas.toBlob），避免自动保存冻结主线程 */
  function exportPngAsync(): Promise<string> {
    const out = document.createElement('canvas');
    out.width = doc.width;
    out.height = doc.height;
    compose(out);
    return canvasToDataUrlAsync(out, 'image/png');
  }

  /**
   * 导出「透明底」图：只画内容层，不画背景。
   * 专供抽象动物园使用 —— 生物在展示板里要能透出背景。
   * 尺寸压到长边 480，减少传输体积。
   */
  function buildZooCanvas(): HTMLCanvasElement {
    const out = document.createElement('canvas');
    const maxEdge = 480;
    const scale = Math.min(1, maxEdge / Math.max(doc.width, doc.height));
    out.width = Math.round(doc.width * scale);
    out.height = Math.round(doc.height * scale);
    const ctx = out.getContext('2d')!;
    ctx.scale(scale, scale);
    // 只画图层内容，跳过 paintBackground
    drawLayers(ctx);
    return out;
  }

  function exportZooPng(): string {
    return buildZooCanvas().toDataURL('image/png');
  }

  /** 异步导出动物园透明底图 */
  function exportZooPngAsync(): Promise<string> {
    return canvasToDataUrlAsync(buildZooCanvas(), 'image/png');
  }

  function isDrawing(): boolean {
    return drawing || draggingText !== null || draggingImage !== null;
  }

  /** 按指定缩放导出（用于 2x 高清） */
  function exportAt(scale: number, type: 'image/png' | 'image/jpeg' | 'image/webp', quality = 0.92): string {
    const out = document.createElement('canvas');
    out.width = Math.round(doc.width * scale);
    out.height = Math.round(doc.height * scale);
    const ctx = out.getContext('2d')!;
    ctx.scale(scale, scale);
    paintBackground(ctx);
    drawLayers(ctx);
    return out.toDataURL(type, quality);
  }

  /** 导出指定尺寸（如社交比例），居中裁切 */
  function exportSized(width: number, height: number, type: 'image/png' | 'image/jpeg' = 'image/png'): string {
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d')!;

    // 目标比例 vs 画布比例：取覆盖式缩放后居中裁切
    const scale = Math.max(width / doc.width, height / doc.height);
    const drawW = doc.width * scale;
    const drawH = doc.height * scale;
    const dx = (width - drawW) / 2;
    const dy = (height - drawH) / 2;

    if (type === 'image/jpeg') {
      ctx.fillStyle = '#0a090d';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.save();
    ctx.translate(dx, dy);
    ctx.scale(scale, scale);
    paintBackground(ctx);
    drawLayers(ctx);
    ctx.restore();
    return out.toDataURL(type, 0.92);
  }

  function serialize(): string {
    return JSON.stringify({
      version: 2,
      width: doc.width,
      height: doc.height,
      background: doc.background,
      layers: activeLayers(),
      images: doc.images,
      strokes: doc.strokes.map((s) => ({
        tool: s.tool,
        color: s.color,
        width: s.width,
        opacity: s.opacity,
        points: s.points,
        style: s.style ?? 'pen',
        widths: s.widths,
        ...(s.style === 'stamp'
          ? {
              shape: s.shape,
              spacing: s.spacing,
              stampRotation: s.stampRotation,
              stampJitter: s.stampJitter,
              stampSizeJitter: s.stampSizeJitter,
            }
          : {}),
        layerId: s.layerId,
      })),
      texts: doc.texts,
    });
  }

  /** 从旧版本（version 1）或新版本加载 */
  function load(docJson: string): void {
    try {
      const parsed = JSON.parse(docJson) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') return;

      const background =
        parsed.background && typeof parsed.background === 'object'
          ? ({ ...defaultBackground(), ...(parsed.background as Background) } as Background)
          : defaultBackground();

      const images = Array.isArray(parsed.images)
        ? (parsed.images as ImageItem[]).map((i) => ({
            id: String(i.id),
            src: String(i.src),
            x: Number(i.x) || 0,
            y: Number(i.y) || 0,
            width: Number(i.width) || 100,
            height: Number(i.height) || 100,
            rotation: Number(i.rotation) || 0,
            opacity: Number(i.opacity) || 1,
            layerId: typeof i.layerId === 'string' ? i.layerId : LAYER_IMAGE,
          }))
        : [];

      const strokes = Array.isArray(parsed.strokes)
        ? (parsed.strokes as Stroke[]).map((s) => ({
            tool: (s.tool === 'eraser' ? 'eraser' : 'brush') as 'brush' | 'eraser',
            color: String(s.color ?? '#f2efe8'),
            width: Number(s.width) || 8,
            opacity: Number(s.opacity) || 1,
            points: Array.isArray(s.points) ? s.points.map(Number) : [],
            style: (s.style ?? 'pen') as BrushStyle,
            widths: Array.isArray(s.widths) ? s.widths.map(Number) : undefined,
            ...(s.style === 'stamp'
              ? {
                  shape: (typeof s.shape === 'string' ? s.shape : 'circle') as StampShape,
                  spacing: Number.isFinite(Number(s.spacing)) ? Number(s.spacing) : undefined,
                  stampRotation: Number.isFinite(Number(s.stampRotation))
                    ? Number(s.stampRotation)
                    : undefined,
                  stampJitter: Number.isFinite(Number(s.stampJitter))
                    ? Number(s.stampJitter)
                    : undefined,
                  stampSizeJitter: Number.isFinite(Number(s.stampSizeJitter))
                    ? Number(s.stampSizeJitter)
                    : undefined,
                }
              : {}),
            layerId: typeof s.layerId === 'string' ? s.layerId : LAYER_STROKE,
          }))
        : [];

      const texts = Array.isArray(parsed.texts)
        ? (parsed.texts as TextItem[]).map((t) => ({
            id: String(t.id ?? `t-${Math.random().toString(36).slice(2, 8)}`),
            text: String(t.text ?? ''),
            x: Number(t.x) || 0,
            y: Number(t.y) || 0,
            fontSize: Number(t.fontSize) || 96,
            color: String(t.color ?? '#f2efe8'),
            fontFamily: String(t.fontFamily ?? FONT_OPTIONS[0].value),
            rotation: Number(t.rotation) || 0,
            weight: Number(t.weight) || 800,
            letterSpacing: Number(t.letterSpacing) || 0,
            lineHeight: Number(t.lineHeight) || 1.4,
            strokeWidth: Number(t.strokeWidth) || 0,
            strokeColor: String(t.strokeColor ?? '#0a090d'),
            shadow: t.shadow !== false,
            align: (t.align ?? 'center') as 'left' | 'center' | 'right',
            layerId: typeof t.layerId === 'string' ? t.layerId : LAYER_TEXT,
          }))
        : [];

      // 尺寸：旧作品没有该字段时按默认 1600×1000
      const width = Number(parsed.width);
      const height = Number(parsed.height);
      doc.width = Number.isFinite(width) && width >= 200 && width <= 4000 ? Math.round(width) : CANVAS_W;
      doc.height = Number.isFinite(height) && height >= 200 && height <= 4000 ? Math.round(height) : CANVAS_H;

      brushCanvas.width = doc.width;
      brushCanvas.height = doc.height;
      textCanvas.width = doc.width;
      textCanvas.height = doc.height;
      imageCanvas.width = doc.width;
      imageCanvas.height = doc.height;

      doc.background = background;
      doc.images = images;
      doc.strokes = strokes;
      doc.texts = texts;

      // 图层：旧作品没有该字段时用默认三层
      const rawLayers = Array.isArray(parsed.layers) ? (parsed.layers as LayerMeta[]) : null;
      doc.layers =
        rawLayers && rawLayers.length > 0
          ? rawLayers
              .filter((l) => l && typeof l.id === 'string')
              .map((l) => ({
                id: String(l.id),
                name: String(l.name ?? '图层').slice(0, 30),
                visible: l.visible !== false,
                locked: Boolean(l.locked),
              }))
          : defaultLayers();

      // 预加载图片
      for (const image of images) {
        void loadImageElement(image.src).then(() => renderImages()).catch(() => undefined);
      }

      history.value = [];
      future.value = [];
      renderAll();
    } catch {
      // 忽略非法数据，保持当前画面
    }
  }

  function markSaved(): void {
    dirty.value = false;
  }

  const listeners: Array<() => void> = [];
  function onCleanup(fn: () => void): void {
    listeners.push(fn);
  }
  onBeforeUnmount(() => {
    listeners.forEach((fn) => fn());
  });

  return {
    doc,
    editor,
    brushCanvas,
    textCanvas,
    imageCanvas,
    history,
    future,
    dirty,
    pointerDown,
    pointerMove,
    pointerUp,
    addText,
    updateSelected,
    removeSelected,
    selectedText,
    selectedImage,
    hitTestText,
    addImage,
    updateImage,
    setBackground,
    resizeCanvas,
    setAspect,
    // 图层
    activeLayers,
    toggleLayerVisible,
    moveLayer,
    assignSelectedToLayer,
    addLayer,
    removeLayer,
    paintLayersBelowText,
    paintTextLayer,
    clear,
    undo,
    redo,
    exportPng,
    exportPngAsync,
    exportZooPng,
    exportZooPngAsync,
    exportAt,
    exportSized,
    isDrawing,
    onRenderDirty,
    serialize,
    load,
    markSaved,
    renderAll,
    paintBackground,
    toLogical,
    onCleanup,
  };
}
