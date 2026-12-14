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

export interface GroundArea extends Rect {
  radius: number;
}

/**
 * 共享地表布局：主画布烘焙底图与迷你地图使用同一组真实坐标，
 * 改这里两侧会一起变，避免小地图与实际地形漂移。
 */
export const GROUND = {
  park: { x: 110, y: 1050, w: 900, h: 680, radius: 28 },
  arcade: { x: 1610, y: 1050, w: 880, h: 680, radius: 24 },
  northPlaza: { x: 160, y: 100, w: 2280, h: 520, radius: 24 },
  centralPlaza: { x: 960, y: 675, w: 680, h: 470, radius: 32 },
  parkPath: { x: 488, y: 1020, w: 64, h: 440, radius: 14 },
} satisfies Record<string, GroundArea>;

/** 东西向商业大道：人行道与沥青路 */
export const AVENUE = {
  sidewalk: { x: 90, y: 808, w: TOWN_W - 180, h: 200 },
  road: { x: 90, y: 834, w: TOWN_W - 180, h: 148 },
} satisfies Record<string, Rect>;

/** 南北向中轴大道：人行道与沥青路 */
export const AXIS = {
  sidewalk: { x: 1182, y: 370, w: 236, h: 1340 },
  road: { x: 1210, y: 390, w: 180, h: 1300 },
} satisfies Record<string, Rect>;

/** 地图分区标注（烘焙到地面，也是迷你地图的参照） */
export const DISTRICT_LABELS: ReadonlyArray<{ text: string; x: number; y: number }> = [
  { text: 'CENTRAL PLAZA · 中心艺术广场', x: 1300, y: 792 },
  { text: 'COMMERCIAL AVENUE · 西商业大道', x: 560, y: 913 },
  { text: 'COMMERCIAL AVENUE · 东商业大道', x: 2040, y: 913 },
  { text: 'ARCADE DISTRICT · 霓虹游戏街区', x: 1960, y: 1200 },
  { text: 'ZOO PARK · 抽象动物园公园', x: 520, y: 1230 },
];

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
  kind: 'portal' | 'checkin' | 'jukebox' | 'notices' | 'shop' | 'job' | 'fishing' | 'market';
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
    wallColorDay: '#4a3b66',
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

/** 动物园池塘北岸木质钓台（允许玩家自由走上去钓鱼） */
export const POND_FISHING_PIER: Rect = { x: 492, y: 1492, w: 56, h: 46 };

/** 与后端 townCatalog 同步的 18 块路边广告牌默认几何坐标（用于离线/首帧及单元测试碰撞） */
export interface BillboardFootprint extends Rect {
  id: string;
}

export const DEFAULT_BILLBOARD_SLOTS: readonly BillboardFootprint[] = [
  // 中心广场 LED 巨屏（2 块）
  { id: 'plaza-mega-west', x: 1010, y: 610, w: 230, h: 112 },
  { id: 'plaza-mega-east', x: 1360, y: 610, w: 230, h: 112 },
  // 商业大道灯箱（6 块）
  { id: 'ave-west-1', x: 240, y: 725, w: 154, h: 82 },
  { id: 'ave-west-2', x: 470, y: 725, w: 154, h: 82 },
  { id: 'ave-west-3', x: 700, y: 725, w: 154, h: 82 },
  { id: 'ave-east-1', x: 1746, y: 725, w: 154, h: 82 },
  { id: 'ave-east-2', x: 1976, y: 725, w: 154, h: 82 },
  { id: 'ave-east-3', x: 2206, y: 725, w: 154, h: 82 },
  // 美术馆前展板（4 块）
  { id: 'gallery-1', x: 316, y: 446, w: 132, h: 74 },
  { id: 'gallery-2', x: 510, y: 446, w: 132, h: 74 },
  { id: 'gallery-3', x: 716, y: 446, w: 132, h: 74 },
  { id: 'gallery-4', x: 1780, y: 446, w: 132, h: 74 },
  // 游戏街区霓虹牌（3 块）
  { id: 'arcade-1', x: 1740, y: 1085, w: 138, h: 76 },
  { id: 'arcade-2', x: 1960, y: 1085, w: 138, h: 76 },
  { id: 'arcade-3', x: 2210, y: 1240, w: 138, h: 76 },
  // 公园长廊海报（3 块）
  { id: 'park-1', x: 330, y: 1095, w: 118, h: 70 },
  { id: 'park-2', x: 540, y: 1095, w: 118, h: 70 },
  { id: 'park-3', x: 750, y: 1095, w: 118, h: 70 },
];

/** 将单块广告牌坐标转换为实体底座与立柱碰撞盒（保留上方屏幕空间以实现屋后/牌后 Y-Sorting 遮挡） */
export function getBillboardCollider(slot: Rect): Rect {
  return {
    x: slot.x + 4,
    y: slot.y + slot.h - 24,
    w: Math.max(24, slot.w - 8),
    h: 38,
  };
}

/** 点击广告牌或导航前往时，自动计算其正前方安全无碰撞站位 */
export function getBillboardFrontSpot(slot: Rect): { x: number; y: number } {
  return {
    x: Math.round(slot.x + slot.w / 2),
    y: Math.min(TOWN_H - 56, Math.round(slot.y + slot.h + 42)),
  };
}

/** 5 座主建筑实体碰撞盒（4 座主馆精确墙体地基 + 动物园门楼左右石柱与栅栏，留出宽敞拱门通道） */
export const BUILDING_SOLID_RECTS: readonly Rect[] = BUILDINGS.flatMap<Rect>((b) => {
  if (b.id === 'zoo-gate') {
    // 门楼居中拱门 doorX = 520，留出 x: 480..560（80px 净宽）供玩家沿公园石板路自由通行
    return [
      { x: b.x + 4, y: b.y + 65, w: b.doorX - 40 - (b.x + 4), h: b.h - 68 },
      { x: b.doorX + 40, y: b.y + 65, w: b.x + b.w - 4 - (b.doorX + 40), h: b.h - 68 },
    ];
  }
  return [{ x: b.x + 4, y: b.y + 34, w: b.w - 8, h: b.h - 36 }];
});

/** 公园生态池塘水面实体碰撞盒（拆分为左/右/南三段，为北岸木质钓台让出安全可站立区域） */
export const POND_WATER_SOLID_RECTS: readonly Rect[] = [
  {
    x: PARK_POND.x + 6,
    y: PARK_POND.y + 5,
    w: POND_FISHING_PIER.x - 2 - (PARK_POND.x + 6),
    h: PARK_POND.h - 11,
  },
  {
    x: POND_FISHING_PIER.x + POND_FISHING_PIER.w + 2,
    y: PARK_POND.y + 5,
    w: PARK_POND.x + PARK_POND.w - 6 - (POND_FISHING_PIER.x + POND_FISHING_PIER.w + 2),
    h: PARK_POND.h - 11,
  },
  {
    x: POND_FISHING_PIER.x - 2,
    y: POND_FISHING_PIER.y + POND_FISHING_PIER.h + 2,
    w: POND_FISHING_PIER.w + 4,
    h: PARK_POND.y + PARK_POND.h - 6 - (POND_FISHING_PIER.y + POND_FISHING_PIER.h + 2),
  },
];

/** 街区全部实体亭摊与打工点底座碰撞盒（确保门前/摊前留足互动触发区，不可穿摊而过） */
export const KIOSK_SOLID_RECTS: readonly Rect[] = [
  { x: 1278, y: 382, w: 44, h: 24 }, // 潮品店门前展示架
  { x: 1098, y: 1022, w: 64, h: 36 }, // 每日打卡亭
  { x: 1438, y: 1022, w: 64, h: 36 }, // 街角点歌台
  { x: 1262, y: 1142, w: 76, h: 30 }, // 涂鸦公告板
  { x: 1445, y: 1184, w: 80, h: 34 }, // 跳蚤集市摊位
  { x: 896, y: 444, w: 48, h: 30 }, // 画廊导览站
  { x: 1012, y: 854, w: 56, h: 30 }, // 街头派单车
  { x: 1654, y: 1294, w: 52, h: 30 }, // 霓虹维修箱
  { x: 1532, y: 854, w: 56, h: 30 }, // 像素咖啡摊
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
  {
    id: 'kiosk-market',
    kind: 'market',
    label: '跳蚤集市',
    hint: '逛玩家寄售摊位，买卖稀有鱼获、服饰与古董',
    x: 1485,
    y: 1215,
    radius: 48,
    color: '#f97316',
  },
  {
    id: 'pond_fishing',
    kind: 'fishing',
    label: '湖畔钓台',
    hint: '在动物园池塘抛竿钓鱼（鱼类 / 服饰 / 古董 / 奇物）',
    x: 520,
    y: 1500,
    radius: 56,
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
  { id: 'market', name: '跳蚤集市', x: 1485, y: 1248, color: '#f97316' },
  { id: 'fishing', name: '湖畔钓台', x: 520, y: 1492, color: '#38bdf8' },
  { id: 'museum', name: '美术馆', x: 690, y: 440, color: '#e8734a' },
  { id: 'studio', name: '霓虹画室', x: 1990, y: 440, color: '#38bdf8' },
  { id: 'shop', name: '潮品店', x: 1300, y: 440, color: '#f59e0b' },
  { id: 'arcade', name: '游戏街区', x: 1955, y: 1545, color: '#c084fc' },
  { id: 'park', name: '动物园公园', x: 520, y: 1455, color: '#34d399' },
];

/** 树木画法：橡树 / 金黄枫树 / 樱花树 / 常青松树，主画布与迷你地图共用坐标 */
export type TreeVariant = 'round' | 'maple' | 'pine' | 'blossom';

export interface TreeDef {
  x: number;
  y: number;
  r: number;
  variant: TreeVariant;
}

/** 静态装饰树木位置 */
export const TREES: ReadonlyArray<TreeDef> = [
  { x: 160, y: 240, r: 26, variant: 'pine' },
  { x: 260, y: 310, r: 22, variant: 'maple' },
  { x: 960, y: 210, r: 24, variant: 'round' },
  { x: 1040, y: 290, r: 22, variant: 'blossom' },
  { x: 1550, y: 210, r: 24, variant: 'pine' },
  { x: 1640, y: 290, r: 22, variant: 'maple' },
  { x: 2300, y: 220, r: 26, variant: 'round' },
  { x: 2420, y: 340, r: 24, variant: 'blossom' },
  { x: 180, y: 610, r: 22, variant: 'round' },
  { x: 2420, y: 610, r: 22, variant: 'pine' },
  { x: 180, y: 1180, r: 24, variant: 'pine' },
  { x: 240, y: 1350, r: 26, variant: 'maple' },
  { x: 230, y: 1560, r: 28, variant: 'round' },
  { x: 840, y: 1360, r: 24, variant: 'blossom' },
  { x: 920, y: 1540, r: 26, variant: 'round' },
  { x: 1110, y: 1560, r: 24, variant: 'pine' },
  { x: 1480, y: 1560, r: 24, variant: 'maple' },
  { x: 2380, y: 1120, r: 22, variant: 'round' },
  { x: 2420, y: 1480, r: 26, variant: 'blossom' },
];

/** 低矮灌木，增加公园与街角的植被层次 */
export const BUSHES: ReadonlyArray<{ x: number; y: number; r: number }> = [
  { x: 330, y: 1500, r: 18 },
  { x: 700, y: 1530, r: 16 },
  { x: 705, y: 1620, r: 14 },
  { x: 180, y: 430, r: 16 },
  { x: 260, y: 470, r: 12 },
  { x: 980, y: 1050, r: 12 },
  { x: 1615, y: 1050, r: 12 },
  { x: 1625, y: 1520, r: 14 },
  { x: 765, y: 1040, r: 14 },
];

/** 花圃：带边缘石，颜色在渲染时按主题调暗 */
export const FLOWER_BEDS: ReadonlyArray<Rect & { palette: readonly string[] }> = [
  { x: 160, y: 1100, w: 120, h: 56, palette: ['#f472b6', '#fbbf24', '#f8fafc'] },
  { x: 760, y: 1400, w: 120, h: 56, palette: ['#a78bfa', '#f472b6', '#fef08a'] },
  { x: 180, y: 1620, w: 140, h: 56, palette: ['#fb7185', '#fbbf24', '#f8fafc'] },
];

/** 街景小物件：全部为纯装饰，不参与碰撞，摆放在路缘和广场边缘 */
export type StreetPropKind =
  | 'bench'
  | 'planter'
  | 'hydrant'
  | 'bin'
  | 'cafe'
  | 'vending'
  | 'cabinet'
  | 'crates'
  | 'sign';

export interface StreetPropDef {
  id: string;
  kind: StreetPropKind;
  x: number;
  y: number;
}

export const STREET_PROPS: ReadonlyArray<StreetPropDef> = [
  { id: 'bench-plaza-west', kind: 'bench', x: 1055, y: 990 },
  { id: 'bench-plaza-east', kind: 'bench', x: 1500, y: 816 },
  { id: 'bench-park-north', kind: 'bench', x: 640, y: 1255 },
  { id: 'bench-park-south', kind: 'bench', x: 782, y: 1335 },
  { id: 'planter-plaza-nw', kind: 'planter', x: 944, y: 760 },
  { id: 'planter-plaza-ne', kind: 'planter', x: 1648, y: 760 },
  { id: 'planter-plaza-sw', kind: 'planter', x: 978, y: 1095 },
  { id: 'planter-plaza-se', kind: 'planter', x: 1618, y: 1095 },
  { id: 'cafe-plaza-east', kind: 'cafe', x: 1560, y: 990 },
  { id: 'hydrant-plaza-south', kind: 'hydrant', x: 1010, y: 1215 },
  { id: 'bin-arcade-west', kind: 'bin', x: 1670, y: 1090 },
  { id: 'cabinet-arcade-west', kind: 'cabinet', x: 1668, y: 1168 },
  { id: 'vending-arcade-east', kind: 'vending', x: 2200, y: 1180 },
  { id: 'crates-arcade-east', kind: 'crates', x: 2200, y: 1380 },
  { id: 'sign-park-path', kind: 'sign', x: 568, y: 1060 },
];

/** 树木树干底座碰撞盒 */
export const TREE_TRUNK_SOLID_RECTS: readonly Rect[] = TREES.map((t) => ({
  x: Math.round(t.x - 10),
  y: Math.round(t.y + t.r * 0.2),
  w: 20,
  h: Math.round(t.r * 0.55),
}));

/** 花坛实体碰撞盒 */
export const FLOWER_BED_SOLID_RECTS: readonly Rect[] = FLOWER_BEDS.map((bed) => ({
  x: bed.x + 4,
  y: bed.y + 4,
  w: bed.w - 8,
  h: bed.h - 8,
}));

/** 长椅与大型街景道具底座碰撞盒 */
export const STREET_PROP_SOLID_RECTS: readonly Rect[] = STREET_PROPS.flatMap<Rect>((p) => {
  if (p.kind === 'bench') return [{ x: p.x - 28, y: p.y - 14, w: 56, h: 16 }];
  if (p.kind === 'planter') return [{ x: p.x - 14, y: p.y - 14, w: 28, h: 16 }];
  if (p.kind === 'cafe') return [{ x: p.x - 22, y: p.y - 16, w: 44, h: 20 }];
  if (p.kind === 'vending' || p.kind === 'cabinet' || p.kind === 'crates') {
    return [{ x: p.x - 16, y: p.y - 14, w: 32, h: 16 }];
  }
  return [];
});

/** 除广告牌外的所有静态实体碰撞盒 */
export const STATIC_SOLID_RECTS: readonly Rect[] = [
  ...BUILDING_SOLID_RECTS,
  { x: FOUNTAIN.x + 8, y: FOUNTAIN.y + 8, w: FOUNTAIN.w - 16, h: FOUNTAIN.h - 16 },
  ...POND_WATER_SOLID_RECTS,
  ...KIOSK_SOLID_RECTS,
  ...TREE_TRUNK_SOLID_RECTS,
  ...FLOWER_BED_SOLID_RECTS,
  ...STREET_PROP_SOLID_RECTS,
];

/** 默认完整实体碰撞盒（含全部 5 座建筑、18 块路边广告牌、喷泉、池塘水面、亭摊、树干、花坛、长椅） */
export const SOLID_RECTS: readonly Rect[] = [
  ...STATIC_SOLID_RECTS,
  ...DEFAULT_BILLBOARD_SLOTS.map(getBillboardCollider),
];

let cachedSlotsRef: readonly Rect[] | null = null;
let cachedAllSolidRects: readonly Rect[] = SOLID_RECTS;

/** 获取当前场景全部实体碰撞盒（若传入实时广告牌列表则按其坐标动态生成） */
export function getAllSolidRects(slots?: readonly Rect[]): readonly Rect[] {
  if (!slots || slots.length === 0) return SOLID_RECTS;
  if (slots === cachedSlotsRef) return cachedAllSolidRects;
  cachedSlotsRef = slots;
  cachedAllSolidRects = [...STATIC_SOLID_RECTS, ...slots.map(getBillboardCollider)];
  return cachedAllSolidRects;
}

/** 街灯坐标 */
export const STREETLIGHTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 410, y: 822 },
  { x: 660, y: 822 },
  { x: 910, y: 822 },
  { x: 1690, y: 822 },
  { x: 1940, y: 822 },
  { x: 2190, y: 822 },
  { x: 986, y: 766 },
  { x: 1614, y: 766 },
  { x: 1020, y: 1100 },
  { x: 1580, y: 1100 },
  { x: 1185, y: 540 },
  { x: 1415, y: 540 },
  { x: 1185, y: 1340 },
  { x: 1415, y: 1340 },
];

function overlapsRects(
  x: number,
  y: number,
  radius: number,
  rects: readonly Rect[],
): boolean {
  if (x < 32 + radius || x > TOWN_W - 32 - radius || y < 32 + radius || y > TOWN_H - 32 - radius) {
    return true;
  }
  for (const r of rects) {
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

/** 校验某坐标是否严格位于无碰撞可通行空地上 */
export function isWalkablePoint(
  x: number,
  y: number,
  radius = PLAYER_RADIUS,
  slots?: readonly Rect[],
): boolean {
  return !overlapsRects(x, y, radius, getAllSolidRects(slots));
}

function clampAxisX(
  x: number,
  y: number,
  dx: number,
  radius: number,
  rects: readonly Rect[],
): number {
  const minX = 32 + radius;
  const maxX = TOWN_W - 32 - radius;
  let targetX = Math.max(minX, Math.min(maxX, x + dx));
  const EPS = 0.001;

  for (const r of rects) {
    if (y + radius <= r.y || y - radius >= r.y + r.h) continue;
    if (dx > 0) {
      if (x + radius <= r.x + EPS && targetX + radius > r.x) {
        targetX = Math.min(targetX, r.x - radius);
      } else if (targetX + radius > r.x && targetX - radius < r.x + r.w) {
        return x;
      }
    } else if (dx < 0) {
      if (x - radius >= r.x + r.w - EPS && targetX - radius < r.x + r.w) {
        targetX = Math.max(targetX, r.x + r.w + radius);
      } else if (targetX + radius > r.x && targetX - radius < r.x + r.w) {
        return x;
      }
    }
  }
  return targetX;
}

function clampAxisY(
  x: number,
  y: number,
  dy: number,
  radius: number,
  rects: readonly Rect[],
): number {
  const minY = 32 + radius;
  const maxY = TOWN_H - 32 - radius;
  let targetY = Math.max(minY, Math.min(maxY, y + dy));
  const EPS = 0.001;

  for (const r of rects) {
    if (x + radius <= r.x || x - radius >= r.x + r.w) continue;
    if (dy > 0) {
      if (y + radius <= r.y + EPS && targetY + radius > r.y) {
        targetY = Math.min(targetY, r.y - radius);
      } else if (targetY + radius > r.y && targetY - radius < r.y + r.h) {
        return y;
      }
    } else if (dy < 0) {
      if (y - radius >= r.y + r.h - EPS && targetY - radius < r.y + r.h) {
        targetY = Math.max(targetY, r.y + r.h + radius);
      } else if (targetY + radius > r.y && targetY - radius < r.y + r.h) {
        return y;
      }
    }
  }
  return targetY;
}

/**
 * 2D AABB 分步贴墙平滑滑动碰撞求解：
 * - 支持高速载具移动防穿模（自动按 <= 6px 步长细分）
 * - 先解 X 轴再解 Y 轴并贴齐墙边，斜向撞墙可顺滑沿边滑动、不卡角、不穿墙
 */
export function moveWithCollision(
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius = PLAYER_RADIUS,
  slots?: readonly Rect[],
): { x: number; y: number } {
  const rects = getAllSolidRects(slots);
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { x, y };

  const steps = Math.max(1, Math.ceil(dist / 6));
  const stepX = dx / steps;
  const stepY = dy / steps;

  let nx = x;
  let ny = y;
  for (let i = 0; i < steps; i += 1) {
    if (stepX !== 0) {
      nx = clampAxisX(nx, ny, stepX, radius, rects);
    }
    if (stepY !== 0) {
      ny = clampAxisY(nx, ny, stepY, radius, rects);
    }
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
  // 点击动物园池塘任意水域也可打开钓鱼弹窗
  if (
    worldX >= PARK_POND.x - 10 &&
    worldX <= PARK_POND.x + PARK_POND.w + 10 &&
    worldY >= PARK_POND.y - 16 &&
    worldY <= PARK_POND.y + PARK_POND.h + 10
  ) {
    const pondSpot = INTERACTIVE_SPOTS.find((s) => s.id === 'pond_fishing');
    if (pondSpot) return { type: 'spot', spot: pondSpot };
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

  // 走近动物园池塘四周岸边即可按 E 钓鱼
  const pondDx = Math.max(PARK_POND.x - px, 0, px - (PARK_POND.x + PARK_POND.w));
  const pondDy = Math.max(PARK_POND.y - py, 0, py - (PARK_POND.y + PARK_POND.h));
  const pondEdgeDist = Math.hypot(pondDx, pondDy);
  if (pondEdgeDist <= 42 && pondEdgeDist < bestDist) {
    const pondSpot = INTERACTIVE_SPOTS.find((s) => s.id === 'pond_fishing');
    if (pondSpot) {
      bestDist = pondEdgeDist;
      best = { type: 'spot', spot: pondSpot };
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
