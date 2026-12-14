// 星露谷物语风 24×34 逐像素角色精灵引擎：四朝向行走帧 + 眨眼动画 + 20 款装扮 + 离屏缓存
import type { TownDir } from './townSocket';

export interface AvatarDrawInput {
  dir: TownDir;
  moving: boolean;
  avatarColor: string;
  hat: string | null;
  aura: string | null;
  outfit: string | null;
  fishingApparel?: string | null;
  isGuest?: boolean;
  /** 坐进载具（如敞篷老爷车）时隐藏下半身腿靴并抑制地面阴影 */
  hideLegs?: boolean;
  hideShadow?: boolean;
  /** 强制站姿（骑乘载具时不迈步，保持自然骑姿） */
  seated?: boolean;
}

const GRID_W = 24;
const GRID_H = 34;
const CELL = 2; // 24×34 → 48×68 画布，角色视觉身高约 54–56px、宽约 32–36px
const CACHE_LIMIT = 240;

const OUTLINE_RGBA: readonly [number, number, number, number] = [47, 28, 22, 255]; // #2f1c16

type RGBA = readonly [number, number, number, number];
type WalkFrame = 0 | 1 | 2; // 0: 站立, 1: 左步, 2: 右步

interface PixelGrid {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

function parseHexRgba(hex: string, alpha = 255): RGBA {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0] + clean[0], 16) || 0,
      Number.parseInt(clean[1] + clean[1], 16) || 0,
      Number.parseInt(clean[2] + clean[2], 16) || 0,
      alpha,
    ];
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16) || 0,
    Number.parseInt(clean.slice(2, 4), 16) || 0,
    Number.parseInt(clean.slice(4, 6), 16) || 0,
    alpha,
  ];
}

function mixRgba(a: RGBA, b: RGBA, t: number): RGBA {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
    255,
  ];
}

function shadeRgba(c: RGBA, delta: number): RGBA {
  return delta >= 0
    ? mixRgba(c, [255, 249, 236, 255], delta)
    : mixRgba(c, [36, 20, 18, 255], -delta);
}

function createGrid(w = GRID_W, h = GRID_H): PixelGrid {
  return { w, h, data: new Uint8ClampedArray(w * h * 4) };
}

function setPx(g: PixelGrid, x: number, y: number, c: RGBA): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= g.w || iy < 0 || iy >= g.h) return;
  const o = (iy * g.w + ix) * 4;
  g.data[o] = c[0];
  g.data[o + 1] = c[1];
  g.data[o + 2] = c[2];
  g.data[o + 3] = c[3];
}

function fillRectPx(g: PixelGrid, x: number, y: number, w: number, h: number, c: RGBA): void {
  for (let py = y; py < y + h; py += 1) {
    for (let px = x; px < x + w; px += 1) {
      setPx(g, px, py, c);
    }
  }
}

function mirrorGridX(src: PixelGrid): PixelGrid {
  const dst = createGrid(src.w, src.h);
  for (let y = 0; y < src.h; y += 1) {
    for (let x = 0; x < src.w; x += 1) {
      const so = (y * src.w + x) * 4;
      const doff = (y * src.w + (src.w - 1 - x)) * 4;
      dst.data[doff] = src.data[so];
      dst.data[doff + 1] = src.data[so + 1];
      dst.data[doff + 2] = src.data[so + 2];
      dst.data[doff + 3] = src.data[so + 3];
    }
  }
  return dst;
}

/** 自动为角色像素剪影加 1px 星露谷深暖棕描边 (#2f1c16) */
function applyOutline(g: PixelGrid): void {
  const { w, h, data } = g;
  const outlineMask = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = y * w + x;
      if (data[idx * 4 + 3] > 0) continue;
      const hit =
        (x > 0 && data[(idx - 1) * 4 + 3] > 0) ||
        (x + 1 < w && data[(idx + 1) * 4 + 3] > 0) ||
        (y > 0 && data[(idx - w) * 4 + 3] > 0) ||
        (y + 1 < h && data[(idx + w) * 4 + 3] > 0);
      if (hit) outlineMask[idx] = 1;
    }
  }
  for (let i = 0; i < w * h; i += 1) {
    if (outlineMask[i]) {
      const o = i * 4;
      data[o] = OUTLINE_RGBA[0];
      data[o + 1] = OUTLINE_RGBA[1];
      data[o + 2] = OUTLINE_RGBA[2];
      data[o + 3] = OUTLINE_RGBA[3];
    }
  }
}

function gridToCanvas(g: PixelGrid): HTMLCanvasElement {
  const small = document.createElement('canvas');
  small.width = g.w;
  small.height = g.h;
  const sctx = small.getContext('2d');
  if (sctx) {
    const imgData = sctx.createImageData(g.w, g.h);
    imgData.data.set(g.data);
    sctx.putImageData(imgData, 0, 0);
  }

  const out = document.createElement('canvas');
  out.width = g.w * CELL;
  out.height = g.h * CELL;
  const octx = out.getContext('2d');
  if (octx) {
    octx.imageSmoothingEnabled = false;
    octx.drawImage(small, 0, 0, out.width, out.height);
  }
  return out;
}

// 统一星露谷暖色调皮肤、发色与材质色板
const SKIN_LIGHT = parseHexRgba('#ffebd2');
const SKIN_MID = parseHexRgba('#fbd8b2');
const SKIN_SHADE = parseHexRgba('#e2ae84');
const BLUSH = parseHexRgba('#f2989e');
const EYE_DARK = parseHexRgba('#2b1812');
const EYE_IRIS = parseHexRgba('#4f2e22');
const WHITE = parseHexRgba('#fffcf5');
const MOUTH_SOFT = parseHexRgba('#c98768');

const BOOT_HI = parseHexRgba('#a6643c');
const BOOT_MID = parseHexRgba('#784326');
const BOOT_DARK = parseHexRgba('#4d2916');

const DENIM_HI = parseHexRgba('#6284a8');
const DENIM_MID = parseHexRgba('#466587');
const DENIM_DARK = parseHexRgba('#304763');

const CREAM_HI = parseHexRgba('#fff9ea');
const CREAM_MID = parseHexRgba('#f0e2c6');
const CREAM_SHADE = parseHexRgba('#d2be9a');

const BELT_LEATHER = parseHexRgba('#5e3720');
const GOLD_HI = parseHexRgba('#fef08a');
const GOLD_MID = parseHexRgba('#f2b838');
const GOLD_DARK = parseHexRgba('#b87918');

interface CharPalette {
  hairHi: RGBA;
  hairMid: RGBA;
  hairDark: RGBA;
  shirtHi: RGBA;
  shirtMid: RGBA;
  shirtDark: RGBA;
  scarfHi: RGBA;
  scarfMid: RGBA;
  scarfDark: RGBA;
  pantsHi: RGBA;
  pantsMid: RGBA;
  pantsDark: RGBA;
  hasOveralls: boolean;
  hasScarf: boolean;
}

function resolvePalette(avatarColor: string, isGuest: boolean): CharPalette {
  if (isGuest) {
    // 游客默认：温暖治愈的星露谷田园旅人/画师穿搭（暖栗发色 + 奶油针织衫 + 丹宁背带裤 + 个性暖色小围巾）
    const scarfBase = parseHexRgba(avatarColor || '#d9663e');
    return {
      hairHi: parseHexRgba('#9a5f3c'),
      hairMid: parseHexRgba('#6d3e24'),
      hairDark: parseHexRgba('#472515'),
      shirtHi: CREAM_HI,
      shirtMid: CREAM_MID,
      shirtDark: CREAM_SHADE,
      scarfHi: shadeRgba(scarfBase, 0.25),
      scarfMid: scarfBase,
      scarfDark: shadeRgba(scarfBase, -0.24),
      pantsHi: DENIM_HI,
      pantsMid: DENIM_MID,
      pantsDark: DENIM_DARK,
      hasOveralls: true,
      hasScarf: true,
    };
  }

  const base = parseHexRgba(avatarColor || '#e07a5f');
  return {
    hairHi: parseHexRgba('#864f33'),
    hairMid: parseHexRgba('#5b3220'),
    hairDark: parseHexRgba('#3b1f14'),
    shirtHi: shadeRgba(base, 0.24),
    shirtMid: base,
    shirtDark: shadeRgba(base, -0.24),
    scarfHi: CREAM_HI,
    scarfMid: CREAM_MID,
    scarfDark: CREAM_SHADE,
    pantsHi: DENIM_HI,
    pantsMid: DENIM_MID,
    pantsDark: DENIM_DARK,
    hasOveralls: false,
    hasScarf: false,
  };
}

/** 根据钓获限定鞋履决定靴子配色与细节点缀 */
function paintFootFrontBack(
  g: PixelGrid,
  x: number,
  y: number,
  fishingApparel: string | null,
): void {
  if (fishingApparel === 'apparel_straw_sandals') {
    // 湿漉漉的手工草鞋：温暖稻草编织鞋底 + 朱红草绳鞋带 + 露脚踝
    const strawHi = parseHexRgba('#f2d47e');
    const strawMid = parseHexRgba('#cfa246');
    const strawDark = parseHexRgba('#966e24');
    const cord = parseHexRgba('#c94a38');
    fillRectPx(g, x + 1, y, 2, 1, SKIN_MID);
    fillRectPx(g, x, y + 1, 4, 1, strawMid);
    setPx(g, x + 1, y + 1, cord);
    setPx(g, x + 2, y + 1, strawHi);
    fillRectPx(g, x, y + 2, 4, 1, strawDark);
  } else if (fishingApparel === 'apparel_faded_boots') {
    // 褪色鹅黄雨靴：高筒亮黄雨靴 + 暖赭色鞋底
    const yHi = parseHexRgba('#fef08a');
    const yMid = parseHexRgba('#eab308');
    const yDark = parseHexRgba('#a16207');
    fillRectPx(g, x, y - 1, 4, 3, yMid);
    fillRectPx(g, x + 1, y - 1, 2, 1, yHi);
    setPx(g, x + 1, y, yHi);
    fillRectPx(g, x, y + 2, 4, 1, yDark);
  } else if (fishingApparel === 'apparel_pixel_sneakers') {
    // 8-bit 像素帆布鞋：天青鞋面 + 奶白橡胶鞋底 + 绯红鞋带点缀
    const cHi = parseHexRgba('#7dd3fc');
    const cMid = parseHexRgba('#0ea5e9');
    const red = parseHexRgba('#f43f5e');
    fillRectPx(g, x, y, 4, 2, cMid);
    setPx(g, x + 1, y, cHi);
    setPx(g, x + 2, y, red);
    fillRectPx(g, x, y + 2, 4, 1, WHITE);
  } else {
    fillRectPx(g, x, y, 4, 2, BOOT_MID);
    setPx(g, x + 1, y, BOOT_HI);
    fillRectPx(g, x, y + 2, 4, 1, BOOT_DARK);
  }
}

function paintFootSide(
  g: PixelGrid,
  x: number,
  y: number,
  w: number,
  shaded: boolean,
  fishingApparel: string | null,
): void {
  if (fishingApparel === 'apparel_straw_sandals') {
    const straw = shaded ? parseHexRgba('#966e24') : parseHexRgba('#cfa246');
    const strawHi = parseHexRgba('#f2d47e');
    fillRectPx(g, x, y, Math.max(2, w - 1), 1, shaded ? SKIN_SHADE : SKIN_MID);
    fillRectPx(g, x, y + 1, w, 1, straw);
    if (!shaded) setPx(g, x + 2, y + 1, parseHexRgba('#c94a38'));
    if (!shaded && w >= 5) setPx(g, x + 3, y + 1, strawHi);
    fillRectPx(g, x, y + 2, w, 1, parseHexRgba('#78551a'));
  } else if (fishingApparel === 'apparel_faded_boots') {
    const yMid = shaded ? parseHexRgba('#a16207') : parseHexRgba('#eab308');
    const yHi = parseHexRgba('#fef08a');
    fillRectPx(g, x, y - 1, w, 3, yMid);
    if (!shaded) setPx(g, x + 2, y - 1, yHi);
    fillRectPx(g, x, y + 2, w, 1, parseHexRgba('#854d0e'));
  } else if (fishingApparel === 'apparel_pixel_sneakers') {
    const cMid = shaded ? parseHexRgba('#0369a1') : parseHexRgba('#0ea5e9');
    fillRectPx(g, x, y, w, 2, cMid);
    if (!shaded) {
      setPx(g, x + 2, y, parseHexRgba('#f43f5e'));
      setPx(g, x + w - 1, y + 1, WHITE);
    }
    fillRectPx(g, x, y + 2, w, 1, shaded ? parseHexRgba('#cbd5e1') : WHITE);
  } else {
    fillRectPx(g, x, y, w, 2, shaded ? BOOT_DARK : BOOT_MID);
    if (!shaded) setPx(g, x + 2, y, BOOT_HI);
    fillRectPx(g, x, y + 2, w, 1, BOOT_DARK);
  }
}

/** 钓获限定上装与绣花披肩（正面/背面） */
function paintFishingApparelTorsoFrontBack(
  g: PixelGrid,
  ty: number,
  isBack: boolean,
  fishingApparel: string,
  armLY: number,
  armRY: number,
): void {
  if (fishingApparel === 'apparel_striped_sweater') {
    // 海魂风复古条纹手织毛衣（藏青 + 奶油横条纹 + 螺纹领口）
    const navyHi = parseHexRgba('#3b5998');
    const navyMid = parseHexRgba('#243b6b');
    const navyDark = parseHexRgba('#17254a');
    for (let row = 0; row < 7; row += 1) {
      const isStripe = row % 2 === 1;
      const mid = isStripe ? CREAM_MID : navyMid;
      const hi = isStripe ? CREAM_HI : navyHi;
      const dark = isStripe ? CREAM_SHADE : navyDark;
      fillRectPx(g, 8, ty + 1 + row, 8, 1, mid);
      fillRectPx(g, 8, ty + 1 + row, 2, 1, hi);
      fillRectPx(g, 14, ty + 1 + row, 2, 1, dark);
    }
    fillRectPx(g, 9, ty, 6, 1, navyHi);
    // 条纹长袖
    fillRectPx(g, 6, armLY, 2, 4, navyHi);
    fillRectPx(g, 6, armLY + 1, 2, 1, CREAM_HI);
    fillRectPx(g, 6, armLY + 3, 2, 1, CREAM_MID);
    fillRectPx(g, 16, armRY, 2, 4, navyDark);
    fillRectPx(g, 16, armRY + 1, 2, 1, CREAM_SHADE);
    fillRectPx(g, 16, armRY + 3, 2, 1, CREAM_SHADE);
    if (!isBack) {
      fillRectPx(g, 10, ty + 1, 4, 1, CREAM_HI);
    }
  } else if (fishingApparel === 'apparel_denim_overalls') {
    // 怀旧水洗牛仔背带裤 + 奶油白内搭短袖 + 亮铜胸扣
    const dHi = parseHexRgba('#6d94bd');
    const dMid = parseHexRgba('#496f96');
    const dDark = parseHexRgba('#304c6b');
    fillRectPx(g, 8, ty + 1, 8, 7, CREAM_MID);
    fillRectPx(g, 8, ty + 1, 2, 7, CREAM_HI);
    fillRectPx(g, 6, armLY, 2, 4, CREAM_HI);
    fillRectPx(g, 16, armRY, 2, 4, CREAM_SHADE);
    // 背带裤主体与双肩带
    fillRectPx(g, 8, ty + 4, 8, 4, dMid);
    fillRectPx(g, 8, ty + 4, 2, 4, dHi);
    fillRectPx(g, 14, ty + 4, 2, 4, dDark);
    fillRectPx(g, 9, ty + 1, 2, 3, dMid);
    fillRectPx(g, 13, ty + 1, 2, 3, dDark);
    if (!isBack) {
      setPx(g, 9, ty + 4, GOLD_HI);
      setPx(g, 14, ty + 4, GOLD_HI);
      fillRectPx(g, 10, ty + 5, 4, 2, dHi);
    } else {
      // 背后交叉背带
      fillRectPx(g, 10, ty + 2, 4, 2, dDark);
      setPx(g, 11, ty + 3, dHi);
    }
  } else if (fishingApparel === 'apparel_silk_shawl') {
    // 绣花丝绸披肩：深绯红丝绸肩披 + 金丝星花刺绣滚边（可叠穿在原有服装外！）
    const sHi = parseHexRgba('#f43f5e');
    const sMid = parseHexRgba('#be123c');
    const sDark = parseHexRgba('#881337');
    if (isBack) {
      fillRectPx(g, 7, ty + 1, 10, 5, sMid);
      fillRectPx(g, 8, ty + 1, 6, 2, sHi);
      fillRectPx(g, 14, ty + 2, 3, 4, sDark);
      // 下摆金色绣花边
      fillRectPx(g, 7, ty + 6, 10, 1, GOLD_MID);
      setPx(g, 9, ty + 4, GOLD_HI);
      setPx(g, 12, ty + 3, GOLD_HI);
      setPx(g, 14, ty + 4, GOLD_HI);
    } else {
      fillRectPx(g, 7, ty + 1, 10, 3, sMid);
      fillRectPx(g, 8, ty + 1, 5, 1, sHi);
      fillRectPx(g, 7, ty + 4, 3, 3, sMid);
      fillRectPx(g, 14, ty + 4, 3, 3, sDark);
      // 胸前金丝刺绣与流苏
      setPx(g, 8, ty + 6, GOLD_HI);
      setPx(g, 15, ty + 6, GOLD_MID);
      setPx(g, 11, ty + 2, GOLD_HI);
      setPx(g, 12, ty + 2, GOLD_HI);
    }
  }
}

/** 钓获限定上装与绣花披肩（朝右 3/4 侧面） */
function paintFishingApparelTorsoSide(
  g: PixelGrid,
  ty: number,
  fishingApparel: string,
): void {
  if (fishingApparel === 'apparel_striped_sweater') {
    const navyMid = parseHexRgba('#243b6b');
    const navyHi = parseHexRgba('#3b5998');
    for (let row = 0; row < 7; row += 1) {
      const isStripe = row % 2 === 1;
      fillRectPx(g, 9, ty + 1 + row, 6, 1, isStripe ? CREAM_MID : navyMid);
      if (!isStripe) setPx(g, 10, ty + 1 + row, navyHi);
    }
    fillRectPx(g, 10, ty, 4, 1, navyHi);
  } else if (fishingApparel === 'apparel_denim_overalls') {
    const dHi = parseHexRgba('#6d94bd');
    const dMid = parseHexRgba('#496f96');
    fillRectPx(g, 9, ty + 1, 6, 7, CREAM_MID);
    fillRectPx(g, 9, ty + 4, 6, 4, dMid);
    fillRectPx(g, 10, ty + 4, 2, 4, dHi);
    fillRectPx(g, 11, ty + 1, 2, 3, dMid);
    setPx(g, 12, ty + 4, GOLD_HI);
  } else if (fishingApparel === 'apparel_silk_shawl') {
    const sHi = parseHexRgba('#f43f5e');
    const sMid = parseHexRgba('#be123c');
    const sDark = parseHexRgba('#881337');
    fillRectPx(g, 8, ty + 1, 7, 4, sMid);
    fillRectPx(g, 9, ty + 1, 4, 2, sHi);
    fillRectPx(g, 8, ty + 4, 3, 2, sDark);
    fillRectPx(g, 8, ty + 5, 7, 1, GOLD_MID);
    setPx(g, 11, ty + 3, GOLD_HI);
  }
}

/** 绘制正面或背面星露谷人物蓝图 */
function paintFrontOrBack(
  g: PixelGrid,
  isBack: boolean,
  walk: WalkFrame,
  blink: boolean,
  pal: CharPalette,
  outfit: string | null,
  hat: string | null,
  fishingApparel: string | null,
  hideLegs: boolean,
): void {
  const bobY = walk === 0 ? 0 : -1;

  // ---------- 1. 腿部与鞋靴（rows 26..31）----------
  if (!hideLegs) {
    const leftLift = walk === 1 ? -1 : 0;
    const rightLift = walk === 2 ? -1 : 0;

    // 左腿 + 左鞋
    fillRectPx(g, 8, 26 + leftLift, 3, 3, pal.pantsMid);
    setPx(g, 8, 26 + leftLift, pal.pantsHi);
    setPx(g, 10, 27 + leftLift, pal.pantsDark);
    paintFootFrontBack(g, 7, 29 + leftLift, fishingApparel);

    // 右腿 + 右鞋
    fillRectPx(g, 13, 26 + rightLift, 3, 3, pal.pantsMid);
    setPx(g, 13, 26 + rightLift, pal.pantsHi);
    setPx(g, 15, 27 + rightLift, pal.pantsDark);
    paintFootFrontBack(g, 13, 29 + rightLift, fishingApparel);
  }

  // ---------- 2. 躯干与手臂（rows 18..26）----------
  const ty = 18 + bobY;

  // 左右摆动双臂（与脚步反向摆动）
  const armLY = ty + 2 + (walk === 1 ? 1 : walk === 2 ? -1 : 0);
  const armRY = ty + 2 + (walk === 2 ? 1 : walk === 1 ? -1 : 0);
  fillRectPx(g, 6, armLY, 2, 4, pal.shirtHi);
  setPx(g, 7, armLY + 3, pal.shirtMid);
  fillRectPx(g, 6, armLY + 4, 2, 2, SKIN_MID);
  setPx(g, 6, armLY + 4, SKIN_LIGHT);

  fillRectPx(g, 16, armRY, 2, 4, pal.shirtDark);
  setPx(g, 16, armRY, pal.shirtMid);
  fillRectPx(g, 16, armRY + 4, 2, 2, SKIN_SHADE);
  setPx(g, 16, armRY + 4, SKIN_MID);

  // 圆润肩部与上衣主体
  fillRectPx(g, 8, ty + 1, 8, 7, pal.shirtMid);
  fillRectPx(g, 8, ty + 1, 2, 7, pal.shirtHi);
  fillRectPx(g, 14, ty + 1, 2, 7, pal.shirtDark);
  fillRectPx(g, 9, ty, 6, 1, pal.shirtHi);

  const fishingOverridesTorso =
    fishingApparel === 'apparel_striped_sweater' || fishingApparel === 'apparel_denim_overalls';

  // 领口 / 围巾 / 背带裤 / 商店服饰 / 钓获限定上装
  if (fishingOverridesTorso && fishingApparel) {
    paintFishingApparelTorsoFrontBack(g, ty, isBack, fishingApparel, armLY, armRY);
  } else if (!outfit) {
    if (pal.hasOveralls) {
      // 丹宁背带裤胸兜 + 金扣 + 暖色小围巾
      fillRectPx(g, 8, ty + 4, 8, 4, pal.pantsMid);
      fillRectPx(g, 8, ty + 4, 2, 4, pal.pantsHi);
      fillRectPx(g, 14, ty + 4, 2, 4, pal.pantsDark);
      fillRectPx(g, 9, ty + 1, 1, 4, pal.pantsMid);
      fillRectPx(g, 14, ty + 1, 1, 4, pal.pantsDark);
      if (!isBack) {
        setPx(g, 9, ty + 4, GOLD_HI);
        setPx(g, 14, ty + 4, GOLD_MID);
      }
      if (pal.hasScarf) {
        fillRectPx(g, 8, ty + 1, 8, 2, pal.scarfMid);
        fillRectPx(g, 9, ty + 1, 4, 1, pal.scarfHi);
        setPx(g, 15, ty + 2, pal.scarfDark);
        if (!isBack) {
          fillRectPx(g, 13, ty + 3, 2, 2, pal.scarfMid);
          setPx(g, 14, ty + 4, pal.scarfDark);
        }
      }
    } else {
      // 居民基础装：奶油立领 + 皮带金扣
      fillRectPx(g, 10, ty + 1, 4, 1, CREAM_HI);
      if (!isBack) {
        fillRectPx(g, 11, ty + 2, 2, 1, CREAM_MID);
      }
      fillRectPx(g, 8, ty + 6, 8, 1, BELT_LEATHER);
      if (!isBack) {
        fillRectPx(g, 11, ty + 6, 2, 1, GOLD_MID);
      }
    }
  } else {
    paintOutfitFrontBack(g, ty, isBack, outfit, armLY, armRY);
  }

  // 绣花丝绸披肩可优雅叠穿在任意上装/礼服之外
  if (fishingApparel === 'apparel_silk_shawl') {
    paintFishingApparelTorsoFrontBack(g, ty, isBack, fishingApparel, armLY, armRY);
  }

  // ---------- 3. 圆润可爱的星露谷头部与蓬松发丝（rows 6..17）----------
  const hy = 6 + bobY;

  if (isBack) {
    // 背面完整蓬松层次头发
    fillRectPx(g, 8, hy, 8, 1, pal.hairMid);
    fillRectPx(g, 7, hy + 1, 10, 1, pal.hairMid);
    fillRectPx(g, 6, hy + 2, 12, 8, pal.hairMid);
    fillRectPx(g, 7, hy + 10, 10, 2, pal.hairDark);
    // 顶部暖阳光泽高光带
    fillRectPx(g, 8, hy + 1, 6, 1, pal.hairHi);
    fillRectPx(g, 7, hy + 2, 7, 2, pal.hairHi);
    // 底部发尾分层层次
    fillRectPx(g, 6, hy + 8, 2, 2, pal.hairDark);
    fillRectPx(g, 16, hy + 8, 2, 2, pal.hairDark);
    setPx(g, 9, hy + 11, pal.hairMid);
    setPx(g, 14, hy + 11, pal.hairMid);
    // 耳尖与后颈微露
    setPx(g, 6, hy + 8, SKIN_SHADE);
    setPx(g, 17, hy + 8, SKIN_SHADE);
  } else {
    // 柔和圆润脸蛋（绝非方块！）
    fillRectPx(g, 7, hy + 4, 10, 6, SKIN_MID);
    fillRectPx(g, 8, hy + 10, 8, 2, SKIN_MID);
    // 左上肤色柔光 + 右下/下颌暖阴影
    fillRectPx(g, 8, hy + 5, 3, 2, SKIN_LIGHT);
    fillRectPx(g, 8, hy + 11, 8, 1, SKIN_SHADE);
    setPx(g, 16, hy + 9, SKIN_SHADE);

    // 蓬松多层像素发型（带顶部高光 + 自然斜刘海 + 修饰脸型鬓角）
    fillRectPx(g, 8, hy, 8, 1, pal.hairMid);
    fillRectPx(g, 7, hy + 1, 10, 2, pal.hairMid);
    fillRectPx(g, 6, hy + 3, 12, 3, pal.hairMid);
    // 顶部暖光高光带
    fillRectPx(g, 8, hy + 1, 6, 1, pal.hairHi);
    fillRectPx(g, 7, hy + 2, 6, 1, pal.hairHi);
    setPx(g, 8, hy + 3, pal.hairHi);
    // 右侧发梢暗部
    fillRectPx(g, 16, hy + 3, 2, 4, pal.hairDark);
    // 灵动不对称像素刘海
    setPx(g, 8, hy + 6, pal.hairMid);
    fillRectPx(g, 10, hy + 6, 3, 1, pal.hairMid);
    setPx(g, 11, hy + 7, pal.hairDark);
    setPx(g, 14, hy + 6, pal.hairDark);
    // 两侧鬓角碎发
    fillRectPx(g, 6, hy + 6, 2, 4, pal.hairMid);
    setPx(g, 6, hy + 9, pal.hairDark);
    fillRectPx(g, 16, hy + 6, 2, 4, pal.hairDark);

    // 灵动像素大眼（含白色高光点 + 眨眼帧）
    if (blink) {
      fillRectPx(g, 8, hy + 9, 2, 1, EYE_DARK);
      fillRectPx(g, 14, hy + 9, 2, 1, EYE_DARK);
    } else {
      // 左眼 2×2
      setPx(g, 8, hy + 8, WHITE);
      setPx(g, 9, hy + 8, EYE_DARK);
      setPx(g, 8, hy + 9, EYE_DARK);
      setPx(g, 9, hy + 9, EYE_IRIS);
      // 右眼 2×2
      setPx(g, 14, hy + 8, WHITE);
      setPx(g, 15, hy + 8, EYE_DARK);
      setPx(g, 14, hy + 9, EYE_DARK);
      setPx(g, 15, hy + 9, EYE_IRIS);
    }

    // 温暖淡粉腮红 + 可爱微笑
    setPx(g, 7, hy + 10, BLUSH);
    setPx(g, 16, hy + 10, BLUSH);
    fillRectPx(g, 11, hy + 10, 2, 1, MOUTH_SOFT);
  }

  // ---------- 4. 头顶帽子（四朝向精细对齐）----------
  if (hat) {
    paintHatFrontBack(g, hy, isBack, hat);
  }
}

/** 绘制朝右的 3/4 侧面星露谷人物蓝图（朝左直接水平镜像） */
function paintSideRight(
  g: PixelGrid,
  walk: WalkFrame,
  blink: boolean,
  pal: CharPalette,
  outfit: string | null,
  hat: string | null,
  fishingApparel: string | null,
  hideLegs: boolean,
): void {
  const bobY = walk === 0 ? 0 : -1;

  // ---------- 1. 侧面迈步腿与鞋靴 ----------
  if (!hideLegs) {
    if (walk === 0) {
      fillRectPx(g, 10, 26, 4, 3, pal.pantsMid);
      setPx(g, 10, 26, pal.pantsHi);
      setPx(g, 13, 27, pal.pantsDark);
      paintFootSide(g, 10, 29, 5, false, fishingApparel);
    } else {
      const frontShift = walk === 1 ? 2 : -2;
      const backShift = -frontShift;
      // 后腿（压暗）
      fillRectPx(g, 10 + backShift, 26, 3, 3, pal.pantsDark);
      paintFootSide(g, 10 + backShift, 29, 4, true, fishingApparel);
      // 前腿
      fillRectPx(g, 10 + frontShift, 26, 3, 3, pal.pantsMid);
      setPx(g, 10 + frontShift, 26, pal.pantsHi);
      paintFootSide(g, 10 + frontShift, 29, 5, false, fishingApparel);
    }
  }

  // ---------- 2. 侧面躯干与前后摆动手臂 ----------
  const ty = 18 + bobY;

  // 后臂微露（迈步时可见）
  if (walk !== 0) {
    const backArmX = walk === 1 ? 14 : 8;
    fillRectPx(g, backArmX, ty + 2, 2, 4, pal.shirtDark);
    fillRectPx(g, backArmX, ty + 6, 2, 1, SKIN_SHADE);
  }

  // 侧面圆润躯干
  fillRectPx(g, 9, ty + 1, 6, 7, pal.shirtMid);
  fillRectPx(g, 9, ty + 1, 2, 7, pal.shirtHi);
  fillRectPx(g, 14, ty + 1, 1, 7, pal.shirtDark);
  fillRectPx(g, 10, ty, 4, 1, pal.shirtHi);

  const fishingOverridesTorso =
    fishingApparel === 'apparel_striped_sweater' || fishingApparel === 'apparel_denim_overalls';

  if (fishingOverridesTorso && fishingApparel) {
    paintFishingApparelTorsoSide(g, ty, fishingApparel);
  } else if (!outfit) {
    if (pal.hasOveralls) {
      fillRectPx(g, 9, ty + 4, 6, 4, pal.pantsMid);
      fillRectPx(g, 9, ty + 4, 2, 4, pal.pantsHi);
      fillRectPx(g, 11, ty + 1, 2, 4, pal.pantsMid);
      setPx(g, 12, ty + 4, GOLD_HI);
      if (pal.hasScarf) {
        fillRectPx(g, 9, ty + 1, 6, 2, pal.scarfMid);
        fillRectPx(g, 10, ty + 1, 4, 1, pal.scarfHi);
        setPx(g, 8, ty + 2, pal.scarfDark);
        setPx(g, 8, ty + 3, pal.scarfMid);
      }
    } else {
      fillRectPx(g, 11, ty + 1, 3, 1, CREAM_HI);
      fillRectPx(g, 9, ty + 6, 6, 1, BELT_LEATHER);
      setPx(g, 13, ty + 6, GOLD_MID);
    }
  } else {
    paintOutfitSide(g, ty, outfit);
  }

  // 前景摆动手臂
  const armX = walk === 0 ? 10 : walk === 1 ? 8 : 12;
  const armCol =
    fishingApparel === 'apparel_striped_sweater'
      ? parseHexRgba('#243b6b')
      : fishingApparel === 'apparel_denim_overalls'
        ? CREAM_HI
        : outfit === 'outfit_tuxedo'
          ? parseHexRgba('#232638')
          : outfit === 'outfit_cyber'
            ? parseHexRgba('#2d2966')
            : outfit === 'outfit_hoodie'
              ? parseHexRgba('#2d8a5c')
              : outfit === 'outfit_barista'
                ? parseHexRgba('#6d3c1e')
                : pal.shirtHi;
  fillRectPx(g, armX, ty + 2, 2, 4, armCol);
  fillRectPx(g, armX, ty + 6, 2, 2, SKIN_MID);
  setPx(g, armX, ty + 6, SKIN_LIGHT);

  // 绣花丝绸披肩叠在肩臂外侧
  if (fishingApparel === 'apparel_silk_shawl') {
    paintFishingApparelTorsoSide(g, ty, fishingApparel);
  }

  // ---------- 3. 侧面精致头像（蓬松后发 + 柔和圆润侧颜 + 闪亮大眼）----------
  const hy = 6 + bobY;

  // 侧脸轮廓（圆润额头 + 柔和下颌）
  fillRectPx(g, 10, hy + 4, 7, 7, SKIN_MID);
  fillRectPx(g, 11, hy + 11, 5, 1, SKIN_SHADE);
  setPx(g, 16, hy + 10, SKIN_SHADE);
  fillRectPx(g, 11, hy + 5, 2, 2, SKIN_LIGHT);

  // 侧面蓬松头发（后脑勺圆润蓬起 + 自然斜刘海）
  fillRectPx(g, 8, hy, 8, 1, pal.hairMid);
  fillRectPx(g, 7, hy + 1, 10, 2, pal.hairMid);
  fillRectPx(g, 6, hy + 3, 11, 3, pal.hairMid);
  // 后脑勺发簇
  fillRectPx(g, 6, hy + 6, 5, 5, pal.hairMid);
  fillRectPx(g, 6, hy + 9, 3, 3, pal.hairDark);
  setPx(g, 10, hy + 10, pal.hairDark);
  // 顶部亮发带
  fillRectPx(g, 8, hy + 1, 6, 1, pal.hairHi);
  fillRectPx(g, 7, hy + 2, 6, 1, pal.hairHi);
  // 额前斜刘海
  fillRectPx(g, 14, hy + 5, 3, 2, pal.hairMid);
  setPx(g, 16, hy + 6, pal.hairDark);
  // 小耳朵
  setPx(g, 10, hy + 8, SKIN_MID);
  setPx(g, 10, hy + 9, SKIN_SHADE);

  // 侧面大眼 + 腮红
  if (blink) {
    fillRectPx(g, 14, hy + 9, 2, 1, EYE_DARK);
  } else {
    setPx(g, 14, hy + 8, WHITE);
    setPx(g, 15, hy + 8, EYE_DARK);
    setPx(g, 14, hy + 9, EYE_DARK);
    setPx(g, 15, hy + 9, EYE_IRIS);
  }
  setPx(g, 13, hy + 10, BLUSH);

  // ---------- 4. 侧面帽子 ----------
  if (hat) {
    paintHatSideRight(g, hy, hat);
  }
}

function paintOutfitFrontBack(
  g: PixelGrid,
  ty: number,
  isBack: boolean,
  outfit: string,
  armLY: number,
  armRY: number,
): void {
  if (outfit === 'outfit_apron') {
    // 画家帆布围裙 + 彩绘颜料点
    fillRectPx(g, 9, ty + 2, 6, 6, CREAM_HI);
    fillRectPx(g, 9, ty + 6, 6, 2, CREAM_MID);
    setPx(g, 9, ty + 1, CREAM_SHADE);
    setPx(g, 14, ty + 1, CREAM_SHADE);
    if (!isBack) {
      setPx(g, 10, ty + 4, parseHexRgba('#ef4444'));
      setPx(g, 13, ty + 5, parseHexRgba('#38bdf8'));
      setPx(g, 11, ty + 6, parseHexRgba('#fbbf24'));
    } else {
      // 背后蝴蝶结围裙带
      fillRectPx(g, 10, ty + 5, 4, 1, CREAM_SHADE);
      setPx(g, 11, ty + 6, CREAM_MID);
      setPx(g, 12, ty + 6, CREAM_MID);
    }
  } else if (outfit === 'outfit_barista') {
    // 暖棕咖啡师马甲 + 奶油衬衫 + 红领结
    const vestHi = parseHexRgba('#8f532c');
    const vestMid = parseHexRgba('#6d3c1e');
    const vestDark = parseHexRgba('#4c2712');
    fillRectPx(g, 8, ty + 1, 8, 7, vestMid);
    fillRectPx(g, 8, ty + 1, 2, 7, vestHi);
    fillRectPx(g, 14, ty + 1, 2, 7, vestDark);
    fillRectPx(g, 6, armLY, 2, 4, CREAM_HI);
    fillRectPx(g, 16, armRY, 2, 4, CREAM_MID);
    if (!isBack) {
      fillRectPx(g, 11, ty + 1, 2, 4, CREAM_HI);
      fillRectPx(g, 10, ty + 2, 4, 1, parseHexRgba('#dc2626'));
      setPx(g, 11, ty + 5, GOLD_MID);
      setPx(g, 12, ty + 6, GOLD_MID);
    }
  } else if (outfit === 'outfit_hoodie') {
    // 复古翡翠绿拼布连帽卫衣 + 奶油袋鼠兜
    const hHi = parseHexRgba('#45b378');
    const hMid = parseHexRgba('#2d8a5c');
    const hDark = parseHexRgba('#1d6342');
    fillRectPx(g, 8, ty + 1, 8, 7, hMid);
    fillRectPx(g, 8, ty + 1, 2, 7, hHi);
    fillRectPx(g, 14, ty + 1, 2, 7, hDark);
    fillRectPx(g, 6, armLY, 2, 4, hHi);
    fillRectPx(g, 16, armRY, 2, 4, hDark);
    if (!isBack) {
      fillRectPx(g, 9, ty + 5, 6, 2, CREAM_HI);
      fillRectPx(g, 10, ty + 2, 1, 2, CREAM_HI);
      fillRectPx(g, 13, ty + 2, 1, 2, CREAM_HI);
    } else {
      // 背后连衣帽折边
      fillRectPx(g, 9, ty + 1, 6, 3, hDark);
      fillRectPx(g, 10, ty + 1, 4, 2, hHi);
    }
  } else if (outfit === 'outfit_cyber') {
    // 赛博机能夹克 + 霓虹青粉滚边
    const cMid = parseHexRgba('#2d2966');
    const cDark = parseHexRgba('#1d1a45');
    const cyan = parseHexRgba('#22d3ee');
    const pink = parseHexRgba('#f472b6');
    fillRectPx(g, 8, ty + 1, 8, 7, cMid);
    fillRectPx(g, 14, ty + 1, 2, 7, cDark);
    fillRectPx(g, 8, ty + 1, 1, 7, cyan);
    fillRectPx(g, 15, ty + 1, 1, 7, cyan);
    fillRectPx(g, 6, armLY, 2, 4, cMid);
    setPx(g, 6, armLY + 2, cyan);
    fillRectPx(g, 16, armRY, 2, 4, cDark);
    setPx(g, 17, armRY + 2, cyan);
    if (!isBack) {
      fillRectPx(g, 10, ty + 3, 4, 1, pink);
      fillRectPx(g, 11, ty + 5, 2, 1, cyan);
    } else {
      fillRectPx(g, 10, ty + 3, 4, 2, pink);
    }
  } else if (outfit === 'outfit_tuxedo') {
    // 开幕酒会礼服 + 白衬衫 + 金领结 + 胸花
    const tHi = parseHexRgba('#34394f');
    const tMid = parseHexRgba('#1f2233');
    const tDark = parseHexRgba('#131521');
    fillRectPx(g, 8, ty + 1, 8, 7, tMid);
    fillRectPx(g, 8, ty + 1, 2, 7, tHi);
    fillRectPx(g, 14, ty + 1, 2, 7, tDark);
    fillRectPx(g, 6, armLY, 2, 4, tHi);
    fillRectPx(g, 16, armRY, 2, 4, tDark);
    if (!isBack) {
      fillRectPx(g, 10, ty + 1, 4, 5, WHITE);
      fillRectPx(g, 10, ty + 2, 4, 1, GOLD_MID);
      setPx(g, 13, ty + 3, parseHexRgba('#f43f5e'));
    } else {
      fillRectPx(g, 11, ty + 6, 2, 2, tDark);
    }
  }
}

function paintOutfitSide(g: PixelGrid, ty: number, outfit: string): void {
  if (outfit === 'outfit_apron') {
    fillRectPx(g, 11, ty + 2, 4, 6, CREAM_HI);
    fillRectPx(g, 11, ty + 6, 4, 2, CREAM_MID);
    setPx(g, 13, ty + 4, parseHexRgba('#ef4444'));
    setPx(g, 12, ty + 5, parseHexRgba('#38bdf8'));
  } else if (outfit === 'outfit_barista') {
    fillRectPx(g, 9, ty + 1, 6, 7, parseHexRgba('#6d3c1e'));
    fillRectPx(g, 13, ty + 1, 2, 3, CREAM_HI);
    setPx(g, 14, ty + 2, parseHexRgba('#dc2626'));
  } else if (outfit === 'outfit_hoodie') {
    fillRectPx(g, 9, ty + 1, 6, 7, parseHexRgba('#2d8a5c'));
    fillRectPx(g, 8, ty + 1, 2, 3, parseHexRgba('#1d6342')); // 背后帽子
    fillRectPx(g, 12, ty + 5, 3, 2, CREAM_HI);
  } else if (outfit === 'outfit_cyber') {
    fillRectPx(g, 9, ty + 1, 6, 7, parseHexRgba('#2d2966'));
    fillRectPx(g, 14, ty + 1, 1, 7, parseHexRgba('#22d3ee'));
    fillRectPx(g, 11, ty + 3, 3, 1, parseHexRgba('#f472b6'));
  } else if (outfit === 'outfit_tuxedo') {
    fillRectPx(g, 9, ty + 1, 6, 7, parseHexRgba('#1f2233'));
    fillRectPx(g, 13, ty + 1, 2, 4, WHITE);
    setPx(g, 14, ty + 2, GOLD_MID);
  }
}

function paintHatFrontBack(g: PixelGrid, hy: number, isBack: boolean, hat: string): void {
  if (hat === 'hat_beret') {
    // 经典斜戴画家红贝雷帽
    const rHi = parseHexRgba('#f06454');
    const rMid = parseHexRgba('#cc3228');
    const rDark = parseHexRgba('#8f1d18');
    fillRectPx(g, 11, hy - 4, 2, 1, rDark);
    fillRectPx(g, 7, hy - 3, 11, 2, rMid);
    fillRectPx(g, 6, hy - 1, 13, 3, rMid);
    fillRectPx(g, 8, hy - 3, 6, 2, rHi);
    fillRectPx(g, 6, hy + 1, 13, 1, rDark);
  } else if (hat === 'hat_cat_ears') {
    // 可爱霓虹粉猫耳发箍
    const pHi = parseHexRgba('#fbcfe8');
    const pMid = parseHexRgba('#f472b6');
    const pDark = parseHexRgba('#be185d');
    // 发箍弧带
    fillRectPx(g, 7, hy, 10, 1, pDark);
    // 左耳
    fillRectPx(g, 6, hy - 2, 4, 3, pMid);
    fillRectPx(g, 7, hy - 4, 2, 2, pMid);
    if (!isBack) fillRectPx(g, 7, hy - 2, 2, 2, pHi);
    // 右耳
    fillRectPx(g, 14, hy - 2, 4, 3, pMid);
    fillRectPx(g, 15, hy - 4, 2, 2, pMid);
    if (!isBack) fillRectPx(g, 15, hy - 2, 2, 2, pHi);
  } else if (hat === 'hat_visor') {
    // 赛博流光护目镜
    const cHi = parseHexRgba('#e0f2fe');
    const cMid = parseHexRgba('#38bdf8');
    const cDark = parseHexRgba('#0369a1');
    if (isBack) {
      fillRectPx(g, 6, hy + 7, 12, 2, parseHexRgba('#334155'));
    } else {
      fillRectPx(g, 6, hy + 7, 12, 3, cDark);
      fillRectPx(g, 7, hy + 7, 10, 2, cMid);
      fillRectPx(g, 8, hy + 7, 4, 1, cHi);
      setPx(g, 14, hy + 7, cHi);
    }
  } else if (hat === 'hat_crown') {
    // 精致 16-bit 像素金皇冠（含红绿宝石）
    fillRectPx(g, 7, hy - 1, 10, 3, GOLD_MID);
    fillRectPx(g, 7, hy + 1, 10, 1, GOLD_DARK);
    // 三个冠尖
    fillRectPx(g, 7, hy - 4, 2, 3, GOLD_HI);
    fillRectPx(g, 11, hy - 5, 2, 4, GOLD_HI);
    fillRectPx(g, 15, hy - 4, 2, 3, GOLD_MID);
    if (!isBack) {
      fillRectPx(g, 11, hy, 2, 1, parseHexRgba('#ef4444'));
      setPx(g, 8, hy, parseHexRgba('#38bdf8'));
      setPx(g, 15, hy, parseHexRgba('#38bdf8'));
    }
  }
  // 注：hat_sprout 带实时摇摆动画，直接在主绘制阶段以像素级绘制
}

function paintHatSideRight(g: PixelGrid, hy: number, hat: string): void {
  if (hat === 'hat_beret') {
    const rHi = parseHexRgba('#f06454');
    const rMid = parseHexRgba('#cc3228');
    const rDark = parseHexRgba('#8f1d18');
    fillRectPx(g, 10, hy - 4, 2, 1, rDark);
    fillRectPx(g, 6, hy - 3, 10, 2, rMid);
    fillRectPx(g, 5, hy - 1, 12, 3, rMid);
    fillRectPx(g, 7, hy - 3, 5, 2, rHi);
    fillRectPx(g, 5, hy + 1, 12, 1, rDark);
  } else if (hat === 'hat_cat_ears') {
    const pHi = parseHexRgba('#fbcfe8');
    const pMid = parseHexRgba('#f472b6');
    const pDark = parseHexRgba('#be185d');
    fillRectPx(g, 8, hy, 7, 1, pDark);
    fillRectPx(g, 9, hy - 3, 4, 3, pMid);
    fillRectPx(g, 10, hy - 4, 2, 2, pMid);
    fillRectPx(g, 11, hy - 2, 2, 2, pHi);
  } else if (hat === 'hat_visor') {
    fillRectPx(g, 6, hy + 7, 6, 2, parseHexRgba('#334155'));
    fillRectPx(g, 11, hy + 7, 6, 3, parseHexRgba('#0369a1'));
    fillRectPx(g, 12, hy + 7, 5, 2, parseHexRgba('#38bdf8'));
    fillRectPx(g, 13, hy + 7, 3, 1, parseHexRgba('#e0f2fe'));
  } else if (hat === 'hat_crown') {
    fillRectPx(g, 8, hy - 1, 8, 3, GOLD_MID);
    fillRectPx(g, 8, hy + 1, 8, 1, GOLD_DARK);
    fillRectPx(g, 8, hy - 4, 2, 3, GOLD_HI);
    fillRectPx(g, 11, hy - 5, 2, 4, GOLD_HI);
    fillRectPx(g, 14, hy - 4, 2, 3, GOLD_MID);
    setPx(g, 14, hy, parseHexRgba('#ef4444'));
  }
}

const spriteCache = new Map<string, HTMLCanvasElement>();

function getCachedAvatarCanvas(
  dir: TownDir,
  walk: WalkFrame,
  blink: boolean,
  avatarColor: string,
  isGuest: boolean,
  outfit: string | null,
  hat: string | null,
  fishingApparel: string | null,
  hideLegs: boolean,
): HTMLCanvasElement {
  // hat_sprout 动态摇摆不进缓存 key，避免产生过多缓存项
  const staticHat = hat && hat !== 'hat_sprout' ? hat : '';
  const key = `${dir}|${walk}|${blink ? 1 : 0}|${isGuest ? `g:${avatarColor}` : avatarColor}|${outfit ?? ''}|${staticHat}|${fishingApparel ?? ''}|${hideLegs ? 1 : 0}`;
  const hit = spriteCache.get(key);
  if (hit) return hit;

  const pal = resolvePalette(avatarColor, isGuest);
  let grid = createGrid();

  if (dir === 'down') {
    paintFrontOrBack(grid, false, walk, blink, pal, outfit, staticHat || null, fishingApparel, hideLegs);
  } else if (dir === 'up') {
    paintFrontOrBack(grid, true, walk, false, pal, outfit, staticHat || null, fishingApparel, hideLegs);
  } else if (dir === 'right') {
    paintSideRight(grid, walk, blink, pal, outfit, staticHat || null, fishingApparel, hideLegs);
  } else {
    paintSideRight(grid, walk, blink, pal, outfit, staticHat || null, fishingApparel, hideLegs);
    grid = mirrorGridX(grid);
  }

  applyOutline(grid);
  const canvas = gridToCanvas(grid);

  if (spriteCache.size >= CACHE_LIMIT) {
    const first = spriteCache.keys().next().value;
    if (first !== undefined) spriteCache.delete(first);
  }
  spriteCache.set(key, canvas);
  return canvas;
}

/** 脚下/周身光环 Aura（按 54–58px 新人物比例精修） */
function drawAura(ctx: CanvasRenderingContext2D, aura: string, now: number): void {
  const pulse = 0.68 + 0.32 * Math.sin(now * 0.005);
  ctx.save();
  const cy = 11;
  if (aura === 'aura_gold') {
    ctx.strokeStyle = `rgba(251, 191, 36, ${0.85 * pulse})`;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.ellipse(0, cy, 27, 11.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(251, 191, 36, ${0.20 * pulse})`;
    ctx.fill();
    for (let i = 0; i < 6; i += 1) {
      const a = now * 0.002 + (i * Math.PI) / 3;
      const mx = Math.cos(a) * 26;
      const my = cy + Math.sin(a) * 11 - ((now * 0.018 + i * 9) % 24);
      ctx.fillStyle = i % 2 === 0 ? '#fef3c7' : '#fbbf24';
      ctx.fillRect(mx - 1.5, my - 1.5, 3, 3);
    }
  } else if (aura === 'aura_neon') {
    ctx.strokeStyle = `rgba(192, 132, 252, ${0.9 * pulse})`;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.ellipse(0, cy, 25 + pulse * 3, 10.5 + pulse * 1.4, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(244, 114, 182, ${0.68 * pulse})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, cy, 19, 8, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (aura === 'aura_star') {
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.62)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, cy, 25, 10.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 6; i += 1) {
      const angle = now * 0.0023 + (i * Math.PI * 2) / 6;
      const sx = Math.cos(angle) * 25;
      const sy = cy + Math.sin(angle) * 10.5;
      ctx.fillStyle = '#fde047';
      ctx.fillRect(sx - 3, sy - 1, 6, 2);
      ctx.fillRect(sx - 1, sy - 3, 2, 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx - 1, sy - 1, 2, 2);
    }
  } else if (aura === 'aura_sakura') {
    ctx.strokeStyle = 'rgba(249, 168, 212, 0.42)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, cy, 24, 9.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 7; i += 1) {
      const a = now * 0.0017 + i * 0.9;
      const px = Math.cos(a) * 24;
      const py = cy - 4 + Math.sin(a * 1.3) * 10;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(249, 168, 212, 0.94)' : 'rgba(255, 241, 246, 0.94)';
      ctx.fillRect(px - 2.5, py - 1.5, 5, 3);
    }
  } else if (aura === 'aura_spark') {
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.88 * pulse})`;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.ellipse(0, cy, 25, 10.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 4; i += 1) {
      const a = -now * 0.0032 + (i * Math.PI) / 2;
      ctx.fillStyle = '#a5f3fc';
      ctx.fillRect(Math.cos(a) * 25 - 2, cy + Math.sin(a) * 10.5 - 2, 4, 4);
    }
  }
  ctx.restore();
}

/** 动态摇摆像素小嫩芽（与 2× 网格描边质感严格统一） */
function drawSproutHat(ctx: CanvasRenderingContext2D, bobPx: number, now: number): void {
  const sway = Math.round(Math.sin(now * 0.006) * 2.2);
  const baseY = -43 + bobPx;
  ctx.save();
  // 描边
  ctx.fillStyle = '#2f1c16';
  ctx.fillRect(-3, baseY - 12, 6, 12);
  ctx.fillRect(-13 + sway, baseY - 16, 12, 8);
  ctx.fillRect(1 + sway, baseY - 18, 12, 8);
  // 嫩茎
  ctx.fillStyle = '#2e8b3c';
  ctx.fillRect(-1, baseY - 10, 2, 10);
  // 左叶
  ctx.fillStyle = '#5ac24e';
  ctx.fillRect(-11 + sway, baseY - 14, 8, 4);
  ctx.fillStyle = '#9be86e';
  ctx.fillRect(-10 + sway, baseY - 14, 5, 2);
  // 右叶
  ctx.fillStyle = '#6ad156';
  ctx.fillRect(3 + sway, baseY - 16, 8, 4);
  ctx.fillStyle = '#b4f27c';
  ctx.fillRect(4 + sway, baseY - 16, 5, 2);
  ctx.restore();
}

/** 供渲染器计算头顶昵称/称号/聊天气泡垂直偏移的统一高度辅助 */
export function getAvatarOverlayTopOffset(hat: string | null): number {
  if (!hat) return 49;
  if (hat === 'hat_visor') return 49;
  if (hat === 'hat_sprout') return 62;
  return 58;
}

/**
 * 绘制星露谷风手绘像素小人（街区主画布与装扮商店试穿预览完全共用）
 * 脚底靴尖落于 y + 12，视觉身高 ~55px（宽 ~34px），与建筑门洞比例协调。
 */
export function drawStardewAvatar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  avatar: AvatarDrawInput,
  now: number,
  scale = 1,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // 4 拍行走节奏：站立 -> 左迈 -> 站立 -> 右迈（骑乘载具时保持自然坐姿/站姿）
  let walk: WalkFrame = 0;
  let bobPx = 0;
  if (avatar.moving && !avatar.seated) {
    const step = Math.floor(now / 155) % 4;
    walk = step === 1 ? 1 : step === 3 ? 2 : 0;
    bobPx = walk === 0 ? 0 : -2;
  } else {
    // 静止或骑乘时轻柔呼吸起伏
    bobPx = Math.sin(now * 0.0032) > 0.72 ? -1 : 0;
  }

  // 每 ~3.8 秒自然像素眨眼 130ms（按角色颜色错开相位，避免群像同步眨眼）
  const phaseSeed = (avatar.avatarColor?.charCodeAt(1) ?? 42) * 317;
  const blink = (!avatar.moving || Boolean(avatar.seated)) && (now + phaseSeed) % 3800 < 130;

  // 1. 脚下光环 Aura
  if (avatar.aura) {
    drawAura(ctx, avatar.aura, now);
  }

  // 2. 暖色调地面投影（贴合新人物宽度；骑乘载具时由载具统一绘制地面投影）
  if (!avatar.hideShadow) {
    ctx.fillStyle = 'rgba(47, 28, 22, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 12, 16.5, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. 离屏缓存的 24×34（48×68）像素角色精灵
  const sprite = getCachedAvatarCanvas(
    avatar.dir,
    walk,
    blink,
    avatar.avatarColor,
    Boolean(avatar.isGuest),
    avatar.outfit,
    avatar.hat,
    avatar.fishingApparel ?? null,
    Boolean(avatar.hideLegs),
  );
  ctx.imageSmoothingEnabled = false;
  // row 32（靴底描边）对应 canvas y = 66；对齐到局部坐标 y = +12 → top = 12 - 66 = -54
  ctx.drawImage(sprite, -24, -54 + (avatar.moving && !avatar.seated ? 0 : bobPx), 48, 68);

  // 4. 动态摇摆头顶小嫩芽
  if (avatar.hat === 'hat_sprout') {
    drawSproutHat(ctx, bobPx, now);
  }

  ctx.restore();
}
