<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  useCanvasEditor,
  FONT_OPTIONS,
  BRUSH_OPTIONS,
  STAMP_SHAPES,
  BACKGROUND_OPTIONS,
  CANVAS_PRESETS,
} from '@/composables/useCanvasEditor';
import { api, HttpError } from '@/api/client';
import { authState } from '@/state/auth';
import { toast } from '@/ui/toast';
import { vRangeFill } from '@/ui/rangeFill';
import AppIcon from '@/components/AppIcon.vue';
import ThemeToggle from '@/components/ThemeToggle.vue';

const router = useRouter();
const route = useRoute();
const editor = useCanvasEditor();

/** ?id=123 → 编辑已有作品；否则新建 */
const editingId = computed(() => {
  const raw = route.query.id;
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
});

const brushEl = ref<HTMLCanvasElement | null>(null);
const textEl = ref<HTMLCanvasElement | null>(null);
const stageEl = ref<HTMLElement | null>(null);
const viewportEl = ref<HTMLElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);

// 视口固定，只缩放内部画布：pan 为画布相对视口中心的平移
const zoom = ref(1);
const pan = reactive({ x: 0, y: 0 });
const isPanning = ref(false);
const spaceHeld = ref(false);
let panStart = { x: 0, y: 0, panX: 0, panY: 0 };

let pinchStart = 0;
let pinchZoom = 1;
let pinchMidX = 0;
let pinchMidY = 0;

const artworkId = ref<number | null>(null);
const title = ref('未命名作品');
const saving = ref(false);
const lastSavedAt = ref<number | null>(null);
let saveTimer: ReturnType<typeof setInterval> | null = null;
let deferredAutoSave = false;
let rafId = 0;
let paintScheduled = false;
let cachedCanvasRect: DOMRect | null = null;

// 面板分页
// 移动端属性抽屉
const mobilePanelOpen = ref(false);
// 移动端更多操作菜单
const mobileMenuOpen = ref(false);

function openMobilePanel(): void {
  mobilePanelOpen.value = true;
}
function closeMobilePanel(): void {
  mobilePanelOpen.value = false;
}

const panelTab = ref<'paint' | 'text' | 'image' | 'bg' | 'canvas' | 'layers'>('paint');

// ---------- 图层 ----------
const selectedLabel = computed(() => {
  if (editor.editor.selectedTextId) {
    const t = editor.doc.texts.find((x) => x.id === editor.editor.selectedTextId);
    return t ? `文字「${t.text.slice(0, 12)}」` : '未选中';
  }
  if (editor.editor.selectedImageId) {
    return '图片';
  }
  return '未选中（用「移动」工具点击画布上的文字或图片）';
});

function layerItemCount(layerId: string): number {
  const images = editor.doc.images.filter((i) => (i.layerId || 'layer-image') === layerId).length;
  const strokes = editor.doc.strokes.filter((s) => (s.layerId || 'layer-stroke') === layerId).length;
  const texts = editor.doc.texts.filter((t) => (t.layerId || 'layer-text') === layerId).length;
  return images + strokes + texts;
}

function addNewLayer(): void {
  const layer = editor.addLayer('');
  editor.editor.activeLayerId = layer.id;
  toast(`已新建 ${layer.name}`);
}

// ---------- 画布尺寸 ----------
const resizeMode = ref<'fit' | 'crop'>('fit');
const customW = ref(1600);
const customH = ref(1000);

function syncCustomSize(): void {
  customW.value = editor.doc.width;
  customH.value = editor.doc.height;
}

function applyPreset(w: number, h: number): void {
  editor.setAspect(w, h, resizeMode.value);
  syncCustomSize();
  toast(`画布已调整为 ${editor.doc.width} × ${editor.doc.height}`);
}

function applyCustom(): void {
  const w = Math.round(Number(customW.value));
  const h = Math.round(Number(customH.value));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 200 || h < 200 || w > 4000 || h > 4000) {
    toast('尺寸需在 200–4000 之间');
    return;
  }
  editor.resizeCanvas(w, h, resizeMode.value);
  syncCustomSize();
  toast(`画布已调整为 ${w} × ${h}`);
}

/**
 * 画布在 100% 时的基准尺寸：视口可用区域内等比缩放后的「适应窗口」大小。
 * 依赖 viewportTick，窗口或容器尺寸变化时重新计算。
 */
const viewportTick = ref(0);
/** 视口左右/上下内边距之和（各 18px） */
const VIEW_PADDING = 36;

const canvasFitWidth = computed(() => {
  void viewportTick.value;
  const ratio = editor.doc.width / editor.doc.height;
  const vp = viewportEl.value;
  const availW = Math.max(160, (vp?.clientWidth ?? window.innerWidth - 380) - VIEW_PADDING);
  const availH = Math.max(160, (vp?.clientHeight ?? window.innerHeight - 120) - VIEW_PADDING);
  return Math.min(availW, availH * ratio);
});

const canvasFitHeight = computed(() => {
  const ratio = editor.doc.width / editor.doc.height;
  return canvasFitWidth.value / ratio;
});

/** 把平移量限制在「放大后超出视口的部分」以内，保证画布不会被拖出视野 */
function clampPan(): void {
  const vp = viewportEl.value;
  if (!vp) {
    pan.x = 0;
    pan.y = 0;
    return;
  }
  const availW = Math.max(0, vp.clientWidth - VIEW_PADDING);
  const availH = Math.max(0, vp.clientHeight - VIEW_PADDING);
  const maxX = Math.max(0, (canvasFitWidth.value * zoom.value - availW) / 2);
  const maxY = Math.max(0, (canvasFitHeight.value * zoom.value - availH) / 2);
  pan.x = Math.min(maxX, Math.max(-maxX, pan.x));
  pan.y = Math.min(maxY, Math.max(-maxY, pan.y));
}

function setZoom(next: number): void {
  const clamped = Math.min(3, Math.max(0.4, next));
  const prev = zoom.value;
  if (clamped === prev) return;
  // 以视口中心为锚点缩放：平移量按比例伸缩，画面中心保持稳定
  const k = clamped / prev;
  pan.x *= k;
  pan.y *= k;
  zoom.value = clamped;
  clampPan();
}

/** 以某个屏幕点为锚点缩放（滚轮在指针处缩放，类似 PS） */
function zoomAt(next: number, clientX: number, clientY: number): void {
  const clamped = Math.min(3, Math.max(0.4, next));
  const prev = zoom.value;
  if (clamped === prev) return;
  const vp = viewportEl.value;
  if (vp) {
    const rect = vp.getBoundingClientRect();
    const cx = clientX - (rect.left + rect.width / 2);
    const cy = clientY - (rect.top + rect.height / 2);
    const k = clamped / prev;
    pan.x = cx - (cx - pan.x) * k;
    pan.y = cy - (cy - pan.y) * k;
  }
  zoom.value = clamped;
  clampPan();
}
function zoomIn(): void {
  setZoom(zoom.value + 0.15);
}
function zoomOut(): void {
  setZoom(zoom.value - 0.15);
}
function onZoomInput(event: Event): void {
  setZoom(Number((event.target as HTMLInputElement).value));
}
/** 适应窗口：回到 100% 并居中 */
function resetView(): void {
  zoom.value = 1;
  pan.x = 0;
  pan.y = 0;
}

// ---------- 画布平移（空格 + 拖动 / 中键 / 滚轮 / 双指） ----------
function onViewportPointerDown(event: PointerEvent): void {
  if (event.button !== 1 && !spaceHeld.value) return;
  event.preventDefault();
  isPanning.value = true;
  panStart = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  cursor.visible = false;
}

function onViewportPointerMove(event: PointerEvent): void {
  if (!isPanning.value) return;
  pan.x = panStart.panX + (event.clientX - panStart.x);
  pan.y = panStart.panY + (event.clientY - panStart.y);
  clampPan();
}

function onViewportPointerUp(event: PointerEvent): void {
  if (!isPanning.value) return;
  isPanning.value = false;
  const el = event.currentTarget as HTMLElement;
  if (el.hasPointerCapture?.(event.pointerId)) el.releasePointerCapture(event.pointerId);
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.code !== 'Space' || spaceHeld.value || isTypingTarget(event.target)) return;
  spaceHeld.value = true;
  cursor.visible = false;
  event.preventDefault();
}
function onKeyUp(event: KeyboardEvent): void {
  if (event.code === 'Space') spaceHeld.value = false;
}
function onWindowBlur(): void {
  spaceHeld.value = false;
  isPanning.value = false;
}

function invalidateCanvasRect(): void {
  cachedCanvasRect = null;
}

function getCanvasRect(canvas: HTMLCanvasElement): DOMRect {
  if (!cachedCanvasRect) {
    cachedCanvasRect = canvas.getBoundingClientRect();
  }
  return cachedCanvasRect;
}

function onResize(): void {
  invalidateCanvasRect();
  viewportTick.value += 1;
  // 视口尺寸变化后重新裁剪平移范围
  requestAnimationFrame(() => {
    clampPan();
    invalidateCanvasRect();
  });
}
onMounted(() => {
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  // 首帧完成布局后再按视口真实尺寸计算一次画布基准尺寸
  requestAnimationFrame(() => {
    viewportTick.value += 1;
    clampPan();
  });
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('blur', onWindowBlur);
});

// 文档尺寸、缩放或平移变化后，重新约束平移并刷新缓存的画布矩形
watch([canvasFitWidth, zoom, () => pan.x, () => pan.y], () => {
  invalidateCanvasRect();
  void nextTick(clampPan);
});

// ---------- 笔触大小提示圈 ----------

/** 跟随指针的圆圈：直径 = 当前笔触在画布上的实际显示大小 */
const cursor = reactive({ visible: false, x: 0, y: 0, size: 0 });

/** 当前笔触实际直径（逻辑像素），与绘制逻辑保持一致 */
const strokeDiameter = computed(() => {
  const w = editor.editor.width;
  if (editor.editor.tool === 'eraser') return Math.max(w * 2.2, 16);
  if (editor.editor.brushStyle === 'highlighter') return w * 2.2;
  if (editor.editor.brushStyle === 'marker') return w * 1.6;
  // 方笔与形状笔：宽度就是笔迹/图章的外接尺寸
  return w;
});

/** 画布逻辑像素 → 屏幕像素（未算 zoom，zoom 由外层 transform 负责） */
const canvasDisplayScale = computed(() => {
  void viewportTick.value;
  void editor.doc.width;
  const el = brushEl.value;
  if (!el || !el.clientWidth) return 1;
  return el.clientWidth / editor.doc.width;
});

/** 属性面板里的粗细预览，最多 56px，避免撑破面板 */
const previewDiameter = computed(() =>
  Math.min(56, Math.max(2, strokeDiameter.value * canvasDisplayScale.value * zoom.value)),
);

let cursorScale = 1;

function updateBrushCursor(event: PointerEvent): void {
  // 平移模式下不显示笔触圈
  if (spaceHeld.value || isPanning.value) {
    cursor.visible = false;
    return;
  }
  const tool = editor.editor.tool;
  if (tool !== 'brush' && tool !== 'eraser') {
    cursor.visible = false;
    return;
  }
  const canvas = event.currentTarget as HTMLCanvasElement;
  const rect = getCanvasRect(canvas);
  // 画布外层有 scale(zoom)，这里换算回未缩放的局部坐标
  const layoutW = rect.width / zoom.value;
  const layoutH = rect.height / zoom.value;
  const x = (event.clientX - rect.left) / zoom.value;
  const y = (event.clientY - rect.top) / zoom.value;
  if (x < 0 || y < 0 || x > layoutW || y > layoutH) {
    cursor.visible = false;
    return;
  }
  cursorScale = layoutW / editor.doc.width;
  cursor.size = Math.max(2, strokeDiameter.value * cursorScale);
  cursor.x = x;
  cursor.y = y;
  cursor.visible = true;
}

function onCanvasPointerEnter(event: PointerEvent): void {
  cachedCanvasRect = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  updateBrushCursor(event);
}

function hideBrushCursor(): void {
  cursor.visible = false;
}

// 调粗细时，指针即使没动，圆圈也要立刻跟着变
watch(strokeDiameter, (diameter) => {
  if (cursor.visible) cursor.size = Math.max(2, diameter * cursorScale);
});

watch(
  () => editor.editor.tool,
  (tool) => {
    if (tool !== 'brush' && tool !== 'eraser') cursor.visible = false;
  },
);

// 导出弹窗
const showExport = ref(false);
const exportFormat = ref<'image/png' | 'image/jpeg' | 'image/webp'>('image/png');
const exportScale = ref(1);
const exportPreset = ref<'original' | '2x' | 'social' | 'story'>('original');

const statusText = computed(() => {
  if (saving.value) return '保存中…';
  if (lastSavedAt.value) {
    return '已保存 ' + new Date(lastSavedAt.value).toLocaleTimeString('zh-CN', { hour12: false });
  }
  return editor.dirty.value ? '未保存' : '已同步';
});

const toolList = [
  { key: 'brush', label: '画笔', ico: 'pen' },
  { key: 'eraser', label: '橡皮', ico: 'eraser' },
  { key: 'text', label: '文字', ico: 'type' },
  { key: 'image', label: '图片', ico: 'image' },
  { key: 'move', label: '移动', ico: 'move' },
] as const;

function syncCanvases(): void {
  const brush = brushEl.value;
  const text = textEl.value;
  if (!brush || !text) return;

  const brushCtx = brush.getContext('2d')!;
  const textCtx = text.getContext('2d')!;

  const paintOnce = () => {
    paintScheduled = false;
    rafId = 0;
    const w = editor.doc.width;
    const h = editor.doc.height;

    if (brush.width !== w || brush.height !== h) {
      brush.width = w;
      brush.height = h;
      invalidateCanvasRect();
    }
    if (text.width !== w || text.height !== h) {
      text.width = w;
      text.height = h;
    }

    // 底层画布：背景 + 除文字层外的所有图层（按需单帧合成，静止时 0 RAF 空转）
    editor.paintBackground(brushCtx);
    editor.paintLayersBelowText(brushCtx);

    // 顶层画布：复用离屏 textCanvas
    textCtx.clearRect(0, 0, w, h);
    editor.paintTextLayer(textCtx);
  };

  const schedulePaint = () => {
    if (paintScheduled) return;
    paintScheduled = true;
    rafId = requestAnimationFrame(paintOnce);
  };

  const unsub = editor.onRenderDirty(schedulePaint);
  editor.renderAll();
  paintOnce();
  editor.onCleanup(() => {
    unsub();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    paintScheduled = false;
  });
}

function onPointerDown(event: PointerEvent): void {
  // 空格/中键用于平移画布，不进入绘制
  if (spaceHeld.value || event.button === 1) return;
  updateBrushCursor(event);
  const canvas = event.currentTarget as HTMLCanvasElement;
  canvas.setPointerCapture(event.pointerId);
  editor.pointerDown(event.clientX, event.clientY, canvas);
}

function onPointerMove(event: PointerEvent): void {
  updateBrushCursor(event);
  editor.pointerMove(event.clientX, event.clientY, event.currentTarget as HTMLCanvasElement);
}

function onPointerUp(): void {
  editor.pointerUp();
  if (deferredAutoSave && !editor.isDrawing()) {
    deferredAutoSave = false;
    if (editor.dirty.value && authState.user) void saveDraft(true);
  }
}

/** 文字层上的指针事件：主要负责选中与拖拽 */
function onTextPointerDown(event: PointerEvent): void {
  if (spaceHeld.value || event.button === 1) return;
  updateBrushCursor(event);
  const canvas = event.currentTarget as HTMLCanvasElement;
  canvas.setPointerCapture(event.pointerId);
  editor.pointerDown(event.clientX, event.clientY, canvas);
}

function onTextPointerMove(event: PointerEvent): void {
  updateBrushCursor(event);
  editor.pointerMove(event.clientX, event.clientY, event.currentTarget as HTMLCanvasElement);
}

function onCanvasClick(event: MouseEvent): void {
  if (editor.editor.tool !== 'text') return;
  const canvas = event.currentTarget as HTMLCanvasElement;
  const p = editor.toLogical(event.clientX, event.clientY, canvas);
  const value = window.prompt('输入文字（可用回车换行）：', '艺术');
  if (!value) return;
  editor.addText(value.slice(0, 200), p.x, p.y);
  toast('已插入文字，「移动」可拖拽');
}

// 双指缩放 + 双指平移
function onTouchStart(event: TouchEvent): void {
  if (event.touches.length === 2) {
    const [a, b] = [event.touches[0], event.touches[1]];
    pinchStart = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    pinchZoom = zoom.value;
    pinchMidX = (a.clientX + b.clientX) / 2;
    pinchMidY = (a.clientY + b.clientY) / 2;
  }
}

function onTouchMove(event: TouchEvent): void {
  if (event.touches.length !== 2 || !pinchStart) return;
  const [a, b] = [event.touches[0], event.touches[1]];
  const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const midX = (a.clientX + b.clientX) / 2;
  const midY = (a.clientY + b.clientY) / 2;
  setZoom((pinchZoom * distance) / pinchStart);
  // setZoom 已按比例伸缩平移量，这里再叠加双指中点自上次移动以来的位移
  pan.x += midX - pinchMidX;
  pan.y += midY - pinchMidY;
  pinchMidX = midX;
  pinchMidY = midY;
  clampPan();
  event.preventDefault();
}

function onTouchEnd(): void {
  pinchStart = 0;
}

function onWheel(event: WheelEvent): void {
  // 滚轮直接缩放（以指针为锚点，类似在线 PS）；
  // Shift + 滚轮在放大后用于平移，方便触控板用户。
  if (event.shiftKey) {
    if (zoom.value <= 1) return;
    event.preventDefault();
    pan.x -= event.deltaX || event.deltaY;
    clampPan();
    return;
  }
  event.preventDefault();
  // deltaMode: 0=像素 1=行 2=页，行模式下换算成更小的步进
  const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
  zoomAt(zoom.value * Math.exp(-delta * 0.0015), event.clientX, event.clientY);
}

// 图片上传
function pickImage(): void {
  fileInput.value?.click();
}

async function onFilePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    toast('请选择图片文件');
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    toast('图片不能超过 8MB');
    return;
  }

  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = String(reader.result ?? '');
    try {
      // 先上传，拿到可持久化的地址；失败则退回内联 dataURL
      const res = await api.uploadAsset(dataUrl);
      const url = `https://and888.cn${res.asset.url}`.replace(location.origin, '');
      await editor.addImage(res.asset.url, {
        width: res.asset.width * 0.4,
        height: res.asset.height * 0.4,
      });
      toast('图片已插入，用「移动」可拖拽');
      void url;
    } catch (err) {
      toast(err instanceof HttpError ? err.message : '上传失败');
    }
  };
  reader.readAsDataURL(file);
}

// 保存（异步 toBlob 编码，避免自动保存冻结主线程）
async function saveDraft(silent = false): Promise<number | null> {
  if (saving.value) return artworkId.value;
  saving.value = true;
  try {
    const [image_base64, zoo_image_base64] = await Promise.all([
      editor.exportPngAsync(),
      editor.exportZooPngAsync(),
    ]);
    const payload = {
      title: title.value.trim() || '未命名作品',
      canvas_json: editor.serialize(),
      image_base64,
      // 透明底图专供抽象动物园；编辑后重新保存会一并更新
      zoo_image_base64,
    };
    if (artworkId.value == null) {
      const res = await api.createArtwork(payload);
      artworkId.value = res.id;
    } else {
      await api.updateArtwork(artworkId.value, payload);
    }
    lastSavedAt.value = Date.now();
    editor.markSaved();
    if (!silent) toast('草稿已保存');
    return artworkId.value;
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '保存失败');
    return null;
  } finally {
    saving.value = false;
  }
}

async function publish(): Promise<void> {
  const id = await saveDraft(true);
  if (id == null) return;
  try {
    await api.publishArtwork(id);
    toast('作品已发布');
    void router.push(`/artwork/${id}`);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '发布失败');
  }
}

function doExport(): void {
  let dataUrl: string;
  if (exportPreset.value === 'original') {
    dataUrl = editor.exportAt(exportScale.value, exportFormat.value, 0.92);
  } else if (exportPreset.value === '2x') {
    dataUrl = editor.exportAt(2, exportFormat.value, 0.92);
  } else if (exportPreset.value === 'social') {
    dataUrl = editor.exportSized(1200, 1500, exportFormat.value === 'image/png' ? 'image/png' : 'image/jpeg');
  } else {
    dataUrl = editor.exportSized(1080, 1920, exportFormat.value === 'image/png' ? 'image/png' : 'image/jpeg');
  }

  const ext = exportFormat.value === 'image/png' ? 'png' : exportFormat.value === 'image/jpeg' ? 'jpg' : 'webp';
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `and888-${Date.now()}.${ext}`;
  a.click();
  showExport.value = false;
  toast('已导出');
}

function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (!editor.dirty.value) return;
  event.preventDefault();
  event.returnValue = '';
}

// 选中文字/图片的实时联动
const selText = computed(() => editor.selectedText());
const selImage = computed(() => editor.selectedImage());

watch(
  () => editor.editor.selectedTextId,
  (id) => {
    const item = editor.doc.texts.find((t) => t.id === id);
    if (!item) return;
    editor.editor.fontSize = item.fontSize;
    editor.editor.color = item.color;
    editor.editor.fontFamily = item.fontFamily;
    editor.editor.letterSpacing = item.letterSpacing ?? 0;
    editor.editor.lineHeight = item.lineHeight ?? 1.4;
    editor.editor.strokeWidth = item.strokeWidth ?? 0;
    editor.editor.rotationDeg = Math.round((item.rotation * 180) / Math.PI);
    editor.editor.align = item.align ?? 'center';
    editor.editor.shadow = item.shadow !== false;
  },
);

/** 编辑已有作品：拉详情，回填标题与画布 */
async function loadExisting(id: number): Promise<void> {
  try {
    const res = await api.artworkDetail(id);
    const art = res.artwork;
    if (!art.is_owner) {
      toast('只能编辑自己的作品');
      void router.replace('/studio');
      return;
    }
    artworkId.value = art.id;
    title.value = art.title;
    if (art.canvas_json) {
      editor.load(JSON.stringify(art.canvas_json));
    }
    editor.markSaved();
    lastSavedAt.value = art.updated_at;
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '加载作品失败');
    void router.replace('/studio');
  }
}

onMounted(async () => {
  syncCanvases();
  if (editingId.value) {
    await loadExisting(editingId.value);
  }
  syncCustomSize();
  saveTimer = setInterval(() => {
    if (!editor.dirty.value || !authState.user) return;
    // 落笔绘制中顺延至 pointerUp 后执行，避免打断连贯手绘
    if (editor.isDrawing()) {
      deferredAutoSave = true;
      return;
    }
    void saveDraft(true);
  }, 30_000);
  window.addEventListener('beforeunload', handleBeforeUnload);
});

onBeforeUnmount(() => {
  if (saveTimer) clearInterval(saveTimer);
  window.removeEventListener('beforeunload', handleBeforeUnload);
  if (editor.dirty.value) void saveDraft(true);
});

watch(title, () => {
  editor.dirty.value = true;
});
</script>

<template>
  <div class="studio">
    <!-- 顶栏 -->
    <div class="studio-bar">
      <button class="back-btn" title="返回" @click="router.push('/')"><AppIcon name="arrow-left" :size="16" /></button>
      <div class="brand-mini">
        <span class="mark"></span><span class="main">AND888</span>
      </div>
      <span class="sep">/</span>
      <input v-model="title" class="title-input" maxlength="60" placeholder="作品标题" />
      <span class="save-state" :class="{ dirty: editor.dirty.value }">{{ statusText }}</span>
      <span class="spacer"></span>

      <button class="btn btn-sm hide-sm" @click="editor.undo()">撤销</button>
      <button class="btn btn-sm hide-sm" @click="editor.redo()">重做</button>
      <label class="toggle hide-sm" title="显示参考线">
        <input v-model="editor.editor.showGuides" type="checkbox" />参考线
      </label>
      <button class="btn btn-sm hide-sm" :disabled="saving" @click="saveDraft(false)">保存</button>
      <button class="btn btn-sm hide-sm" @click="showExport = true">导出</button>
      <ThemeToggle />

      <!-- 移动端：更多操作 -->
      <button class="btn btn-sm show-sm" title="更多" @click="mobileMenuOpen = true">
        <AppIcon name="menu" :size="16" />
      </button>

      <button class="btn btn-sm btn-primary" :disabled="saving" @click="publish">发布</button>
    </div>

    <!-- 移动端更多操作菜单 -->
    <div v-if="mobileMenuOpen" class="modal-mask" @click.self="mobileMenuOpen = false">
      <div class="modal-card">
        <h3>更多操作</h3>
        <div class="mobile-menu">
          <button class="menu-item" @click="editor.undo(); mobileMenuOpen = false"><AppIcon name="undo" :size="16" />撤销</button>
          <button class="menu-item" @click="editor.redo(); mobileMenuOpen = false"><AppIcon name="redo" :size="16" />重做</button>
          <button class="menu-item" @click="saveDraft(false); mobileMenuOpen = false"><AppIcon name="save" :size="16" />保存草稿</button>
          <button class="menu-item" @click="showExport = true; mobileMenuOpen = false"><AppIcon name="download" :size="16" />导出图片</button>
          <button class="menu-item" @click="editor.editor.showGuides = !editor.editor.showGuides; mobileMenuOpen = false">
            <AppIcon name="grid" :size="16" />参考线 {{ editor.editor.showGuides ? '开' : '关' }}
          </button>
          <button class="menu-item danger" @click="editor.clear(); mobileMenuOpen = false"><AppIcon name="trash" :size="16" />清空画布</button>
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="mobileMenuOpen = false">关闭</button>
        </div>
      </div>
    </div>

    <div class="studio-body">
      <!-- 左工具栏 -->
      <aside class="toolrail">
        <button
          v-for="tool in toolList"
          :key="tool.key"
          class="tool"
          :class="{ on: editor.editor.tool === tool.key }"
          @click="editor.editor.tool = tool.key; tool.key === 'image' ? pickImage() : null"
        >
          <AppIcon :name="tool.ico" :size="17" />{{ tool.label }}
        </button>
        <div class="divider"></div>
        <button class="tool" title="清空" @click="editor.clear()"><AppIcon name="trash" :size="17" />清空</button>
        <!-- 仅移动端显示：打开属性抽屉 -->
        <button class="tool tool-settings" title="设置" @click="openMobilePanel">
          <AppIcon name="settings" :size="17" />设置
        </button>
      </aside>

      <!-- 画布：视口固定，内部画布缩放 + 平移 -->
      <section ref="stageEl" class="stage-area">
        <div
          ref="viewportEl"
          class="canvas-viewport"
          :class="{ pannable: zoom > 1 || spaceHeld, panning: isPanning, space: spaceHeld }"
          @wheel="onWheel"
          @pointerdown="onViewportPointerDown"
          @pointermove="onViewportPointerMove"
          @pointerup="onViewportPointerUp"
          @pointercancel="onViewportPointerUp"
        >
          <div class="canvas-pan" :style="{ transform: `translate(${pan.x}px, ${pan.y}px)` }">
            <div
              class="canvas-shell"
              :style="{
                width: `${canvasFitWidth}px`,
                aspectRatio: `${editor.doc.width} / ${editor.doc.height}`,
                transform: `scale(${zoom})`,
              }"
            >
              <canvas
                ref="brushEl"
                class="layer"
                @pointerenter="onCanvasPointerEnter"
                @pointerdown="onPointerDown"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointerleave="hideBrushCursor"
                @pointercancel="onPointerUp"
                @touchstart="onTouchStart"
                @touchmove="onTouchMove"
                @touchend="onTouchEnd"
              ></canvas>
              <canvas
                ref="textEl"
                class="layer text-layer"
                :class="{
                  active: editor.editor.tool === 'text' || editor.editor.tool === 'move',
                  moving: editor.editor.tool === 'move',
                }"
                @pointerenter="onCanvasPointerEnter"
                @pointerdown="onTextPointerDown"
                @pointermove="onTextPointerMove"
                @pointerup="onPointerUp"
                @pointerleave="hideBrushCursor"
                @pointercancel="onPointerUp"
                @click="onCanvasClick"
              ></canvas>
              <!-- 参考线覆盖层 -->
              <div v-if="editor.editor.showGuides" class="guides">
                <span class="g v" style="left: 33.333%"></span>
                <span class="g v" style="left: 66.666%"></span>
                <span class="g h" style="top: 33.333%"></span>
                <span class="g h" style="top: 66.666%"></span>
                <span class="g v center"></span>
                <span class="g h center-h"></span>
              </div>
              <!-- 笔触大小提示圈（transform: translate3d 合成器定位） -->
              <span
                v-if="cursor.visible"
                class="brush-cursor"
                :class="{
                  eraser: editor.editor.tool === 'eraser',
                  square: editor.editor.tool !== 'eraser' && editor.editor.brushStyle === 'square',
                }"
                :style="{
                  transform: `translate3d(${(cursor.x - cursor.size / 2).toFixed(1)}px, ${(cursor.y - cursor.size / 2).toFixed(1)}px, 0)`,
                  width: `${cursor.size}px`,
                  height: `${cursor.size}px`,
                }"
              ></span>
            </div>
          </div>
          <div class="pan-hint">滚轮缩放 · 空格 + 拖动平移</div>
        </div>
      </section>

      <!-- 右侧面板（桌面固定栏 / 移动端底部抽屉） -->
      <div
        v-if="mobilePanelOpen"
        class="panel-backdrop"
        @click="closeMobilePanel"
      ></div>

      <aside class="panel" :class="{ 'mobile-open': mobilePanelOpen }">
        <div class="panel-mobile-head">
          <span>属性面板</span>
          <button class="panel-close" @click="closeMobilePanel"><AppIcon name="close" :size="14" /></button>
        </div>
        <div class="tabs">
          <button :class="{ on: panelTab === 'paint' }" @click="panelTab = 'paint'">画笔</button>
          <button :class="{ on: panelTab === 'text' }" @click="panelTab = 'text'">文字</button>
          <button :class="{ on: panelTab === 'image' }" @click="panelTab = 'image'">图片</button>
          <button :class="{ on: panelTab === 'bg' }" @click="panelTab = 'bg'">背景</button>
          <button :class="{ on: panelTab === 'canvas' }" @click="panelTab = 'canvas'">画布</button>
          <button :class="{ on: panelTab === 'layers' }" @click="panelTab = 'layers'">图层</button>
        </div>

        <!-- 画笔 -->
        <template v-if="panelTab === 'paint'">
          <div>
            <div class="field-label"><span>画笔样式</span></div>
            <div class="brush-grid">
              <button
                v-for="b in BRUSH_OPTIONS"
                :key="b.key"
                class="brush-btn"
                :class="{ on: editor.editor.brushStyle === b.key }"
                :title="b.hint"
                @click="editor.editor.brushStyle = b.key"
              >
                {{ b.label }}
              </button>
            </div>
          </div>

          <!-- 形状笔：内置图章形状与参数 -->
          <template v-if="editor.editor.brushStyle === 'stamp'">
            <div>
              <div class="field-label"><span>形状</span></div>
              <div class="shape-grid">
                <button
                  v-for="s in STAMP_SHAPES"
                  :key="s.key"
                  class="shape-btn"
                  :class="{ on: editor.editor.stampShape === s.key }"
                  @click="editor.editor.stampShape = s.key"
                >
                  {{ s.label }}
                </button>
              </div>
            </div>

            <div>
              <div class="field-label"><span>间距</span><span class="val">{{ editor.editor.stampSpacing.toFixed(2) }}×</span></div>
              <input v-range-fill v-model.number="editor.editor.stampSpacing" type="range" min="0.05" max="2.5" step="0.05" />
            </div>

            <div>
              <div class="field-label"><span>旋转</span><span class="val">{{ Math.round(editor.editor.stampRotation) }}°</span></div>
              <input v-range-fill v-model.number="editor.editor.stampRotation" type="range" min="0" max="360" step="1" />
            </div>

            <div>
              <div class="field-label"><span>随机角度</span><span class="val">±{{ Math.round(editor.editor.stampJitter) }}°</span></div>
              <input v-range-fill v-model.number="editor.editor.stampJitter" type="range" min="0" max="180" step="1" />
            </div>

            <div>
              <div class="field-label"><span>随机大小</span><span class="val">±{{ Math.round(editor.editor.stampSizeJitter * 100) }}%</span></div>
              <input v-range-fill v-model.number="editor.editor.stampSizeJitter" type="range" min="0" max="0.6" step="0.01" />
            </div>
          </template>

          <div>
            <div class="field-label"><span>颜色</span><span class="val">{{ editor.editor.color.toUpperCase() }}</span></div>
            <input v-model="editor.editor.color" type="color" class="color-input" />
            <div class="swatches">
              <button
                v-for="c in ['#e8734a', '#d8b06a', '#7c5cff', '#2f8f7a', '#f2efe8', '#ff5c8a', '#4dc98a', '#e05c5c']"
                :key="c"
                class="sw"
                :class="{ on: editor.editor.color === c }"
                :style="{ background: c }"
                @click="editor.editor.color = c"
              ></button>
            </div>
          </div>

          <div>
            <div class="field-label"><span>笔触</span><span class="val">{{ editor.editor.width }} px</span></div>
            <input v-range-fill v-model.number="editor.editor.width" type="range" min="1" max="80" />
            <div class="stroke-preview">
              <span
                class="stroke-preview-dot"
                :class="{
                  eraser: editor.editor.tool === 'eraser',
                  square: editor.editor.tool !== 'eraser' && editor.editor.brushStyle === 'square',
                }"
                :style="{ width: `${previewDiameter}px`, height: `${previewDiameter}px` }"
              ></span>
            </div>
          </div>

          <div>
            <div class="field-label"><span>不透明度</span><span class="val">{{ Math.round(editor.editor.opacity * 100) }}%</span></div>
            <input v-range-fill v-model.number="editor.editor.opacity" type="range" min="0.05" max="1" step="0.05" />
          </div>
        </template>

        <!-- 文字 -->
        <template v-else-if="panelTab === 'text'">
          <div>
            <div class="field-label"><span>字体</span></div>
            <select
              :value="editor.editor.fontFamily"
              @change="editor.updateSelected({ fontFamily: ($event.target as HTMLSelectElement).value }); editor.editor.fontFamily = ($event.target as HTMLSelectElement).value"
            >
              <option v-for="font in FONT_OPTIONS" :key="font.value" :value="font.value">{{ font.label }}</option>
            </select>
          </div>

          <div>
            <div class="field-label"><span>字号</span><span class="val">{{ editor.editor.fontSize }} px</span></div>
            <input
v-range-fill
              :value="editor.editor.fontSize"
              type="range" min="16" max="400"
              @input="editor.editor.fontSize = +($event.target as HTMLInputElement).value; editor.updateSelected({ fontSize: editor.editor.fontSize })"
            />
          </div>

          <div>
            <div class="field-label"><span>字重</span><span class="val">{{ selText?.weight ?? 800 }}</span></div>
            <input
v-range-fill
              :value="selText?.weight ?? 800"
              type="range" min="100" max="900" step="100"
              @input="editor.updateSelected({ weight: +($event.target as HTMLInputElement).value })"
            />
          </div>

          <div>
            <div class="field-label"><span>字间距</span><span class="val">{{ editor.editor.letterSpacing }} px</span></div>
            <input
v-range-fill
              :value="editor.editor.letterSpacing"
              type="range" min="0" max="60"
              @input="editor.editor.letterSpacing = +($event.target as HTMLInputElement).value; editor.updateSelected({ letterSpacing: editor.editor.letterSpacing })"
            />
          </div>

          <div>
            <div class="field-label"><span>行高</span><span class="val">{{ editor.editor.lineHeight.toFixed(2) }}</span></div>
            <input
v-range-fill
              :value="editor.editor.lineHeight"
              type="range" min="0.8" max="3" step="0.05"
              @input="editor.editor.lineHeight = +($event.target as HTMLInputElement).value; editor.updateSelected({ lineHeight: editor.editor.lineHeight })"
            />
          </div>

          <div>
            <div class="field-label"><span>描边</span><span class="val">{{ editor.editor.strokeWidth }} px</span></div>
            <input
v-range-fill
              :value="editor.editor.strokeWidth"
              type="range" min="0" max="20"
              @input="editor.editor.strokeWidth = +($event.target as HTMLInputElement).value; editor.updateSelected({ strokeWidth: editor.editor.strokeWidth })"
            />
          </div>

          <div>
            <div class="field-label"><span>旋转</span><span class="val">{{ editor.editor.rotationDeg }}°</span></div>
            <input
v-range-fill
              :value="editor.editor.rotationDeg"
              type="range" min="-180" max="180"
              @input="editor.editor.rotationDeg = +($event.target as HTMLInputElement).value; editor.updateSelected({ rotation: (editor.editor.rotationDeg * Math.PI) / 180 })"
            />
          </div>

          <div>
            <div class="field-label"><span>对齐</span></div>
            <div class="seg">
              <button :class="{ on: (selText?.align ?? 'center') === 'left' }" @click="editor.updateSelected({ align: 'left' })">左</button>
              <button :class="{ on: (selText?.align ?? 'center') === 'center' }" @click="editor.updateSelected({ align: 'center' })">中</button>
              <button :class="{ on: (selText?.align ?? 'center') === 'right' }" @click="editor.updateSelected({ align: 'right' })">右</button>
            </div>
          </div>

          <label class="toggle">
            <input type="checkbox" :checked="selText?.shadow !== false" @change="editor.updateSelected({ shadow: ($event.target as HTMLInputElement).checked })" />
            文字阴影
          </label>

          <button class="btn btn-sm btn-danger full" :disabled="!selText" @click="editor.removeSelected()">删除选中文字</button>
        </template>

        <!-- 图片 -->
        <template v-else-if="panelTab === 'image'">
          <button class="btn btn-primary full" @click="pickImage">插入图片</button>

          <template v-if="selImage">
            <div>
              <div class="field-label"><span>大小</span><span class="val">{{ Math.round(selImage.width) }} px</span></div>
              <input
v-range-fill
                :value="selImage.width"
                type="range" min="40" max="1600"
                @input="(() => {
                  const w = +($event.target as HTMLInputElement).value;
                  const ratio = selImage!.height / selImage!.width;
                  editor.updateImage({ width: w, height: w * ratio });
                })()"
              />
            </div>
            <div>
              <div class="field-label"><span>旋转</span><span class="val">{{ Math.round((selImage.rotation * 180) / Math.PI) }}°</span></div>
              <input
v-range-fill
                :value="(selImage.rotation * 180) / Math.PI"
                type="range" min="-180" max="180"
                @input="editor.updateImage({ rotation: (+($event.target as HTMLInputElement).value * Math.PI) / 180 })"
              />
            </div>
            <div>
              <div class="field-label"><span>不透明度</span><span class="val">{{ Math.round(selImage.opacity * 100) }}%</span></div>
              <input
v-range-fill
                :value="selImage.opacity"
                type="range" min="0.1" max="1" step="0.05"
                @input="editor.updateImage({ opacity: +($event.target as HTMLInputElement).value })"
              />
            </div>
            <button class="btn btn-sm btn-danger full" @click="editor.removeSelected()">删除图片</button>
          </template>
        </template>

        <!-- 背景 -->
        <template v-else-if="panelTab === 'bg'">
          <div>
            <div class="field-label"><span>背景样式</span></div>
            <div class="bg-grid">
              <button
                v-for="bg in BACKGROUND_OPTIONS"
                :key="bg.key"
                class="bg-btn"
                :class="{ on: editor.doc.background.style === bg.key }"
                @click="editor.setBackground({ style: bg.key })"
              >
                {{ bg.label }}
              </button>
            </div>
          </div>

          <div v-if="['solid', 'gradient'].includes(editor.doc.background.style)">
            <div class="field-label"><span>主色</span></div>
            <input
              :value="editor.doc.background.colorA"
              type="color" class="color-input"
              @input="editor.setBackground({ colorA: ($event.target as HTMLInputElement).value })"
            />
          </div>

          <div v-if="editor.doc.background.style === 'gradient'">
            <div class="field-label"><span>次色</span></div>
            <input
              :value="editor.doc.background.colorB"
              type="color" class="color-input"
              @input="editor.setBackground({ colorB: ($event.target as HTMLInputElement).value })"
            />
          </div>
        </template>

        <!-- 画布尺寸与比例 -->
        <template v-else-if="panelTab === 'canvas'">
          <div>
            <div class="field-label">
              <span>当前尺寸</span>
              <span class="val">{{ editor.doc.width }} × {{ editor.doc.height }}</span>
            </div>
          </div>

          <div>
            <div class="field-label"><span>常用比例</span></div>
            <div class="bg-grid">
              <button
                v-for="p in CANVAS_PRESETS"
                :key="p.key"
                class="bg-btn"
                :class="{ on: Math.abs(editor.doc.width / editor.doc.height - p.w / p.h) < 0.01 }"
                @click="applyPreset(p.w, p.h)"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <div>
            <div class="field-label"><span>自定义尺寸</span></div>
            <div class="size-row">
              <input v-model.number="customW" type="number" min="200" max="4000" class="num-input" />
              <span class="x">×</span>
              <input v-model.number="customH" type="number" min="200" max="4000" class="num-input" />
              <button class="btn btn-sm" @click="applyCustom">应用</button>
            </div>
          </div>

          <div>
            <div class="field-label"><span>内容处理</span></div>
            <div class="seg2">
              <button :class="{ on: resizeMode === 'fit' }" @click="resizeMode = 'fit'">等比缩放</button>
              <button :class="{ on: resizeMode === 'crop' }" @click="resizeMode = 'crop'">居中不缩放</button>
            </div>
          </div>
        </template>

        <!-- 图层 -->
        <template v-else-if="panelTab === 'layers'">
          <div>
            <div class="field-label">
              <span>图层（从上到下）</span>
              <button class="mini-btn" @click="addNewLayer"><AppIcon name="plus" :size="12" />新建</button>
            </div>
            <div class="layer-list">
              <div
                v-for="(layer, index) in [...editor.activeLayers()].reverse()"
                :key="layer.id"
                class="layer-row"
                :class="{ active: editor.editor.activeLayerId === layer.id }"
                @click="editor.editor.activeLayerId = layer.id"
              >
                <button
                  class="eye-btn"
                  :class="{ off: layer.visible === false }"
                  :title="layer.visible === false ? '显示图层' : '隐藏图层'"
                  @click.stop="editor.toggleLayerVisible(layer.id)"
                >
                  <AppIcon :name="layer.visible === false ? 'eye-off' : 'eye'" :size="14" />
                </button>
                <div class="layer-info">
                  <span class="layer-name">{{ layer.name }}</span>
                  <span class="layer-count">{{ layerItemCount(layer.id) }} 项</span>
                </div>
                <div class="layer-ops">
                  <button
                    class="op-btn"
                    title="上移"
                    :disabled="index === 0"
                    @click.stop="editor.moveLayer(layer.id, 1)"
                  ><AppIcon name="arrow-up" :size="12" /></button>
                  <button
                    class="op-btn"
                    title="下移"
                    :disabled="index === editor.activeLayers().length - 1"
                    @click.stop="editor.moveLayer(layer.id, -1)"
                  ><AppIcon name="arrow-down" :size="12" /></button>
                </div>
              </div>
            </div>
          </div>

          <div>
            <div class="field-label"><span>选中元素</span></div>
            <div class="selected-info">{{ selectedLabel }}</div>
            <div v-if="editor.editor.selectedTextId || editor.editor.selectedImageId" class="seg2">
              <button
                v-for="layer in editor.activeLayers()"
                :key="layer.id"
                class="assign-btn"
                @click="editor.assignSelectedToLayer(layer.id); toast('已移动到 ' + layer.name)"
              >
                移至 {{ layer.name }}
              </button>
            </div>
          </div>
        </template>

        <!-- 视图缩放：常驻在面板底部，任何标签页都能操作 -->
        <div class="panel-zoom">
          <div class="field-label">
            <span>视图缩放</span>
            <span class="val">{{ Math.round(zoom * 100) }}%</span>
          </div>
          <div class="zoom-row">
            <button class="btn btn-sm zoom-step" aria-label="缩小" @click="zoomOut">
              <AppIcon name="minus" :size="14" />
            </button>
            <input
              v-range-fill
              type="range"
              min="0.4"
              max="3"
              step="0.05"
              :value="zoom"
              aria-label="缩放比例"
              @input="onZoomInput"
            />
            <button class="btn btn-sm zoom-step" aria-label="放大" @click="zoomIn">
              <AppIcon name="plus" :size="14" />
            </button>
            <button class="btn btn-sm zoom-fit" @click="resetView">适应</button>
          </div>
        </div>
      </aside>
    </div>

    <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="onFilePicked" />

    <!-- 导出弹窗 -->
    <div v-if="showExport" class="modal-mask" @click.self="showExport = false">
      <div class="modal-card">
        <h3>导出作品</h3>
        <div class="field">
          <label>尺寸</label>
          <div class="seg">
            <button :class="{ on: exportPreset === 'original' }" @click="exportPreset = 'original'">原始</button>
            <button :class="{ on: exportPreset === '2x' }" @click="exportPreset = '2x'">2x 高清</button>
            <button :class="{ on: exportPreset === 'social' }" @click="exportPreset = 'social'">4:5</button>
            <button :class="{ on: exportPreset === 'story' }" @click="exportPreset = 'story'">9:16</button>
          </div>
        </div>
        <div v-if="exportPreset === 'original'" class="field">
          <label>缩放 {{ exportScale.toFixed(1) }}x</label>
          <input v-range-fill v-model.number="exportScale" type="range" min="1" max="2" step="0.5" />
        </div>
        <div class="field">
          <label>格式</label>
          <div class="seg">
            <button :class="{ on: exportFormat === 'image/png' }" @click="exportFormat = 'image/png'">PNG</button>
            <button :class="{ on: exportFormat === 'image/jpeg' }" @click="exportFormat = 'image/jpeg'">JPEG</button>
            <button :class="{ on: exportFormat === 'image/webp' }" @click="exportFormat = 'image/webp'">WebP</button>
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="showExport = false">取消</button>
          <button class="btn btn-sm btn-primary" @click="doExport">下载</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped src="./StudioView.css"></style>
