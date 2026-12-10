<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  useCanvasEditor,
  CANVAS_W,
  CANVAS_H,
  FONT_OPTIONS,
  BRUSH_OPTIONS,
  BACKGROUND_OPTIONS,
  CANVAS_PRESETS,
} from '@/composables/useCanvasEditor';
import { api, HttpError } from '@/api/client';
import { authState } from '@/state/auth';
import { toast } from '@/ui/toast';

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
const fileInput = ref<HTMLInputElement | null>(null);

const zoom = ref(1);
let pinchStart = 0;
let pinchZoom = 1;

const artworkId = ref<number | null>(null);
const title = ref('未命名作品');
const saving = ref(false);
const lastSavedAt = ref<number | null>(null);
let saveTimer: ReturnType<typeof setInterval> | null = null;
let rafId = 0;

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
 * 画布最大显示宽度：竖版时按可用高度反推，避免超出舞台。
 * 依赖 viewportTick，窗口尺寸变化时会重新计算。
 */
const viewportTick = ref(0);

const canvasMaxWidth = computed(() => {
  void viewportTick.value;
  // 移动端画布占满宽度即可，高度靠 aspect-ratio 自适应
  if (window.innerWidth <= 700) return '100%';
  const ratio = editor.doc.width / editor.doc.height;
  const stageHeight = Math.max(320, window.innerHeight - 190);
  const byHeight = stageHeight * ratio;
  return `${Math.min(980, byHeight)}px`;
});

function onResize(): void {
  viewportTick.value += 1;
}
onMounted(() => window.addEventListener('resize', onResize));
onBeforeUnmount(() => window.removeEventListener('resize', onResize));

// ---------- 笔触大小提示圈 ----------

/** 跟随指针的圆圈：直径 = 当前笔触在画布上的实际显示大小 */
const cursor = reactive({ visible: false, x: 0, y: 0, size: 0 });

/** 当前笔触实际直径（逻辑像素），与绘制逻辑保持一致 */
const strokeDiameter = computed(() => {
  const w = editor.editor.width;
  if (editor.editor.tool === 'eraser') return Math.max(w * 2.2, 16);
  if (editor.editor.brushStyle === 'highlighter') return w * 2.2;
  if (editor.editor.brushStyle === 'marker') return w * 1.6;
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
  const tool = editor.editor.tool;
  if (tool !== 'brush' && tool !== 'eraser') {
    cursor.visible = false;
    return;
  }
  const canvas = event.currentTarget as HTMLCanvasElement;
  const rect = canvas.getBoundingClientRect();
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
  { key: 'brush', label: '画笔', ico: '✎' },
  { key: 'eraser', label: '橡皮', ico: '◻' },
  { key: 'text', label: '文字', ico: 'T' },
  { key: 'image', label: '图片', ico: '▣' },
  { key: 'move', label: '移动', ico: '✥' },
] as const;

function syncCanvases(): void {
  const brush = brushEl.value;
  const text = textEl.value;
  if (!brush || !text) return;

  const brushCtx = brush.getContext('2d')!;
  const textCtx = text.getContext('2d')!;

  const paint = () => {
    const w = editor.doc.width;
    const h = editor.doc.height;

    // 显示层尺寸跟随画布尺寸
    if (brush.width !== w || brush.height !== h) {
      brush.width = w;
      brush.height = h;
    }
    if (text.width !== w || text.height !== h) {
      text.width = w;
      text.height = h;
    }

    // 底层画布：按图层顺序绘制「图片层 + 笔迹层」（不含文字）
    brushCtx.clearRect(0, 0, w, h);
    editor.paintLayersBelowText(brushCtx);

    // 顶层画布：文字层（可选，保留独立画布便于交互）
    textCtx.clearRect(0, 0, w, h);
    editor.paintTextLayer(textCtx);

    rafId = requestAnimationFrame(paint);
  };

  editor.renderAll();
  paint();
  editor.onCleanup(() => cancelAnimationFrame(rafId));
}

function onPointerDown(event: PointerEvent): void {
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
}

/** 文字层上的指针事件：主要负责选中与拖拽 */
function onTextPointerDown(event: PointerEvent): void {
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

// 双指缩放
function onTouchStart(event: TouchEvent): void {
  if (event.touches.length === 2) {
    pinchStart = Math.hypot(
      event.touches[0].clientX - event.touches[1].clientX,
      event.touches[0].clientY - event.touches[1].clientY,
    );
    pinchZoom = zoom.value;
  }
}

function onTouchMove(event: TouchEvent): void {
  if (event.touches.length !== 2 || !pinchStart) return;
  const distance = Math.hypot(
    event.touches[0].clientX - event.touches[1].clientX,
    event.touches[0].clientY - event.touches[1].clientY,
  );
  zoom.value = Math.min(3, Math.max(0.4, (pinchZoom * distance) / pinchStart));
  event.preventDefault();
}

function onTouchEnd(): void {
  pinchStart = 0;
}

function onWheel(event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  zoom.value = Math.min(3, Math.max(0.4, zoom.value - event.deltaY * 0.001));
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

// 保存
async function saveDraft(silent = false): Promise<number | null> {
  if (saving.value) return artworkId.value;
  saving.value = true;
  try {
    const payload = {
      title: title.value.trim() || '未命名作品',
      canvas_json: editor.serialize(),
      image_base64: editor.exportPng(),
      // 透明底图专供抽象动物园；编辑后重新保存会一并更新
      zoo_image_base64: editor.exportZooPng(),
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
    if (editor.dirty.value && authState.user) void saveDraft(true);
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
      <button class="back-btn" title="返回" @click="router.push('/')">←</button>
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

      <!-- 移动端：更多操作 -->
      <button class="btn btn-sm show-sm" title="更多" @click="mobileMenuOpen = true">⋯</button>

      <button class="btn btn-sm btn-primary" :disabled="saving" @click="publish">发布</button>
    </div>

    <!-- 移动端更多操作菜单 -->
    <div v-if="mobileMenuOpen" class="modal-mask" @click.self="mobileMenuOpen = false">
      <div class="modal-card">
        <h3>更多操作</h3>
        <div class="mobile-menu">
          <button class="menu-item" @click="editor.undo(); mobileMenuOpen = false">↶ 撤销</button>
          <button class="menu-item" @click="editor.redo(); mobileMenuOpen = false">↷ 重做</button>
          <button class="menu-item" @click="saveDraft(false); mobileMenuOpen = false">💾 保存草稿</button>
          <button class="menu-item" @click="showExport = true; mobileMenuOpen = false">⬇ 导出图片</button>
          <button class="menu-item" @click="editor.editor.showGuides = !editor.editor.showGuides; mobileMenuOpen = false">
            {{ editor.editor.showGuides ? '✓ 参考线（开）' : '参考线（关）' }}
          </button>
          <button class="menu-item danger" @click="editor.clear(); mobileMenuOpen = false">⌫ 清空画布</button>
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
          <span class="ico">{{ tool.ico }}</span>{{ tool.label }}
        </button>
        <div class="divider"></div>
        <button class="tool" title="清空" @click="editor.clear()"><span class="ico">⌫</span>清空</button>
        <!-- 仅移动端显示：打开属性抽屉 -->
        <button class="tool tool-settings" title="设置" @click="openMobilePanel">
          <span class="ico">⚙</span>设置
        </button>
      </aside>

      <!-- 画布 -->
      <section class="stage-area" @wheel="onWheel">
        <div class="canvas-wrap" :style="{ maxWidth: canvasMaxWidth }">
          <div
            class="canvas-shell"
            :style="{
              transform: `scale(${zoom})`,
              aspectRatio: `${editor.doc.width} / ${editor.doc.height}`,
            }"
          >
            <canvas
              ref="brushEl"
              class="layer"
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
            <!-- 笔触大小提示圈（跟随指针） -->
            <span
              v-if="cursor.visible"
              class="brush-cursor"
              :class="{ eraser: editor.editor.tool === 'eraser' }"
              :style="{
                left: `${cursor.x}px`,
                top: `${cursor.y}px`,
                width: `${cursor.size}px`,
                height: `${cursor.size}px`,
              }"
            ></span>
          </div>
        </div>
        <div class="zoombar">
          <button class="btn btn-sm" @click="zoom = Math.max(0.4, zoom - 0.15)">−</button>
          <span>{{ Math.round(zoom * 100) }}%</span>
          <button class="btn btn-sm" @click="zoom = Math.min(3, zoom + 0.15)">＋</button>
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
          <button class="panel-close" @click="closeMobilePanel">✕</button>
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
            <input v-model.number="editor.editor.width" type="range" min="1" max="80" />
            <div class="stroke-preview">
              <span
                class="stroke-preview-dot"
                :class="{ eraser: editor.editor.tool === 'eraser' }"
                :style="{ width: `${previewDiameter}px`, height: `${previewDiameter}px` }"
              ></span>
              <span class="stroke-preview-text">画布上实际粗细</span>
            </div>
          </div>

          <div>
            <div class="field-label"><span>不透明度</span><span class="val">{{ Math.round(editor.editor.opacity * 100) }}%</span></div>
            <input v-model.number="editor.editor.opacity" type="range" min="0.05" max="1" step="0.05" />
          </div>
        </template>

        <!-- 文字 -->
        <template v-else-if="panelTab === 'text'">
          <div class="hint-box">
            {{ selText ? '已选中文字，修改会立即生效' : '用「文字」工具点击画布插入文字' }}
          </div>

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
              :value="editor.editor.fontSize"
              type="range" min="16" max="400"
              @input="editor.editor.fontSize = +($event.target as HTMLInputElement).value; editor.updateSelected({ fontSize: editor.editor.fontSize })"
            />
          </div>

          <div>
            <div class="field-label"><span>字重</span><span class="val">{{ selText?.weight ?? 800 }}</span></div>
            <input
              :value="selText?.weight ?? 800"
              type="range" min="100" max="900" step="100"
              @input="editor.updateSelected({ weight: +($event.target as HTMLInputElement).value })"
            />
          </div>

          <div>
            <div class="field-label"><span>字间距</span><span class="val">{{ editor.editor.letterSpacing }} px</span></div>
            <input
              :value="editor.editor.letterSpacing"
              type="range" min="0" max="60"
              @input="editor.editor.letterSpacing = +($event.target as HTMLInputElement).value; editor.updateSelected({ letterSpacing: editor.editor.letterSpacing })"
            />
          </div>

          <div>
            <div class="field-label"><span>行高</span><span class="val">{{ editor.editor.lineHeight.toFixed(2) }}</span></div>
            <input
              :value="editor.editor.lineHeight"
              type="range" min="0.8" max="3" step="0.05"
              @input="editor.editor.lineHeight = +($event.target as HTMLInputElement).value; editor.updateSelected({ lineHeight: editor.editor.lineHeight })"
            />
          </div>

          <div>
            <div class="field-label"><span>描边</span><span class="val">{{ editor.editor.strokeWidth }} px</span></div>
            <input
              :value="editor.editor.strokeWidth"
              type="range" min="0" max="20"
              @input="editor.editor.strokeWidth = +($event.target as HTMLInputElement).value; editor.updateSelected({ strokeWidth: editor.editor.strokeWidth })"
            />
          </div>

          <div>
            <div class="field-label"><span>旋转</span><span class="val">{{ editor.editor.rotationDeg }}°</span></div>
            <input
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
          <div class="hint-box">{{ selImage ? '已选中图片，可调整大小与透明度' : '点「插入图片」选择本地文件' }}</div>
          <button class="btn btn-primary full" @click="pickImage">插入图片</button>

          <template v-if="selImage">
            <div>
              <div class="field-label"><span>大小</span><span class="val">{{ Math.round(selImage.width) }} px</span></div>
              <input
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
                :value="(selImage.rotation * 180) / Math.PI"
                type="range" min="-180" max="180"
                @input="editor.updateImage({ rotation: (+($event.target as HTMLInputElement).value * Math.PI) / 180 })"
              />
            </div>
            <div>
              <div class="field-label"><span>不透明度</span><span class="val">{{ Math.round(selImage.opacity * 100) }}%</span></div>
              <input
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

          <div class="hint-box">背景不占图层，导出时一并合成。选「透明」可导出无底色 PNG。</div>
        </template>

        <!-- 画布尺寸与比例 -->
        <template v-else-if="panelTab === 'canvas'">
          <div>
            <div class="field-label">
              <span>当前尺寸</span>
              <span class="val">{{ editor.doc.width }} × {{ editor.doc.height }}</span>
            </div>
            <div class="hint-box">
              比例 {{ (editor.doc.width / editor.doc.height).toFixed(2) }} : 1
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
            <div class="hint-box" style="margin-top: 8px">
              {{ resizeMode === 'fit'
                ? '笔迹、文字、图片按新尺寸等比缩放，内容完整保留。'
                : '内容保持原大小居中，超出新画布的部分会被裁掉（可撤销）。' }}
            </div>
          </div>

          <div class="hint-box warn-box">
            调整画布不会删除已有内容，可用「撤销」还原。建议先保存草稿。
          </div>
        </template>

        <!-- 图层 -->
        <template v-else-if="panelTab === 'layers'">
          <div>
            <div class="field-label">
              <span>图层（从上到下）</span>
              <button class="mini-btn" @click="addNewLayer">＋ 新建</button>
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
                  {{ layer.visible === false ? '◌' : '◉' }}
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
                  >↑</button>
                  <button
                    class="op-btn"
                    title="下移"
                    :disabled="index === editor.activeLayers().length - 1"
                    @click.stop="editor.moveLayer(layer.id, -1)"
                  >↓</button>
                </div>
              </div>
            </div>
          </div>

          <div class="hint-box">
            点选图层后，新画的笔迹、新插入的文字/图片会进入该图层。
            「↑↓」调整绘制顺序，越靠上越在前景。
          </div>

          <div>
            <div class="field-label"><span>选中元素</span></div>
            <div class="hint-box" style="margin-bottom: 8px">
              {{ selectedLabel }}
            </div>
            <div v-if="editor.editor.selectedTextId || editor.editor.selectedImageId" class="seg2">
              <button
                v-for="layer in editor.activeLayers()"
                :key="layer.id"
                class="assign-btn"
                @click="editor.assignSelectedToLayer(layer.id); toast('已移动到 ' + layer.name)"
              >
                → {{ layer.name }}
              </button>
            </div>
          </div>

          <div class="hint-box warn-box">
            图层只影响显示顺序与归属，不会删除任何内容。
          </div>
        </template>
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
          <input v-model.number="exportScale" type="range" min="1" max="2" step="0.5" />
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

<style scoped>
.studio {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  z-index: 50;
}

/* 顶栏 */
.studio-bar {
  height: 54px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
  background: rgba(10, 9, 13, 0.9);
}
.back-btn {
  width: 32px; height: 32px; border-radius: 8px;
  border: 1px solid var(--line); background: none; color: var(--muted); font-size: 15px;
}
.back-btn:hover { color: var(--ink); background: var(--glass); }
.brand-mini { display: flex; align-items: center; gap: 8px; }
.brand-mini .mark {
  width: 18px; height: 18px; border-radius: 5px;
  background: linear-gradient(135deg, var(--accent), #c94f2b 60%, var(--accent2));
}
.brand-mini .main { font-size: 13px; font-weight: 900; }
.sep { color: var(--faint); }
.title-input {
  background: transparent; border: 1px solid transparent; border-radius: 8px;
  color: var(--ink); font-size: 15px; font-weight: 700; padding: 5px 10px;
  width: 200px; outline: none; font-family: inherit;
}
.title-input:hover, .title-input:focus { border-color: var(--line); background: var(--glass); }
.save-state { font-size: 12px; color: var(--muted); white-space: nowrap; }
.save-state.dirty { color: var(--warn); }
.spacer { flex: 1; }

.toggle {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12.5px; color: var(--muted); cursor: pointer; white-space: nowrap;
}
.toggle input { accent-color: var(--accent); }

/* 主体 */
.studio-body { flex: 1; display: flex; min-height: 0; }

.toolrail {
  width: 66px; flex: none; border-right: 1px solid var(--line);
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 12px 0; background: var(--bg-elev-1);
}
.tool {
  width: 48px; height: 46px; border-radius: 11px; border: 1px solid transparent;
  background: transparent; color: var(--muted);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 3px; font-size: 10.5px; transition: 0.15s;
}
.tool .ico { font-size: 16px; line-height: 1; }
.tool:hover { color: var(--ink); background: var(--glass); }
.tool.on { color: var(--ink); background: var(--accent-soft); border-color: rgba(232, 115, 74, 0.35); }
.toolrail .divider { width: 28px; height: 1px; background: var(--line); margin: 6px 0; }

.stage-area {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 10px; padding: 18px;
  background: radial-gradient(circle at 50% 40%, rgba(124, 92, 255, 0.05), transparent 60%), #08070b;
  overflow: auto;
}
.canvas-wrap { width: min(100%, 980px); }
.canvas-shell {
  position: relative; width: 100%;
  border-radius: 10px; background: #0e0c12;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.6), 0 0 0 1px var(--line);
  overflow: hidden; transform-origin: center;
}
.layer {
  position: absolute; inset: 0; width: 100%; height: 100%;
  touch-action: none; display: block;
}
.layer:first-child { background: #0e0c12; cursor: crosshair; }
.text-layer { background: transparent; pointer-events: none; }
.text-layer.active { pointer-events: auto; }
.text-layer.moving { cursor: move; }
.text-layer.moving:active { cursor: grabbing; }

.guides { position: absolute; inset: 0; pointer-events: none; }
.g { position: absolute; background: rgba(232, 115, 74, 0.35); }
.g.v { top: 0; bottom: 0; width: 1px; }
.g.h { left: 0; right: 0; height: 1px; }
.g.center { left: 50%; background: rgba(232, 115, 74, 0.5); }
.g.center-h { top: 50%; background: rgba(232, 115, 74, 0.5); }

/* 笔触大小提示圈 */
.brush-cursor {
  position: absolute;
  box-sizing: border-box;
  transform: translate(-50%, -50%);
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(0, 0, 0, 0.35);
  pointer-events: none;
  z-index: 6;
}
.brush-cursor::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.9);
  transform: translate(-50%, -50%);
}
.brush-cursor.eraser { border-style: dashed; }

.zoombar {
  display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted);
  background: rgba(18, 16, 23, 0.9); border: 1px solid var(--line);
  border-radius: 999px; padding: 4px 6px;
}

/* 面板 */
.panel {
  width: 262px; flex: none; border-left: 1px solid var(--line);
  background: var(--bg-elev-1); padding: 14px; overflow-y: auto;
  display: flex; flex-direction: column; gap: 16px;
}
.tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
  background: rgba(242, 239, 232, 0.04);
  border-radius: 10px;
  padding: 3px;
}
.tabs button {
  height: 30px; border: none; background: none; border-radius: 8px;
  color: var(--muted); font-size: 12.5px; padding: 0 2px;
}
.tabs button.on { background: rgba(242, 239, 232, 0.1); color: var(--ink); }

.field-label {
  display: flex; justify-content: space-between; font-size: 12px;
  color: var(--muted); margin-bottom: 8px;
}
.field-label .val { color: var(--ink-2); font-variant-numeric: tabular-nums; }

.brush-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.brush-btn {
  height: 32px; border-radius: 8px; border: 1px solid var(--line);
  background: transparent; color: var(--muted); font-size: 12.5px;
}
.brush-btn:hover { color: var(--ink); border-color: var(--line-strong); }
.brush-btn.on { color: var(--ink); background: var(--accent-soft); border-color: rgba(232, 115, 74, 0.4); }

.bg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.bg-btn {
  height: 32px; border-radius: 8px; border: 1px solid var(--line);
  background: transparent; color: var(--muted); font-size: 12.5px;
}
.bg-btn:hover { color: var(--ink); border-color: var(--line-strong); }
.bg-btn.on { color: var(--ink); background: var(--accent-soft); border-color: rgba(232, 115, 74, 0.4); }

.color-input {
  width: 100%; height: 32px; background: none; border: 1px solid var(--line);
  border-radius: 8px; padding: 2px; margin-bottom: 8px;
}
.swatches { display: grid; grid-template-columns: repeat(8, 1fr); gap: 5px; }
.sw { aspect-ratio: 1; border-radius: 6px; border: 2px solid transparent; cursor: pointer; }
.sw:hover { transform: scale(1.1); }
.sw.on { border-color: #fff; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.15); }

input[type="range"] { width: 100%; accent-color: var(--accent); }

/* 笔触粗细预览 */
.stroke-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 64px;
  margin-top: 8px;
  border: 1px dashed var(--line);
  border-radius: 8px;
  background: rgba(242, 239, 232, 0.02);
  overflow: hidden;
}
.stroke-preview-dot {
  flex: none;
  box-sizing: border-box;
  border: 1.5px solid rgba(242, 239, 232, 0.85);
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
}
.stroke-preview-dot.eraser { border-style: dashed; }
.stroke-preview-text { font-size: 11px; color: var(--faint); }

select {
  width: 100%; background: var(--glass); border: 1px solid var(--line);
  border-radius: 8px; padding: 8px 10px; color: var(--ink);
  font-family: inherit; font-size: 13px; outline: none;
}

.seg { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.seg button {
  height: 30px; border-radius: 8px; border: 1px solid var(--line);
  background: transparent; color: var(--muted); font-size: 12px;
}
.seg button.on { color: var(--ink); background: rgba(242, 239, 232, 0.08); border-color: var(--line-strong); }

.hint-box {
  font-size: 12px; color: var(--muted); line-height: 1.55;
  background: rgba(242, 239, 232, 0.03); border: 1px solid var(--line);
  border-radius: 8px; padding: 9px 11px;
}

.warn-box {
  color: #e8d5a8;
  border-color: rgba(216, 176, 106, 0.3);
  background: rgba(216, 176, 106, 0.06);
}

.size-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.num-input {
  width: 64px;
  height: 30px;
  background: var(--glass);
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--ink);
  font-size: 12.5px;
  font-family: inherit;
  padding: 0 8px;
  outline: none;
  -moz-appearance: textfield;
  appearance: textfield;
}
.num-input::-webkit-outer-spin-button,
.num-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.num-input:focus { border-color: rgba(232, 115, 74, 0.5); }

.size-row .x { color: var(--faint); font-size: 12px; }

.seg2 { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.seg2 button {
  height: 30px; border-radius: 8px; border: 1px solid var(--line);
  background: transparent; color: var(--muted); font-size: 12px;
}
.seg2 button.on { color: var(--ink); background: rgba(242, 239, 232, 0.08); border-color: var(--line-strong); }

.full { width: 100%; }

/* 图层列表 */
.layer-list { display: flex; flex-direction: column; gap: 4px; }

.layer-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: rgba(242, 239, 232, 0.025);
  cursor: pointer;
  transition: 0.15s;
}
.layer-row:hover { background: rgba(242, 239, 232, 0.06); }
.layer-row.active {
  border-color: rgba(232, 115, 74, 0.45);
  background: rgba(232, 115, 74, 0.1);
}

.eye-btn {
  width: 22px; height: 22px; flex: none;
  border: none; background: none;
  color: var(--accent); font-size: 12px; line-height: 1;
  border-radius: 5px;
}
.eye-btn:hover { background: rgba(242, 239, 232, 0.08); }
.eye-btn.off { color: var(--faint); }

.layer-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.layer-name { font-size: 12.5px; color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.layer-count { font-size: 10.5px; color: var(--faint); }

.layer-ops { display: flex; gap: 2px; flex: none; }
.op-btn {
  width: 20px; height: 20px;
  border: 1px solid var(--line);
  background: none; border-radius: 5px;
  color: var(--muted); font-size: 10px; line-height: 1;
  padding: 0;
}
.op-btn:hover:not(:disabled) { color: var(--ink); background: var(--glass); }
.op-btn:disabled { opacity: 0.3; cursor: not-allowed; }

.mini-btn {
  border: 1px solid var(--line);
  background: none;
  border-radius: 6px;
  color: var(--muted);
  font-size: 11px;
  padding: 2px 8px;
}
.mini-btn:hover { color: var(--ink); background: var(--glass); }

.assign-btn {
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.assign-btn:hover { color: var(--ink); border-color: var(--line-strong); background: var(--glass); }

/* 移动端 */
/* 移动端抽屉相关：桌面端默认隐藏 */
.tool-settings { display: none; }
.panel-backdrop { display: none; }
.panel-mobile-head { display: none; }
.show-sm { display: none !important; }

.mobile-menu {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.menu-item {
  height: 44px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(242, 239, 232, 0.03);
  color: var(--ink);
  font-size: 14px;
  text-align: left;
  padding: 0 14px;
  font-family: inherit;
}
.menu-item:active { background: var(--glass); }
.menu-item.danger { color: #ffb4a6; border-color: rgba(224, 92, 92, 0.3); }

@media (max-width: 700px) {
  .studio-bar { padding: 0 10px; gap: 8px; }
  .brand-mini, .sep, .save-state, .hide-sm { display: none !important; }
  .show-sm { display: inline-flex !important; }
  .title-input { width: auto; flex: 1; font-size: 14px; }

  .studio-body { flex-direction: column; }
  .toolrail {
    order: 2; width: 100%; flex-direction: row; justify-content: space-around;
    padding: 8px 6px calc(8px + env(safe-area-inset-bottom));
    border-right: none; border-top: 1px solid var(--line); flex: none;
  }
  .toolrail .divider { display: none; }
  .tool { width: 52px; height: 46px; }
  .tool-settings { display: flex; }
  .stage-area {
    order: 1;
    padding: 8px;
    flex: 1;
    justify-content: flex-start;
    padding-top: 14px;
  }
  .canvas-wrap { width: 100%; }
  .zoombar { margin-top: 6px; }

  /* 面板改为底部抽屉 */
  .panel-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(6, 5, 9, 0.6);
    backdrop-filter: blur(4px);
  }

  .panel {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 95;
    width: 100%;
    max-height: 70vh;
    border-left: none;
    border-top: 1px solid var(--line-strong);
    border-radius: 18px 18px 0 0;
    padding: 0 14px calc(14px + env(safe-area-inset-bottom));
    transform: translateY(100%);
    transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    overflow-y: auto;
    box-shadow: 0 -16px 48px rgba(0, 0, 0, 0.6);
    display: flex;
  }

  .panel.mobile-open { transform: translateY(0); }

  .panel-mobile-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--bg-elev-1);
    padding: 12px 0 10px;
    margin: 0 -14px;
    padding-left: 14px;
    padding-right: 14px;
    border-bottom: 1px solid var(--line);
    font-size: 13px;
    color: var(--muted);
  }

  .panel-close {
    width: 28px; height: 28px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: none;
    color: var(--muted);
    font-size: 13px;
  }
  .panel-close:active { background: var(--glass); }

  /* 抽屉内标签铺满 */
  .panel .tabs { margin-top: 12px; }
  .panel > *:last-child { margin-bottom: 8px; }
}
</style>
