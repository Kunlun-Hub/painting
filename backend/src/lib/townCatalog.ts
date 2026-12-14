// 2D 像素艺术街区权威目录：地图尺寸、18 块预置广告位、打工岗位、装扮商店、点歌台曲目
import type { Db } from '../db.js';

export const TOWN_WORLD = {
  width: 2600,
  height: 1800,
  spawnX: 1300,
  spawnY: 1020,
} as const;

export const TOWN_INITIAL_COINS = 100;
export const TOWN_DAILY_WORK_LIMIT = 12;
export const TOWN_JUKEBOX_COST = 20;
export const TOWN_JUKEBOX_DURATION_MS = 90_000;

export type BillboardTier = 'mega' | 'large' | 'standard' | 'poster';
export type BillboardZone = 'plaza' | 'avenue' | 'gallery' | 'arcade' | 'park';

export interface BillboardSlotDef {
  id: string;
  name: string;
  zone: BillboardZone;
  zoneLabel: string;
  tier: BillboardTier;
  x: number;
  y: number;
  w: number;
  h: number;
  price_coins: number;
  duration_days: number;
  sort_order: number;
}

export const TOWN_BILLBOARD_SLOTS: readonly BillboardSlotDef[] = [
  // 中心广场 LED 巨屏（2 块）
  {
    id: 'plaza-mega-west',
    name: '中心广场西侧巨屏',
    zone: 'plaza',
    zoneLabel: '中心广场',
    tier: 'mega',
    x: 1010,
    y: 610,
    w: 230,
    h: 112,
    price_coins: 500,
    duration_days: 7,
    sort_order: 1,
  },
  {
    id: 'plaza-mega-east',
    name: '中心广场东侧巨屏',
    zone: 'plaza',
    zoneLabel: '中心广场',
    tier: 'mega',
    x: 1360,
    y: 610,
    w: 230,
    h: 112,
    price_coins: 500,
    duration_days: 7,
    sort_order: 2,
  },

  // 商业大道灯箱（6 块）
  {
    id: 'ave-west-1',
    name: '西商业大道 1 号灯箱',
    zone: 'avenue',
    zoneLabel: '商业大道',
    tier: 'large',
    x: 240,
    y: 725,
    w: 154,
    h: 82,
    price_coins: 260,
    duration_days: 5,
    sort_order: 3,
  },
  {
    id: 'ave-west-2',
    name: '西商业大道 2 号灯箱',
    zone: 'avenue',
    zoneLabel: '商业大道',
    tier: 'large',
    x: 470,
    y: 725,
    w: 154,
    h: 82,
    price_coins: 260,
    duration_days: 5,
    sort_order: 4,
  },
  {
    id: 'ave-west-3',
    name: '西商业大道 3 号灯箱',
    zone: 'avenue',
    zoneLabel: '商业大道',
    tier: 'large',
    x: 700,
    y: 725,
    w: 154,
    h: 82,
    price_coins: 280,
    duration_days: 5,
    sort_order: 5,
  },
  {
    id: 'ave-east-1',
    name: '东商业大道 1 号灯箱',
    zone: 'avenue',
    zoneLabel: '商业大道',
    tier: 'large',
    x: 1746,
    y: 725,
    w: 154,
    h: 82,
    price_coins: 280,
    duration_days: 5,
    sort_order: 6,
  },
  {
    id: 'ave-east-2',
    name: '东商业大道 2 号灯箱',
    zone: 'avenue',
    zoneLabel: '商业大道',
    tier: 'large',
    x: 1976,
    y: 725,
    w: 154,
    h: 82,
    price_coins: 260,
    duration_days: 5,
    sort_order: 7,
  },
  {
    id: 'ave-east-3',
    name: '东商业大道 3 号灯箱',
    zone: 'avenue',
    zoneLabel: '商业大道',
    tier: 'large',
    x: 2206,
    y: 725,
    w: 154,
    h: 82,
    price_coins: 260,
    duration_days: 5,
    sort_order: 8,
  },

  // 美术馆前展板（4 块）
  {
    id: 'gallery-1',
    name: '美术馆西廊展板',
    zone: 'gallery',
    zoneLabel: '美术馆前',
    tier: 'standard',
    x: 316,
    y: 446,
    w: 132,
    h: 74,
    price_coins: 180,
    duration_days: 5,
    sort_order: 9,
  },
  {
    id: 'gallery-2',
    name: '美术馆正门左展板',
    zone: 'gallery',
    zoneLabel: '美术馆前',
    tier: 'standard',
    x: 510,
    y: 446,
    w: 132,
    h: 74,
    price_coins: 200,
    duration_days: 5,
    sort_order: 10,
  },
  {
    id: 'gallery-3',
    name: '美术馆正门右展板',
    zone: 'gallery',
    zoneLabel: '美术馆前',
    tier: 'standard',
    x: 716,
    y: 446,
    w: 132,
    h: 74,
    price_coins: 200,
    duration_days: 5,
    sort_order: 11,
  },
  {
    id: 'gallery-4',
    name: '霓虹画室前展板',
    zone: 'gallery',
    zoneLabel: '美术馆前',
    tier: 'standard',
    x: 1780,
    y: 446,
    w: 132,
    h: 74,
    price_coins: 180,
    duration_days: 5,
    sort_order: 12,
  },

  // 游戏街区霓虹牌（3 块）
  {
    id: 'arcade-1',
    name: '街机巷口霓虹牌',
    zone: 'arcade',
    zoneLabel: '游戏街区',
    tier: 'standard',
    x: 1740,
    y: 1085,
    w: 138,
    h: 76,
    price_coins: 220,
    duration_days: 5,
    sort_order: 13,
  },
  {
    id: 'arcade-2',
    name: '电玩城正门霓虹牌',
    zone: 'arcade',
    zoneLabel: '游戏街区',
    tier: 'standard',
    x: 1960,
    y: 1085,
    w: 138,
    h: 76,
    price_coins: 220,
    duration_days: 5,
    sort_order: 14,
  },
  {
    id: 'arcade-3',
    name: '电玩街角竖屏霓虹',
    zone: 'arcade',
    zoneLabel: '游戏街区',
    tier: 'standard',
    x: 2210,
    y: 1240,
    w: 138,
    h: 76,
    price_coins: 200,
    duration_days: 5,
    sort_order: 15,
  },

  // 公园长廊海报（3 块）
  {
    id: 'park-1',
    name: '动物园西径海报架',
    zone: 'park',
    zoneLabel: '公园长廊',
    tier: 'poster',
    x: 330,
    y: 1095,
    w: 118,
    h: 70,
    price_coins: 120,
    duration_days: 3,
    sort_order: 16,
  },
  {
    id: 'park-2',
    name: '动物园中心海报架',
    zone: 'park',
    zoneLabel: '公园长廊',
    tier: 'poster',
    x: 540,
    y: 1095,
    w: 118,
    h: 70,
    price_coins: 120,
    duration_days: 3,
    sort_order: 17,
  },
  {
    id: 'park-3',
    name: '动物园东径海报架',
    zone: 'park',
    zoneLabel: '公园长廊',
    tier: 'poster',
    x: 750,
    y: 1095,
    w: 118,
    h: 70,
    price_coins: 140,
    duration_days: 3,
    sort_order: 18,
  },
];

export interface TownJobDef {
  key: 'gallery_guide' | 'flyer_runner' | 'neon_fixer' | 'pixel_barista';
  name: string;
  description: string;
  actionLabel: string;
  rewardCoins: number;
  cooldownSec: number;
  x: number;
  y: number;
  color: string;
}

export const TOWN_JOBS: readonly TownJobDef[] = [
  {
    key: 'gallery_guide',
    name: '画廊导览',
    description: '在美术馆门口为游客讲解像素与文字艺术',
    actionLabel: '整理导览词',
    rewardCoins: 35,
    cooldownSec: 120,
    x: 920,
    y: 470,
    color: '#60a5fa',
  },
  {
    key: 'flyer_runner',
    name: '街头派单',
    description: '沿着商业大道派发最新展览传单',
    actionLabel: '分发传单',
    rewardCoins: 25,
    cooldownSec: 90,
    x: 1040,
    y: 880,
    color: '#fb923c',
  },
  {
    key: 'neon_fixer',
    name: '霓虹维修',
    description: '校准游戏街区闪烁的霓虹灯管线路',
    actionLabel: '校准电路',
    rewardCoins: 45,
    cooldownSec: 180,
    x: 1680,
    y: 1320,
    color: '#c084fc',
  },
  {
    key: 'pixel_barista',
    name: '像素咖啡师',
    description: '在广场东角摊位拉花出品手冲像素拿铁',
    actionLabel: '制作拉花',
    rewardCoins: 30,
    cooldownSec: 120,
    x: 1560,
    y: 880,
    color: '#34d399',
  },
];

export const TOWN_JOB_MAP = new Map<string, TownJobDef>(TOWN_JOBS.map((j) => [j.key, j]));

export type CosmeticCategory = 'hat' | 'title' | 'aura' | 'outfit' | 'vehicle';

export interface TownCosmeticDef {
  key: string;
  category: CosmeticCategory;
  name: string;
  description: string;
  price: number;
  previewColor: string;
  /** 仅称号类有展示文字 */
  badgeText?: string;
  /** 仅载具类有移速倍率 */
  speedMultiplier?: number;
  /** 仅载具类夜间车灯标记 */
  hasHeadlight?: boolean;
  /** 仅载具类移动尾迹粒子风格 */
  trailKind?: 'dust' | 'sparkle';
}

export const TOWN_COSMETICS: readonly TownCosmeticDef[] = [
  // 帽子 hat
  {
    key: 'hat_sprout',
    category: 'hat',
    name: '头顶小嫩芽',
    description: '充满灵感生机的像素小草芽',
    price: 60,
    previewColor: '#4ade80',
  },
  {
    key: 'hat_beret',
    category: 'hat',
    name: '画家红贝雷',
    description: '艺术街区经典画家斜戴贝雷帽',
    price: 90,
    previewColor: '#ef4444',
  },
  {
    key: 'hat_cat_ears',
    category: 'hat',
    name: '霓虹猫耳',
    description: '夜色下微亮的可爱猫耳发箍',
    price: 150,
    previewColor: '#f472b6',
  },
  {
    key: 'hat_visor',
    category: 'hat',
    name: '赛博护目镜',
    description: '电玩街区潮人标配流光护目镜',
    price: 220,
    previewColor: '#38bdf8',
  },
  {
    key: 'hat_crown',
    category: 'hat',
    name: '像素金皇冠',
    description: '闪耀广场的尊贵 8-bit 黄金王冠',
    price: 360,
    previewColor: '#fbbf24',
  },

  // 称号 title
  {
    key: 'title_wanderer',
    category: 'title',
    name: '街区漫游者',
    description: '熟悉每一条街巷的悠闲旅人',
    price: 60,
    previewColor: '#94a3b8',
    badgeText: '街区漫游者',
  },
  {
    key: 'title_barista',
    category: 'title',
    name: '像素咖啡控',
    description: '每天一杯手冲拿铁才能开工',
    price: 120,
    previewColor: '#f59e0b',
    badgeText: '像素咖啡控',
  },
  {
    key: 'title_dreamer',
    category: 'title',
    name: '霓虹造梦师',
    description: '把夜晚画进像素里的造梦者',
    price: 200,
    previewColor: '#a78bfa',
    badgeText: '霓虹造梦师',
  },
  {
    key: 'title_curator',
    category: 'title',
    name: '首席策展人',
    description: '眼光独到的街区艺术品鉴家',
    price: 320,
    previewColor: '#38bdf8',
    badgeText: '首席策展人',
  },
  {
    key: 'title_tycoon',
    category: 'title',
    name: '广告大亨',
    description: '坐拥商业大道焦点广告位的传奇人物',
    price: 480,
    previewColor: '#fbbf24',
    badgeText: '广告大亨',
  },

  // 光环 aura
  {
    key: 'aura_sakura',
    category: 'aura',
    name: '樱花微风',
    description: '脚下飘起淡淡粉色花瓣粒子',
    price: 220,
    previewColor: '#f9a8d4',
  },
  {
    key: 'aura_star',
    category: 'aura',
    name: '星尘光环',
    description: '环绕旋转的暖色星尘圆环',
    price: 260,
    previewColor: '#fde047',
  },
  {
    key: 'aura_spark',
    category: 'aura',
    name: '电玩火花',
    description: '跃动的像素青色电流特效',
    price: 320,
    previewColor: '#22d3ee',
  },
  {
    key: 'aura_neon',
    category: 'aura',
    name: '赛博脉冲',
    description: '紫粉双色渐变脉冲光圈',
    price: 420,
    previewColor: '#c084fc',
  },
  {
    key: 'aura_gold',
    category: 'aura',
    name: '黄金气场',
    description: '全街区最耀眼的金色柔光环',
    price: 600,
    previewColor: '#f59e0b',
  },

  // 服饰 outfit
  {
    key: 'outfit_apron',
    category: 'outfit',
    name: '画家围裙',
    description: '沾着颜料斑点的手工帆布围裙',
    price: 100,
    previewColor: '#f8fafc',
  },
  {
    key: 'outfit_barista',
    category: 'outfit',
    name: '咖啡师马甲',
    description: '深棕格调马甲配领结',
    price: 140,
    previewColor: '#92400e',
  },
  {
    key: 'outfit_hoodie',
    category: 'outfit',
    name: '复古卫衣',
    description: '双色拼布街头复古连帽卫衣',
    price: 180,
    previewColor: '#10b981',
  },
  {
    key: 'outfit_cyber',
    category: 'outfit',
    name: '赛博夹克',
    description: '带霓虹滚边的未来机能夹克',
    price: 280,
    previewColor: '#6366f1',
  },
  {
    key: 'outfit_tuxedo',
    category: 'outfit',
    name: '展厅礼服',
    description: '开幕酒会限定黑色燕尾礼服',
    price: 460,
    previewColor: '#1e293b',
  },

  // 街区载具 vehicle（6 款星露谷风像素座驾）
  {
    key: 'vehicle_skateboard',
    category: 'vehicle',
    name: '街头像素滑板',
    description: '轻快灵活的枫木复古滑板，新手立刻入手提速 1.35×',
    price: 80,
    previewColor: '#f97316',
    speedMultiplier: 1.35,
    trailKind: 'dust',
  },
  {
    key: 'vehicle_bicycle',
    category: 'vehicle',
    name: '田园复古单车',
    description: '带藤编车筐的薄荷绿星露谷单车，悠闲兜风 1.55×',
    price: 180,
    previewColor: '#22c55e',
    speedMultiplier: 1.55,
    trailKind: 'dust',
  },
  {
    key: 'vehicle_scooter',
    category: 'vehicle',
    name: '薄荷小电驴',
    description: '街区通勤神器，夜间自带暖白车灯，提速 1.8×',
    price: 360,
    previewColor: '#2dd4bf',
    speedMultiplier: 1.8,
    hasHeadlight: true,
    trailKind: 'dust',
  },
  {
    key: 'vehicle_vespa',
    category: 'vehicle',
    name: '经典红色绵羊摩托',
    description: '意式复古樱桃红踏板摩托，夜间暖光大灯，提速 2.0×',
    price: 620,
    previewColor: '#ef4444',
    speedMultiplier: 2.0,
    hasHeadlight: true,
    trailKind: 'dust',
  },
  {
    key: 'vehicle_convertible',
    category: 'vehicle',
    name: '复古敞篷老爷车',
    description: '拉风双座复古敞篷车，夜间双头灯与红尾灯，提速 2.2×',
    price: 1180,
    previewColor: '#e11d48',
    speedMultiplier: 2.2,
    hasHeadlight: true,
    trailKind: 'dust',
  },
  {
    key: 'vehicle_broom',
    category: 'vehicle',
    name: '星露魔法扫帚',
    description: '悬浮疾行的星辰魔法扫帚，拖曳金色星尘尾迹，极速 2.25×',
    price: 1580,
    previewColor: '#eab308',
    speedMultiplier: 2.25,
    trailKind: 'sparkle',
  },
];

export const TOWN_COSMETIC_MAP = new Map<string, TownCosmeticDef>(
  TOWN_COSMETICS.map((c) => [c.key, c]),
);

/** 根据当前骑乘载具 key 获取服务端权威移速倍率（未骑乘或无效返回 1） */
export function getVehicleSpeedMultiplier(vehicleKey: string | null | undefined): number {
  if (!vehicleKey) return 1;
  const def = TOWN_COSMETIC_MAP.get(vehicleKey);
  if (!def || def.category !== 'vehicle' || typeof def.speedMultiplier !== 'number') return 1;
  return def.speedMultiplier;
}

export interface TownTrackDef {
  id: string;
  title: string;
  mood: string;
  bpm: number;
  costCoins: number;
  durationSec: number;
}

export const TOWN_TRACKS: readonly TownTrackDef[] = [
  {
    id: 'lofi-sunset',
    title: '日落 Lo-Fi',
    mood: '暖阳傍晚',
    bpm: 78,
    costCoins: TOWN_JUKEBOX_COST,
    durationSec: 90,
  },
  {
    id: 'neon-rain',
    title: '霓虹微雨',
    mood: '赛博夜景',
    bpm: 86,
    costCoins: TOWN_JUKEBOX_COST,
    durationSec: 90,
  },
  {
    id: 'pixel-breeze',
    title: '像素海风',
    mood: '轻快八位',
    bpm: 108,
    costCoins: TOWN_JUKEBOX_COST,
    durationSec: 90,
  },
  {
    id: 'midnight-jazz',
    title: '午夜爵士',
    mood: '复古画廊',
    bpm: 74,
    costCoins: TOWN_JUKEBOX_COST,
    durationSec: 90,
  },
  {
    id: 'arcade-pulse',
    title: '街机脉冲',
    mood: '动感电玩',
    bpm: 122,
    costCoins: TOWN_JUKEBOX_COST,
    durationSec: 90,
  },
  {
    id: 'morning-cafe',
    title: '清晨咖啡馆',
    mood: '慵懒手冲',
    bpm: 92,
    costCoins: TOWN_JUKEBOX_COST,
    durationSec: 90,
  },
];

export const TOWN_TRACK_MAP = new Map<string, TownTrackDef>(TOWN_TRACKS.map((t) => [t.id, t]));

export const TOWN_EMOTE_KEYS = new Set([
  'wave',
  'heart',
  'sparkle',
  'music',
  'coffee',
  'fire',
  'art',
  'star',
]);

export const TOWN_NOTICE_COLORS = new Set([
  '#fef3c7',
  '#fce7f3',
  '#dbeafe',
  '#dcfce7',
  '#ede9fe',
  '#ffedd5',
]);

export const TOWN_AVATAR_COLORS = [
  '#e07a5f',
  '#3d9970',
  '#4ea8de',
  '#b56576',
  '#f4a261',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
] as const;

/** 幂等初始化 18 块预置广告位 */
export function ensureTownSlots(db: Db): void {
  const upsert = db.prepare(
    `INSERT INTO town_billboard_slots
       (id, name, zone, tier, x, y, w, h, price_coins, duration_days, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       zone = excluded.zone,
       tier = excluded.tier,
       x = excluded.x,
       y = excluded.y,
       w = excluded.w,
       h = excluded.h,
       price_coins = excluded.price_coins,
       duration_days = excluded.duration_days,
       sort_order = excluded.sort_order`,
  );
  const tx = db.transaction(() => {
    for (const slot of TOWN_BILLBOARD_SLOTS) {
      upsert.run(
        slot.id,
        slot.name,
        slot.zone,
        slot.tier,
        slot.x,
        slot.y,
        slot.w,
        slot.h,
        slot.price_coins,
        slot.duration_days,
        slot.sort_order,
      );
    }
  });
  tx();
}

/** 根据北京时间计算 YYYY-MM-DD（支持任意偏移天数，如昨日 -1） */
export function beijingDayKey(ts = Date.now(), offsetDays = 0): string {
  const adjusted = ts + 8 * 60 * 60 * 1000 + offsetDays * 86_400_000;
  return new Date(adjusted).toISOString().slice(0, 10);
}
