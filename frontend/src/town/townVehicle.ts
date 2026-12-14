// 星露谷物语风 6 款街区像素载具引擎：四朝向逐像素蓝图 + 前后遮挡分层 + 离屏缓存 + 夜间车灯 + 尘土/星尘尾迹
import type { TownDir } from './townSocket';
import { drawStardewAvatar, type AvatarDrawInput } from './townAvatar';

export interface VehicleMeta {
  key: string;
  name: string;
  speedMultiplier: number;
  hasHeadlight: boolean;
  hasDualHeadlight?: boolean;
  trailKind: 'dust' | 'sparkle';
  riderOffsetY: number;
  hideLegs: boolean;
  hoverBob?: boolean;
  shadowRx: number;
  shadowRy: number;
  overlayExtraTop: number;
}

export const TOWN_VEHICLE_META: Record<string, VehicleMeta> = {
  vehicle_skateboard: {
    key: 'vehicle_skateboard',
    name: '街头像素滑板',
    speedMultiplier: 1.35,
    hasHeadlight: false,
    trailKind: 'dust',
    riderOffsetY: -6,
    hideLegs: false,
    shadowRx: 22,
    shadowRy: 7,
    overlayExtraTop: 6,
  },
  vehicle_bicycle: {
    key: 'vehicle_bicycle',
    name: '田园复古单车',
    speedMultiplier: 1.55,
    hasHeadlight: false,
    trailKind: 'dust',
    riderOffsetY: -10,
    hideLegs: false,
    shadowRx: 25,
    shadowRy: 8,
    overlayExtraTop: 10,
  },
  vehicle_scooter: {
    key: 'vehicle_scooter',
    name: '薄荷小电驴',
    speedMultiplier: 1.8,
    hasHeadlight: true,
    trailKind: 'dust',
    riderOffsetY: -9,
    hideLegs: false,
    shadowRx: 26,
    shadowRy: 8.5,
    overlayExtraTop: 9,
  },
  vehicle_vespa: {
    key: 'vehicle_vespa',
    name: '经典红色绵羊摩托',
    speedMultiplier: 2.0,
    hasHeadlight: true,
    trailKind: 'dust',
    riderOffsetY: -10,
    hideLegs: false,
    shadowRx: 27,
    shadowRy: 9,
    overlayExtraTop: 10,
  },
  vehicle_convertible: {
    key: 'vehicle_convertible',
    name: '复古敞篷老爷车',
    speedMultiplier: 2.2,
    hasHeadlight: true,
    hasDualHeadlight: true,
    trailKind: 'dust',
    riderOffsetY: -5,
    hideLegs: true,
    shadowRx: 34,
    shadowRy: 12,
    overlayExtraTop: 5,
  },
  vehicle_broom: {
    key: 'vehicle_broom',
    name: '星露魔法扫帚',
    speedMultiplier: 2.25,
    hasHeadlight: false,
    trailKind: 'sparkle',
    riderOffsetY: -13,
    hideLegs: false,
    hoverBob: true,
    shadowRx: 24,
    shadowRy: 7,
    overlayExtraTop: 14,
  },
};

export function getVehicleMeta(vehicleKey: string | null | undefined): VehicleMeta | null {
  if (!vehicleKey) return null;
  return TOWN_VEHICLE_META[vehicleKey] ?? null;
}

export function getVehicleSpeed(vehicleKey: string | null | undefined): number {
  return getVehicleMeta(vehicleKey)?.speedMultiplier ?? 1;
}

const GRID_W = 36;
const GRID_H = 28;
const CELL = 2; // 36×28 → 72×56 离屏画布，与 48×68 人物精灵严格匹配
const OUTLINE_RGBA: readonly [number, number, number, number] = [47, 28, 22, 255]; // #2f1c16

type RGBA = readonly [number, number, number, number];
type WheelFrame = 0 | 1;

interface PixelGrid {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

function hex(code: string, a = 255): RGBA {
  const c = code.replace('#', '');
  return [
    Number.parseInt(c.slice(0, 2), 16) || 0,
    Number.parseInt(c.slice(2, 4), 16) || 0,
    Number.parseInt(c.slice(4, 6), 16) || 0,
    a,
  ];
}

function createGrid(): PixelGrid {
  return { w: GRID_W, h: GRID_H, data: new Uint8ClampedArray(GRID_W * GRID_H * 4) };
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
  const dst = createGrid();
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

function hasAnyPixels(g: PixelGrid): boolean {
  for (let i = 3; i < g.data.length; i += 4) {
    if (g.data[i] > 0) return true;
  }
  return false;
}

function applyOutline(g: PixelGrid): void {
  const { w, h, data } = g;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = y * w + x;
      if (data[idx * 4 + 3] > 0) continue;
      const hit =
        (x > 0 && data[(idx - 1) * 4 + 3] > 0) ||
        (x + 1 < w && data[(idx + 1) * 4 + 3] > 0) ||
        (y > 0 && data[(idx - w) * 4 + 3] > 0) ||
        (y + 1 < h && data[(idx + w) * 4 + 3] > 0);
      if (hit) mask[idx] = 1;
    }
  }
  for (let i = 0; i < w * h; i += 1) {
    if (mask[i]) {
      const o = i * 4;
      data[o] = OUTLINE_RGBA[0];
      data[o + 1] = OUTLINE_RGBA[1];
      data[o + 2] = OUTLINE_RGBA[2];
      data[o + 3] = OUTLINE_RGBA[3];
    }
  }
}

function gridToCanvas(g: PixelGrid): HTMLCanvasElement | null {
  if (!hasAnyPixels(g)) return null;
  applyOutline(g);
  const small = document.createElement('canvas');
  small.width = g.w;
  small.height = g.h;
  const sctx = small.getContext('2d');
  if (sctx) {
    const img = sctx.createImageData(g.w, g.h);
    img.data.set(g.data);
    sctx.putImageData(img, 0, 0);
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

// 公共色板
const TIRE_DARK = hex('#2c2a30');
const TIRE_MID = hex('#45434d');
const RIM_LIGHT = hex('#e2e8f0');
const RIM_MID = hex('#94a3b8');
const CHROME_HI = hex('#f8fafc');
const CHROME_MID = hex('#cbd5e1');
const LAMP_WARM = hex('#fef08a');
const LAMP_CORE = hex('#ffffff');
const TAIL_RED = hex('#fb7185');
const SEAT_BROWN = hex('#854d27');
const SEAT_CREAM = hex('#f5e6c8');
const WOOD_HI = hex('#e6a964');
const WOOD_MID = hex('#b87438');
const GLASS_HI = hex('#e0f2fe');
const GLASS_MID = hex('#7dd3fc');

function drawWheelSide(g: PixelGrid, cx: number, cy: number, r: number, frame: WheelFrame, whitewall = false): void {
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      const d = Math.hypot(dx, dy);
      if (d <= r + 0.25) {
        if (d <= r - 1.3) {
          const isSpoke = frame === 0 ? dx === 0 || dy === 0 : Math.abs(dx) === Math.abs(dy);
          setPx(g, cx + dx, cy + dy, isSpoke ? RIM_LIGHT : whitewall ? CHROME_HI : RIM_MID);
        } else {
          setPx(g, cx + dx, cy + dy, dy < 0 ? TIRE_MID : TIRE_DARK);
        }
      }
    }
  }
}

interface VehicleLayers {
  back: HTMLCanvasElement | null;
  front: HTMLCanvasElement | null;
}

function paintVehicleGrids(
  vehicleKey: string,
  dir: 'down' | 'up' | 'right',
  frame: WheelFrame,
): { back: PixelGrid; front: PixelGrid } {
  const back = createGrid();
  const front = createGrid();
  const wShift = frame === 1 ? 1 : 0;

  if (vehicleKey === 'vehicle_skateboard') {
    const stripe = hex('#f97316');
    const accent = hex('#14b8a6');
    if (dir === 'right') {
      // 侧面滑板：双轮 + 翘尾枫木板面
      fillRectPx(back, 9, 22, 3, 3, stripe);
      fillRectPx(back, 24, 22, 3, 3, stripe);
      setPx(back, 10 + wShift, 23, CHROME_HI);
      setPx(back, 25 - wShift, 23, CHROME_HI);
      fillRectPx(back, 6, 19, 24, 3, WOOD_MID);
      fillRectPx(back, 7, 19, 22, 1, WOOD_HI);
      fillRectPx(back, 5, 18, 3, 2, WOOD_HI);
      fillRectPx(back, 28, 18, 3, 2, WOOD_HI);
      fillRectPx(back, 11, 20, 14, 1, accent);
    } else {
      // 正/背视图滑板
      fillRectPx(back, 12, 22, 3, 3, stripe);
      fillRectPx(back, 21, 22, 3, 3, stripe);
      setPx(back, 13, 23 + (wShift ? -1 : 0), CHROME_HI);
      setPx(back, 22, 23 + (wShift ? -1 : 0), CHROME_HI);
      fillRectPx(back, 11, 18, 14, 4, WOOD_MID);
      fillRectPx(back, 12, 18, 12, 1, WOOD_HI);
      fillRectPx(back, 14, 19, 8, 2, accent);
      fillRectPx(back, 16, 20, 4, 1, stripe);
    }
    return { back, front };
  }

  if (vehicleKey === 'vehicle_bicycle') {
    const fHi = hex('#4ade80');
    const fMid = hex('#16a34a');
    const fDark = hex('#15803d');
    const basket = hex('#d99a4e');
    const basketDark = hex('#9a6227');
    if (dir === 'right') {
      drawWheelSide(back, 9, 21, 4, frame);
      drawWheelSide(back, 27, 21, 4, frame);
      // 车架与鞍座
      fillRectPx(back, 9, 15, 15, 2, fMid);
      fillRectPx(back, 13, 12, 2, 9, fDark);
      fillRectPx(back, 23, 10, 2, 11, fHi);
      fillRectPx(back, 10, 11, 6, 2, SEAT_BROWN);
      // 前置藤编车筐与车把（前景遮挡更立体）
      fillRectPx(front, 22, 9, 5, 2, CHROME_MID);
      fillRectPx(front, 26, 11, 5, 4, basket);
      fillRectPx(front, 26, 14, 5, 1, basketDark);
      setPx(front, 28, 10, hex('#f472b6')); // 小花点缀
      setPx(front, 29, 10, LAMP_WARM);
    } else if (dir === 'down') {
      // 朝下：后轮在后，前轮/车把/藤编车筐在前景
      fillRectPx(back, 16, 18, 4, 7, TIRE_DARK);
      fillRectPx(back, 17, 19, 2, 5, RIM_MID);
      fillRectPx(front, 16, 17, 4, 8, TIRE_DARK);
      fillRectPx(front, 17, 19 + wShift, 2, 2, RIM_LIGHT);
      fillRectPx(front, 11, 10, 14, 2, CHROME_MID);
      fillRectPx(front, 10, 10, 2, 2, SEAT_BROWN);
      fillRectPx(front, 24, 10, 2, 2, SEAT_BROWN);
      fillRectPx(front, 14, 12, 8, 5, basket);
      fillRectPx(front, 14, 16, 8, 1, basketDark);
      setPx(front, 16, 11, hex('#f472b6'));
      setPx(front, 19, 11, LAMP_WARM);
    } else {
      // 朝上：车把与车筐在背层，车尾泥瓦与鞍座在前景
      fillRectPx(back, 11, 10, 14, 2, CHROME_MID);
      fillRectPx(back, 14, 11, 8, 4, basket);
      fillRectPx(front, 16, 18, 4, 7, TIRE_DARK);
      fillRectPx(front, 17, 20 + wShift, 2, 2, RIM_LIGHT);
      fillRectPx(front, 15, 16, 6, 3, fMid);
      fillRectPx(front, 15, 13, 6, 3, SEAT_BROWN);
    }
    return { back, front };
  }

  if (vehicleKey === 'vehicle_scooter' || vehicleKey === 'vehicle_vespa') {
    const isVespa = vehicleKey === 'vehicle_vespa';
    const bHi = isVespa ? hex('#f87171') : hex('#5eead4');
    const bMid = isVespa ? hex('#dc2626') : hex('#14b8a6');
    const bDark = isVespa ? hex('#991b1b') : hex('#0f766e');
    const seat = isVespa ? SEAT_CREAM : hex('#334155');

    if (dir === 'right') {
      drawWheelSide(back, 10, 21, 3, frame, isVespa);
      drawWheelSide(back, 26, 21, 3, frame, isVespa);
      // 车身底板与经典饱满尾壳
      fillRectPx(back, 6, 15, 13, 5, bMid);
      fillRectPx(back, 7, 15, 10, 2, bHi);
      fillRectPx(back, 6, 19, 13, 1, bDark);
      fillRectPx(back, 14, 19, 10, 3, bDark);
      fillRectPx(back, 9, 13, 9, 2, seat);
      // 尾灯
      fillRectPx(back, 5, 16, 2, 2, TAIL_RED);
      // 前挡风板、车把与暖光大灯（前景）
      fillRectPx(front, 23, 10, 5, 10, bMid);
      fillRectPx(front, 24, 10, 2, 9, bHi);
      fillRectPx(front, 21, 9, 5, 2, CHROME_MID);
      fillRectPx(front, 27, 11, 2, 3, LAMP_WARM);
      setPx(front, 28, 12, LAMP_CORE);
    } else if (dir === 'down') {
      // 朝下：饱满挡风前盾 + 圆形大灯在前景
      fillRectPx(back, 14, 19, 8, 6, TIRE_DARK);
      fillRectPx(front, 12, 11, 12, 11, bMid);
      fillRectPx(front, 13, 11, 4, 10, bHi);
      fillRectPx(front, 21, 12, 3, 9, bDark);
      fillRectPx(front, 10, 9, 16, 2, CHROME_MID);
      fillRectPx(front, 15, 20, 6, 5, TIRE_DARK);
      fillRectPx(front, 17, 21 + wShift, 2, 2, isVespa ? CHROME_HI : RIM_LIGHT);
      // 圆形车头大灯
      fillRectPx(front, 16, 11, 4, 4, CHROME_HI);
      fillRectPx(front, 17, 12, 2, 2, LAMP_WARM);
      setPx(front, 17, 12, LAMP_CORE);
    } else {
      // 朝上：车把在背层，圆润尾部与红尾灯在前景
      fillRectPx(back, 10, 9, 16, 2, CHROME_MID);
      fillRectPx(front, 12, 13, 12, 9, bMid);
      fillRectPx(front, 13, 13, 5, 4, bHi);
      fillRectPx(front, 13, 20, 10, 2, bDark);
      fillRectPx(front, 14, 12, 8, 2, seat);
      fillRectPx(front, 16, 20, 4, 5, TIRE_DARK);
      fillRectPx(front, 17, 21 + wShift, 2, 2, RIM_LIGHT);
      fillRectPx(front, 16, 16, 4, 2, TAIL_RED);
    }
    return { back, front };
  }

  if (vehicleKey === 'vehicle_convertible') {
    const cHi = hex('#fb7185');
    const cMid = hex('#e11d48');
    const cDark = hex('#9f1239');
    const stripe = hex('#fff7ed');
    const leather = hex('#92400e');

    if (dir === 'right') {
      // 复古敞篷老爷车侧面：人物稳坐座舱中，车门/挡风玻璃/车头在前景！
      // 背层：后排靠背与内舱
      fillRectPx(back, 8, 12, 11, 6, leather);
      fillRectPx(back, 6, 13, 24, 6, cDark);
      // 前景：修长红车身 + 奶油腰线 + 挡风玻璃 + 镀铬保险杠 + 双轮
      fillRectPx(front, 4, 14, 28, 7, cMid);
      fillRectPx(front, 5, 14, 26, 2, cHi);
      fillRectPx(front, 4, 17, 28, 1, stripe);
      fillRectPx(front, 4, 20, 28, 1, cDark);
      // 斜倾前挡风玻璃
      fillRectPx(front, 21, 9, 3, 5, CHROME_HI);
      fillRectPx(front, 22, 10, 2, 4, GLASS_MID);
      setPx(front, 22, 10, GLASS_HI);
      // 前后镀铬保险杠、头灯与尾灯
      fillRectPx(front, 3, 18, 2, 3, CHROME_HI);
      fillRectPx(front, 31, 18, 2, 3, CHROME_HI);
      fillRectPx(front, 31, 15, 2, 3, LAMP_WARM);
      setPx(front, 32, 16, LAMP_CORE);
      fillRectPx(front, 3, 15, 2, 2, TAIL_RED);
      // 经典白边复古大轮
      drawWheelSide(front, 10, 21, 3, frame, true);
      drawWheelSide(front, 26, 21, 3, frame, true);
    } else if (dir === 'down') {
      // 朝下：靠背在背层，风挡 + 引擎盖 + 镀铬进气格栅 + 双圆车灯在前景
      fillRectPx(back, 10, 10, 16, 6, leather);
      fillRectPx(front, 8, 12, 20, 12, cMid);
      fillRectPx(front, 9, 12, 18, 2, cHi);
      fillRectPx(front, 16, 14, 4, 9, stripe);
      // 挡风玻璃横条
      fillRectPx(front, 9, 10, 18, 4, CHROME_HI);
      fillRectPx(front, 10, 11, 16, 2, GLASS_MID);
      fillRectPx(front, 11, 11, 5, 1, GLASS_HI);
      // 双车头灯 + 镀铬格栅
      fillRectPx(front, 9, 18, 4, 3, LAMP_WARM);
      fillRectPx(front, 23, 18, 4, 3, LAMP_WARM);
      setPx(front, 10, 19, LAMP_CORE);
      setPx(front, 24, 19, LAMP_CORE);
      fillRectPx(front, 14, 19, 8, 3, CHROME_MID);
      fillRectPx(front, 15, 20, 6, 1, TIRE_DARK);
      // 镀铬前杠与左右车轮
      fillRectPx(front, 7, 22, 22, 2, CHROME_HI);
      fillRectPx(front, 7, 19, 3, 6, TIRE_DARK);
      fillRectPx(front, 26, 19, 3, 6, TIRE_DARK);
      setPx(front, 8, 21 + wShift, RIM_LIGHT);
      setPx(front, 27, 21 + wShift, RIM_LIGHT);
    } else {
      // 朝上：风挡在背层，车尾箱 + 奶油赛车条纹 + 双红尾灯在前景
      fillRectPx(back, 9, 10, 18, 4, CHROME_HI);
      fillRectPx(back, 10, 11, 16, 2, GLASS_MID);
      fillRectPx(front, 8, 13, 20, 11, cMid);
      fillRectPx(front, 9, 13, 18, 2, cHi);
      fillRectPx(front, 16, 13, 4, 9, stripe);
      fillRectPx(front, 9, 17, 4, 3, TAIL_RED);
      fillRectPx(front, 23, 17, 4, 3, TAIL_RED);
      fillRectPx(front, 14, 18, 8, 3, CHROME_HI); // 车牌
      fillRectPx(front, 7, 22, 22, 2, CHROME_HI);
      fillRectPx(front, 7, 19, 3, 6, TIRE_DARK);
      fillRectPx(front, 26, 19, 3, 6, TIRE_DARK);
    }
    return { back, front };
  }

  // vehicle_broom：星露魔法扫帚
  const strawHi = hex('#fef08a');
  const strawMid = hex('#eab308');
  const strawDark = hex('#a16207');
  const band = hex('#dc2626');
  const star = hex('#fde047');

  if (dir === 'right') {
    // 扫帚长木柄与尾部金黄帚穗（悬浮摆动）
    const sw = frame === 1 ? -1 : 0;
    fillRectPx(back, 11, 17, 14, 2, WOOD_MID);
    fillRectPx(back, 11, 17, 14, 1, WOOD_HI);
    // 扫帚尾束（左后）
    fillRectPx(back, 3, 15 + sw, 8, 6, strawMid);
    fillRectPx(back, 4, 15 + sw, 6, 2, strawHi);
    fillRectPx(back, 3, 19 + sw, 8, 2, strawDark);
    setPx(back, 2, 16 + sw, strawHi);
    setPx(back, 2, 19 + sw, strawMid);
    fillRectPx(back, 10, 16, 2, 4, band);
    setPx(back, 10, 17, star);
    // 前景：扫帚前柄与微光星芒饰头
    fillRectPx(front, 22, 16, 10, 2, WOOD_MID);
    fillRectPx(front, 22, 16, 9, 1, WOOD_HI);
    fillRectPx(front, 30, 15, 2, 3, star);
  } else if (dir === 'down') {
    fillRectPx(back, 15, 11, 6, 7, strawMid);
    fillRectPx(back, 16, 11, 4, 2, strawHi);
    fillRectPx(back, 16, 16, 4, 2, band);
    fillRectPx(front, 16, 17, 4, 8, WOOD_MID);
    fillRectPx(front, 17, 17, 2, 7, WOOD_HI);
    fillRectPx(front, 16, 23, 4, 2, star);
  } else {
    fillRectPx(back, 16, 10, 4, 7, WOOD_MID);
    fillRectPx(front, 16, 15, 4, 2, band);
    fillRectPx(front, 14, 17, 8, 7, strawMid);
    fillRectPx(front, 15, 17, 5, 3, strawHi);
    fillRectPx(front, 14, 22, 8, 2, strawDark);
    setPx(front, 17, 15, star);
  }
  return { back, front };
}

const vehicleCache = new Map<string, VehicleLayers>();

function getVehicleLayers(vehicleKey: string, dir: TownDir, frame: WheelFrame): VehicleLayers {
  const key = `${vehicleKey}|${dir}|${frame}`;
  const hit = vehicleCache.get(key);
  if (hit) return hit;

  const baseDir: 'down' | 'up' | 'right' = dir === 'left' ? 'right' : dir;
  let { back, front } = paintVehicleGrids(vehicleKey, baseDir, frame);
  if (dir === 'left') {
    back = mirrorGridX(back);
    front = mirrorGridX(front);
  }
  const layers: VehicleLayers = {
    back: gridToCanvas(back),
    front: gridToCanvas(front),
  };
  vehicleCache.set(key, layers);
  return layers;
}

/** 绘制载具行驶尾迹（尘土云团或魔法金色星尘） */
function drawVehicleTrail(
  ctx: CanvasRenderingContext2D,
  meta: VehicleMeta,
  dir: TownDir,
  now: number,
): void {
  const backDx = dir === 'left' ? 1 : dir === 'right' ? -1 : 0;
  const backDy = dir === 'up' ? 1 : dir === 'down' ? -1 : 0;

  ctx.save();
  const count = meta.trailKind === 'sparkle' ? 6 : 4;
  for (let i = 0; i < count; i += 1) {
    const p = (now * (meta.trailKind === 'sparkle' ? 0.0022 : 0.0028) + i / count) % 1;
    const dist = 16 + p * 26;
    const jitter = Math.sin(now * 0.012 + i * 2.3) * 4.5;
    const px = backDx * dist + (backDx === 0 ? jitter : 0);
    const py = 10 + backDy * (dist * 0.65) + (backDy === 0 ? jitter * 0.6 : 0) - p * 4;

    if (meta.trailKind === 'sparkle') {
      ctx.globalAlpha = (1 - p) * 0.92;
      ctx.fillStyle = i % 2 === 0 ? '#fef08a' : '#f59e0b';
      const sz = 2.5 + (1 - p) * 2.5;
      ctx.fillRect(px - sz, py - 1, sz * 2, 2);
      ctx.fillRect(px - 1, py - sz, 2, sz * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px - 1, py - 1, 2, 2);
    } else {
      ctx.globalAlpha = (1 - p) * 0.45;
      ctx.fillStyle = '#e7dcc4';
      const r = 2.5 + p * 4.5;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 夜间载具头灯柔和光锥 + 老爷车红尾灯光晕（供 renderer 暖光氛围层调用） */
export function drawVehicleHeadlightCone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: TownDir,
  vehicleKey: string | null | undefined,
  lightStrength: number,
): void {
  const meta = getVehicleMeta(vehicleKey);
  if (!meta?.hasHeadlight || lightStrength <= 0.12) return;

  ctx.save();
  ctx.translate(x, y + 4);
  const angle =
    dir === 'right' ? 0 : dir === 'down' ? Math.PI / 2 : dir === 'left' ? Math.PI : -Math.PI / 2;

  // 头灯光锥
  ctx.save();
  ctx.rotate(angle);
  const startX = meta.hasDualHeadlight ? 24 : 18;
  const coneLen = meta.hasDualHeadlight ? 116 : 92;
  const coneHalfW = meta.hasDualHeadlight ? 44 : 32;

  const grad = ctx.createLinearGradient(startX, 0, startX + coneLen, 0);
  grad.addColorStop(0, `rgba(255, 248, 200, ${0.42 * lightStrength})`);
  grad.addColorStop(0.55, `rgba(254, 240, 138, ${0.16 * lightStrength})`);
  grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(startX, meta.hasDualHeadlight ? -10 : -5);
  ctx.lineTo(startX + coneLen, -coneHalfW);
  ctx.lineTo(startX + coneLen, coneHalfW);
  ctx.lineTo(startX, meta.hasDualHeadlight ? 10 : 5);
  ctx.closePath();
  ctx.fill();

  // 老爷车双红尾灯光晕
  if (meta.hasDualHeadlight) {
    const tailGrad = ctx.createRadialGradient(-26, 0, 2, -26, 0, 24);
    tailGrad.addColorStop(0, `rgba(251, 113, 133, ${0.42 * lightStrength})`);
    tailGrad.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = tailGrad;
    ctx.beginPath();
    ctx.arc(-26, 0, 24, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();
}

export interface AvatarWithVehicleDrawInput extends AvatarDrawInput {
  vehicle?: string | null;
}

/**
 * 统一绘制星露谷角色（含可选骑乘载具与前后遮挡分层）：
 * 街区主画布与潮品店试骑预览完全共用。
 */
export function drawAvatarWithVehicle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  avatar: AvatarWithVehicleDrawInput,
  now: number,
  scale = 1,
): void {
  const meta = getVehicleMeta(avatar.vehicle);
  if (!meta) {
    drawStardewAvatar(ctx, x, y, avatar, now, scale);
    return;
  }

  const wheelFrame: WheelFrame = avatar.moving ? ((Math.floor(now / 110) % 2) as WheelFrame) : 0;
  const hoverBob = meta.hoverBob
    ? Math.sin(now * 0.0065) * 3.2
    : avatar.moving
      ? (wheelFrame === 1 ? -1.2 : 0)
      : 0;
  const layers = getVehicleLayers(meta.key, avatar.dir, wheelFrame);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // 1. 地面投影（随悬浮高度柔和缩放）
  ctx.fillStyle = 'rgba(47, 28, 22, 0.28)';
  ctx.beginPath();
  const shadowScale = meta.hoverBob ? 0.92 - Math.sin(now * 0.0065) * 0.06 : 1;
  ctx.ellipse(0, 13, meta.shadowRx * shadowScale, meta.shadowRy * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. 移动尾迹粒子（在车体下方/后方）
  if (avatar.moving || meta.trailKind === 'sparkle') {
    drawVehicleTrail(ctx, meta, avatar.dir, now);
  }

  // 3. 载具后层（位于角色身下/背后）
  ctx.imageSmoothingEnabled = false;
  if (layers.back) {
    ctx.drawImage(layers.back, -36, -34 + hoverBob, 72, 56);
  }

  // 4. 骑手角色（自动上抬骑姿；敞篷车内隐藏下半身腿靴）
  drawStardewAvatar(
    ctx,
    0,
    meta.riderOffsetY + hoverBob,
    {
      ...avatar,
      seated: true,
      hideLegs: meta.hideLegs,
      hideShadow: true,
    },
    now,
    1,
  );

  // 5. 载具前层（车门、挡风玻璃、前车篮、大灯挡板自然遮挡骑手下半身）
  if (layers.front) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(layers.front, -36, -34 + hoverBob, 72, 56);
  }

  ctx.restore();
}
