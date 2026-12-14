// 2D 像素艺术街区地图数据：世界坐标、碰撞体、建筑、功能地标与交互命中检测
import type { TownBillboardSlot, TownJobDef } from '@/api/client';

export const TOWN_W = 2600;
export const TOWN_H = 1800;
export const TOWN_SPAWN = { x: 1300, y: 1020 } as const;
export const PLAYER_RADIUS = 16;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BuildingDef extends Rect {
  id: string;
  name: string;
  subtitle: string;
  roofColorDay: string;
  roofColorNight: string;
  wallColorDay: string;
  wallColorNight: string;
  accent: string;
  doorX: number;
  kind: 'museum' | 'shop' | 'studio' | 'arcade' | 'park';
}

export interface InteractiveSpot {
  id: string;
  kind: 'portal' | 'checkin' | 'jukebox' | 'notices' | 'shop' | 'job';
  label: string;
  hint: string;
  x: number;
  y: number;
  radius: number;
  color: string;
  route?: string;
  jobKey?: TownJobDef['key'];
}

export interface TeleportLandmark {
  id: string;
  name: string;
  x: number;
  y: number;
  color: string;
}

export const BUILDINGS: readonly BuildingDef[] = [
  {
    id: 'museum',
    name: 'AND888 美术馆',
    subtitle: '3D 公共展厅入口',
    x: 440,
    y: 130,
    w: 420,
    h: 255,
    doorX: 690,
    roofColorDay: '#d8cfc0',
    roofColorNight: '#2c273b',
    wallColorDay: '#efe9dc',
    wallColorNight: '#1d1a28',
    accent: '#e8734a',
    kind: 'museum',
  },
  {
    id: 'boutique',
    name: '像素潮品店',
    subtitle: '装扮 · 称号 · 光环',
    x: 1140,
    y: 145,
    w: 320,
    h: 225,
    doorX: 1300,
    roofColorDay: '#f1c27d',
    roofColorNight: '#35263d',
    wallColorDay: '#fbf3e4',
    wallColorNight: '#21192b',
    accent: '#f59e0b',
    kind: 'shop',
  },
  {
    id: 'studio',
    name: '霓虹画室',
    subtitle: '创作台直达',
    x: 1750,
    y: 130,
    w: 400,
    h: 255,
    doorX: 1990,
    roofColorDay: '#c9d8e8',
    roofColorNight: '#1d2d44',
    wallColorDay: '#edf3fa',
    wallColorNight: '#152033',
    accent: '#38bdf8',
    kind: 'studio',
  },
  {
    id: 'arcade',
    name: '街机游戏厅',
    subtitle: '多人小游戏直达',
    x: 1760,
    y: 1230,
    w: 390,
    h: 245,
    doorX: 1955,
    roofColorDay: '#d7c8e8',
    roofColorNight: '#321c47',
    wallColorDay: '#f2ecf9',
    wallColorNight: '#1e132d',
    accent: '#c084fc',
    kind: 'arcade',
  },
  {
    id: 'zoo-gate',
    name: '抽象动物园',
    subtitle: '草坪与涂鸦生灵',
    x: 340,
    y: 1255,
    w: 360,
    h: 150,
    doorX: 520,
    roofColorDay: '#a7d7b8',
    roofColorNight: '#1c3b34',
    wallColorDay: '#e8f5ec',
    wallColorNight: '#132824',
    accent: '#34d399',
    kind: 'park',
  },
];

/** 中心广场喷泉 */
export const FOUNTAIN: Rect = { x: 1236, y: 856, w: 128, h: 108 };

/** 公园生态水池 */
export const PARK_POND: Rect = { x: 370, y: 1515, w: 300, h: 145 };

/** 所有静态实体碰撞盒（建筑 + 喷泉 + 池塘） */
export const SOLID_RECTS: readonly Rect[] = [
  ...BUILDINGS.map((b) => ({ x: b.x + 6, y: b.y + 18, w: b.w - 12, h: b.h - 22 })),
  { x: FOUNTAIN.x + 8, y: FOUNTAIN.y + 8, w: FOUNTAIN.w - 16, h: FOUNTAIN.h - 16 },
  { x: PARK_POND.x + 12, y: PARK_POND.y + 12, w: PARK_POND.w - 24, h: PARK_POND.h - 24 },
];

/** 互动地标、街边亭子与 4 个打工点 */
export const INTERACTIVE_SPOTS: readonly InteractiveSpot[] = [
  // 四大站内页面传送门
  {
    id: 'portal-hall',
    kind: 'portal',
    label: '美术馆大门',
    hint: '前往 3D 展厅（/hall）',
    x: 690,
    y: 412,
    radius: 44,
    color: '#e8734a',
    route: '/hall',
  },
  {
    id: 'portal-studio',
    kind: 'portal',
    label: '霓虹画室',
    hint: '前往画布创作台（/studio）',
    x: 1990,
    y: 412,
    radius: 44,
    color: '#38bdf8',
    route: '/studio',
  },
  {
    id: 'portal-zoo',
    kind: 'portal',
    label: '动物园草坪',
    hint: '前往首页抽象动物园（/）',
    x: 520,
    y: 1435,
    radius: 46,
    color: '#34d399',
    route: '/',
  },
  {
    id: 'portal-arcade',
    kind: 'portal',
    label: '街机游戏厅',
    hint: '前往展厅多人小游戏（/hall）',
    x: 1955,
    y: 1502,
    radius: 46,
    color: '#c084fc',
    route: '/hall',
  },

  // 街区核心功能设施
  {
    id: 'kiosk-shop',
    kind: 'shop',
    label: '装扮精品店',
    hint: '试穿并购买帽子/称号/光环/服饰',
    x: 1300,
    y: 404,
    radius: 46,
    color: '#f59e0b',
  },
  {
    id: 'kiosk-checkin',
    kind: 'checkin',
    label: '每日打卡亭',
    hint: '每日连签领虚拟币（最高 120 币/天）',
    x: 1130,
    y: 1055,
    radius: 42,
    color: '#fbbf24',
  },
  {
    id: 'kiosk-jukebox',
    kind: 'jukebox',
    label: '街角点歌台',
    hint: '收听与点播全街区氛围音乐',
    x: 1470,
    y: 1055,
    radius: 42,
    color: '#ec4899',
  },
  {
    id: 'kiosk-notices',
    kind: 'notices',
    label: '涂鸦公告板',
    hint: '浏览与张贴彩色社区便利贴',
    x: 1300,
    y: 1170,
    radius: 44,
    color: '#38bdf8',
  },

  // 4 个打工点
  {
    id: 'job-gallery_guide',
    kind: 'job',
    jobKey: 'gallery_guide',
    label: '画廊导览站',
    hint: '打工赚 35 币（冷却 120s）',
    x: 920,
    y: 470,
    radius: 40,
    color: '#60a5fa',
  },
  {
    id: 'job-flyer_runner',
    kind: 'job',
    jobKey: 'flyer_runner',
    label: '街头派单点',
    hint: '打工赚 25 币（冷却 90s）',
    x: 1040,
    y: 880,
    radius: 40,
    color: '#fb923c',
  },
  {
    id: 'job-neon_fixer',
    kind: 'job',
    jobKey: 'neon_fixer',
    label: '霓虹维修箱',
    hint: '打工赚 45 币（冷却 180s）',
    x: 1680,
    y: 1320,
    radius: 40,
    color: '#c084fc',
  },
  {
    id: 'job-pixel_barista',
    kind: 'job',
    jobKey: 'pixel_barista',
    label: '像素咖啡摊',
    hint: '打工赚 30 币（冷却 120s）',
    x: 1560,
    y: 880,
    radius: 40,
    color: '#34d399',
  },
];

/** 迷你地图快速传送地标 */
export const TELEPORT_LANDMARKS: readonly TeleportLandmark[] = [
  { id: 'plaza', name: '中心广场', x: 1300, y: 1020, color: '#fbbf24' },
  { id: 'museum', name: '美术馆', x: 690, y: 440, color: '#e8734a' },
  { id: 'studio', name: '霓虹画室', x: 1990, y: 440, color: '#38bdf8' },
  { id: 'shop', name: '潮品店', x: 1300, y: 440, color: '#f59e0b' },
  { id: 'arcade', name: '游戏街区', x: 1955, y: 1545, color: '#c084fc' },
  { id: 'park', name: '动物园公园', x: 520, y: 1470, color: '#34d399' },
];

/** 静态装饰树木位置 */
export const TREES: ReadonlyArray<{ x: number; y: number; r: number }> = [
  { x: 160, y: 240, r: 26 },
  { x: 260, y: 310, r: 22 },
  { x: 960, y: 210, r: 24 },
  { x: 1040, y: 290, r: 22 },
  { x: 1550, y: 210, r: 24 },
  { x: 1640, y: 290, r: 22 },
  { x: 2300, y: 220, r: 26 },
  { x: 2420, y: 340, r: 24 },
  { x: 180, y: 610, r: 22 },
  { x: 2420, y: 610, r: 22 },
  { x: 180, y: 1180, r: 24 },
  { x: 240, y: 1350, r: 26 },
  { x: 230, y: 1560, r: 28 },
  { x: 840, y: 1360, r: 24 },
  { x: 920, y: 1540, r: 26 },
  { x: 1110, y: 1560, r: 24 },
  { x: 1480, y: 1560, r: 24 },
  { x: 2380, y: 1120, r: 22 },
  { x: 2420, y: 1480, r: 26 },
];

/** 街灯坐标 */
export const STREETLIGHTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 410, y: 822 },
  { x: 660, y: 822 },
  { x: 910, y: 822 },
  { x: 1690, y: 822 },
  { x: 1940, y: 822 },
  { x: 2190, y: 822 },
  { x: 1020, y: 740 },
  { x: 1580, y: 740 },
  { x: 1020, y: 1100 },
  { x: 1580, y: 1100 },
  { x: 1185, y: 540 },
  { x: 1415, y: 540 },
  { x: 1185, y: 1340 },
  { x: 1415, y: 1340 },
];

function overlapsAny(x: number, y: number, radius: number): boolean {
  if (x < 32 + radius || x > TOWN_W - 32 - radius || y < 32 + radius || y > TOWN_H - 32 - radius) {
    return true;
  }
  for (const r of SOLID_RECTS) {
    if (
      x + radius > r.x &&
      x - radius < r.x + r.w &&
      y + radius > r.y &&
      y - radius < r.y + r.h
    ) {
      return true;
    }
  }
  return false;
}

/** 纯 2D AABB 滑动碰撞（先解 X 轴再解 Y 轴，贴墙顺滑移动） */
export function moveWithCollision(
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius = PLAYER_RADIUS,
): { x: number; y: number } {
  let nx = x;
  let ny = y;
  if (dx !== 0 && !overlapsAny(x + dx, y, radius)) {
    nx = x + dx;
  }
  if (dy !== 0 && !overlapsAny(nx, y + dy, radius)) {
    ny = y + dy;
  }
  return { x: nx, y: ny };
}

export type InteractiveTarget =
  | { type: 'billboard'; slot: TownBillboardSlot }
  | { type: 'spot'; spot: InteractiveSpot };

/** 点击画布命中检测：优先广告牌，其次功能地标/打工点 */
export function hitTestInteractive(
  worldX: number,
  worldY: number,
  slots: readonly TownBillboardSlot[],
): InteractiveTarget | null {
  for (const slot of slots) {
    if (
      worldX >= slot.x - 6 &&
      worldX <= slot.x + slot.w + 6 &&
      worldY >= slot.y - 6 &&
      worldY <= slot.y + slot.h + 14
    ) {
      return { type: 'billboard', slot };
    }
  }
  for (const spot of INTERACTIVE_SPOTS) {
    if (Math.hypot(worldX - spot.x, worldY - spot.y) <= spot.radius + 10) {
      return { type: 'spot', spot };
    }
  }
  return null;
}

/** 查找角色附近最近的可互动目标（按 E 键快捷触发） */
export function findNearbyInteractive(
  px: number,
  py: number,
  slots: readonly TownBillboardSlot[],
): InteractiveTarget | null {
  let best: InteractiveTarget | null = null;
  let bestDist = Infinity;

  for (const spot of INTERACTIVE_SPOTS) {
    const dist = Math.hypot(px - spot.x, py - spot.y);
    if (dist <= spot.radius + 36 && dist < bestDist) {
      bestDist = dist;
      best = { type: 'spot', spot };
    }
  }

  for (const slot of slots) {
    const cx = slot.x + slot.w / 2;
    const cy = slot.y + slot.h / 2;
    const dx = Math.max(slot.x - px, 0, px - (slot.x + slot.w));
    const dy = Math.max(slot.y - py, 0, py - (slot.y + slot.h));
    const edgeDist = Math.hypot(dx, dy);
    if (edgeDist <= 64) {
      const centerDist = Math.hypot(px - cx, py - cy) * 0.5;
      if (centerDist < bestDist) {
        bestDist = centerDist;
        best = { type: 'billboard', slot };
      }
    }
  }

  return best;
}
