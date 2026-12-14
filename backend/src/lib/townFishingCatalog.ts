// 2D 像素街区池塘钓鱼权威掉落目录与服务端随机掉落算法（28 种物品：鱼类/服饰/古董/奇物）
import type { TownTimePeriod, TownWeatherKind } from './townWeather.js';

export type FishingCategory = 'fish' | 'apparel' | 'antique' | 'curio';
export type FishingRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type FishingGrade = 'normal' | 'good' | 'perfect';

export type FishingApparelSlot = 'footwear' | 'outfit' | 'shawl';

export interface FishingItemDef {
  key: string;
  category: FishingCategory;
  rarity: FishingRarity;
  name: string;
  icon: string;
  description: string;
  wearSlot?: FishingApparelSlot;
  minCm?: number;
  maxCm?: number;
  basePrice: number;
  weatherBoost?: Partial<Record<TownWeatherKind, number>>;
  periodBoost?: Partial<Record<TownTimePeriod, number>>;
}

export const TOWN_FISHING_COOLDOWN_SEC = 6;
export const TOWN_FISHING_DAILY_LIMIT = 60;
export const TOWN_MARKET_MAX_ACTIVE_LISTINGS = 12;
export const TOWN_MARKET_MIN_PRICE = 1;
export const TOWN_MARKET_MAX_PRICE = 100_000;

export const FISHING_RARITIES: readonly FishingRarity[] = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
] as const;

export const FISHING_CATEGORIES: readonly FishingCategory[] = [
  'fish',
  'apparel',
  'antique',
  'curio',
] as const;

export const TOWN_FISHING_CATALOG: readonly FishingItemDef[] = [
  // ==================== 鱼类（fish，12 种） ====================
  {
    key: 'fish_crucian',
    category: 'fish',
    rarity: 'common',
    name: '溪流小鲫鱼',
    icon: '🐟',
    description: '动物园池塘里最常见的小家伙，银光闪闪活力十足。',
    minCm: 10,
    maxCm: 26,
    basePrice: 14,
    weatherBoost: { sunny: 1.2 },
  },
  {
    key: 'fish_grass_carp',
    category: 'fish',
    rarity: 'common',
    name: '草塘青鱼',
    icon: '🐟',
    description: '爱躲在睡莲叶底下的肥硕青鱼，咬钩沉稳有力。',
    minCm: 22,
    maxCm: 48,
    basePrice: 18,
    weatherBoost: { sunny: 1.15, cloudy: 1.15 },
  },
  {
    key: 'fish_silver_bass',
    category: 'fish',
    rarity: 'uncommon',
    name: '银背鲈鱼',
    icon: '🐠',
    description: '背脊泛着冷银光泽的敏捷猎手，阴天格外爱追饵。',
    minCm: 25,
    maxCm: 56,
    basePrice: 30,
    weatherBoost: { cloudy: 1.45, rain: 1.2 },
  },
  {
    key: 'fish_catfish',
    category: 'fish',
    rarity: 'uncommon',
    name: '胖头鲶鱼',
    icon: '🐡',
    description: '长着两撇像素胡须的池底大胃王，雨天常浮到中层觅食。',
    minCm: 30,
    maxCm: 68,
    basePrice: 34,
    weatherBoost: { rain: 1.4, storm: 1.3 },
    periodBoost: { dusk: 1.25, night: 1.25 },
  },
  {
    key: 'fish_betta',
    category: 'fish',
    rarity: 'uncommon',
    name: '彩尾斗鱼',
    icon: '🐠',
    description: '尾鳍像油画调色板般绚丽的观赏斗鱼，街区收藏家最爱。',
    minCm: 8,
    maxCm: 18,
    basePrice: 38,
    weatherBoost: { sunny: 1.2, breezy: 1.3 },
  },
  {
    key: 'fish_lotus_koi',
    category: 'fish',
    rarity: 'rare',
    name: '荷塘锦鲤',
    icon: '🎏',
    description: '红白斑纹宛若工笔画的吉祥锦鲤，据说钓到当天好运连连。',
    minCm: 28,
    maxCm: 62,
    basePrice: 68,
    weatherBoost: { sunny: 1.25, breezy: 1.25 },
    periodBoost: { dawn: 1.4, dusk: 1.35 },
  },
  {
    key: 'fish_golden_carp',
    category: 'fish',
    rarity: 'rare',
    name: '金鳞鲤',
    icon: '🐠',
    description: '通体流金的稀有鲤鱼，在阳光与路灯下都会反射暖金波光。',
    minCm: 32,
    maxCm: 72,
    basePrice: 78,
    weatherBoost: { sunny: 1.3, rain: 1.15 },
    periodBoost: { dusk: 1.3 },
  },
  {
    key: 'fish_moon_jelly',
    category: 'fish',
    rarity: 'rare',
    name: '月光水母',
    icon: '🪼',
    description: '只在夜色垂落时随池水浮现的透明荧光水母，散发柔和月蓝光晕。',
    minCm: 14,
    maxCm: 34,
    basePrice: 86,
    weatherBoost: { fog: 1.35, rain: 1.2 },
    periodBoost: { night: 3.0, dusk: 1.25 },
  },
  {
    key: 'fish_storm_eel',
    category: 'fish',
    rarity: 'epic',
    name: '雷雨电鳗',
    icon: '⚡',
    description: '伴随雷雨游出深水区的奇异电鳗，体侧跃动着 8-bit 蓝金电弧。',
    minCm: 48,
    maxCm: 112,
    basePrice: 155,
    weatherBoost: { rain: 2.3, storm: 3.6 },
  },
  {
    key: 'fish_sakura_fish',
    category: 'fish',
    rarity: 'epic',
    name: '樱瓣花鱼',
    icon: '🌸',
    description: '追逐水面落英而来的粉白花鱼，游动时仿佛拖着一缕春风。',
    minCm: 16,
    maxCm: 36,
    basePrice: 145,
    weatherBoost: { breezy: 3.4 },
    periodBoost: { dawn: 1.3, day: 1.2 },
  },
  {
    key: 'fish_rainbow_trout',
    category: 'fish',
    rarity: 'epic',
    name: '星露彩虹鳟',
    icon: '🌈',
    description: '晨曦与夕阳交替时分闪耀七彩侧线的梦幻虹鳟。',
    minCm: 36,
    maxCm: 84,
    basePrice: 168,
    weatherBoost: { sunny: 1.25, rain: 1.35 },
    periodBoost: { dawn: 1.8, dusk: 1.8 },
  },
  {
    key: 'fish_dragon_koi',
    category: 'fish',
    rarity: 'legendary',
    name: '深潭龙鲤',
    icon: '🐉',
    description: '传说栖息在动物园池塘最深处的祥瑞龙鲤，百年难遇一尾。',
    minCm: 66,
    maxCm: 148,
    basePrice: 380,
    weatherBoost: { storm: 2.4, rain: 1.4, fog: 1.35 },
    periodBoost: { night: 1.45, dusk: 1.25 },
  },

  // ==================== 服饰鞋帽（apparel，6 种） ====================
  {
    key: 'apparel_straw_sandals',
    category: 'apparel',
    rarity: 'common',
    name: '湿漉漉的草鞋',
    icon: '🩴',
    wearSlot: 'footwear',
    description: '不知哪位前辈落进池塘的手工草鞋，晾干后还带着青草清香。',
    basePrice: 12,
    weatherBoost: { cloudy: 1.2 },
  },
  {
    key: 'apparel_faded_boots',
    category: 'apparel',
    rarity: 'common',
    name: '褪色雨靴',
    icon: '🥾',
    wearSlot: 'footwear',
    description: '一只饱经风霜的鹅黄色雨靴，靴筒里还藏着两颗小石子。',
    basePrice: 16,
    weatherBoost: { rain: 1.3, cloudy: 1.25 },
  },
  {
    key: 'apparel_pixel_sneakers',
    category: 'apparel',
    rarity: 'uncommon',
    name: '像素帆布鞋',
    icon: '👟',
    wearSlot: 'footwear',
    description: '鞋底印着 8-bit 格纹的限量帆布鞋，擦净后依然很潮。',
    basePrice: 36,
    weatherBoost: { cloudy: 1.35, sunny: 1.15 },
  },
  {
    key: 'apparel_striped_sweater',
    category: 'apparel',
    rarity: 'rare',
    name: '复古条纹毛衣',
    icon: '🧶',
    wearSlot: 'outfit',
    description: '海魂风手织条纹毛衣，防水袋封存完好，保暖又有年代感。',
    basePrice: 72,
    weatherBoost: { cloudy: 1.3, fog: 1.2 },
  },
  {
    key: 'apparel_denim_overalls',
    category: 'apparel',
    rarity: 'rare',
    name: '怀旧牛仔背带裤',
    icon: '👖',
    wearSlot: 'outfit',
    description: '星露谷牧场同款水洗牛仔背带裤，胸袋里还别着一枚小铜扣。',
    basePrice: 82,
    weatherBoost: { cloudy: 1.3, breezy: 1.2 },
  },
  {
    key: 'apparel_silk_shawl',
    category: 'apparel',
    rarity: 'epic',
    name: '绣花丝绸披肩',
    icon: '🧣',
    wearSlot: 'shawl',
    description: '丝线绣满星辰与花叶的高定披肩，轻盈垂顺，集市抢手货。',
    basePrice: 150,
    weatherBoost: { breezy: 1.4, fog: 1.3 },
  },

  // ==================== 古董（antique，6 种） ====================
  {
    key: 'antique_porcelain_shard',
    category: 'antique',
    rarity: 'common',
    name: '青花瓷残片',
    icon: '🏺',
    description: '釉色温润的青花瓷片，隐约可见古街区老窑口的缠枝花纹。',
    basePrice: 20,
    weatherBoost: { rain: 1.3, fog: 1.4 },
  },
  {
    key: 'antique_pocket_watch',
    category: 'antique',
    rarity: 'uncommon',
    name: '旧铜怀表',
    icon: '⏱️',
    description: '表盖刻着旧时光邮戳的黄铜怀表，上弦后仍能滴答走上几圈。',
    basePrice: 44,
    weatherBoost: { rain: 1.35, fog: 1.5 },
  },
  {
    key: 'antique_tlr_camera',
    category: 'antique',
    rarity: 'rare',
    name: '老式双反相机',
    icon: '📷',
    description: '取景器清亮如新的经典胶片双反，记录过无数街区老画展。',
    basePrice: 90,
    weatherBoost: { rain: 1.35, fog: 1.5, storm: 1.3 },
  },
  {
    key: 'antique_gilded_palette',
    category: 'antique',
    rarity: 'epic',
    name: '鎏金调色盘徽章',
    icon: '🎨',
    description: '首届 AND888 艺术沙龙颁发的纪念金章，背面刻有编号。',
    basePrice: 170,
    weatherBoost: { rain: 1.4, storm: 1.6, fog: 1.6 },
  },
  {
    key: 'antique_studio_seal',
    category: 'antique',
    rarity: 'epic',
    name: '老画社铜印',
    icon: '🪙',
    description: '沉甸甸的方章铜印，印面阳刻「星露艺社」，包浆典雅。',
    basePrice: 185,
    weatherBoost: { rain: 1.4, storm: 1.6, fog: 1.65 },
  },
  {
    key: 'antique_jade_pendant',
    category: 'antique',
    rarity: 'legendary',
    name: '传世星露翡翠玉佩',
    icon: '🟢',
    description: '温润剔透的传世古玉，映光时可见一滴凝翠星露，价值连城。',
    basePrice: 420,
    weatherBoost: { storm: 2.1, fog: 1.9, rain: 1.4 },
    periodBoost: { night: 1.35, dawn: 1.25 },
  },

  // ==================== 奇物（curio，4 种） ====================
  {
    key: 'curio_drift_bottle',
    category: 'curio',
    rarity: 'common',
    name: '海风漂流瓶',
    icon: '🍾',
    description: '塞着软木塞的玻璃漂流瓶，纸条上画着一只歪歪扭扭的小猫。',
    basePrice: 16,
    weatherBoost: { breezy: 1.4, fog: 1.35 },
  },
  {
    key: 'curio_glow_pebble',
    category: 'curio',
    rarity: 'uncommon',
    name: '荧光鹅卵石',
    icon: '💎',
    description: '夜里会泛出柔和星辉的圆润池石，握在手里暖融融的。',
    basePrice: 38,
    weatherBoost: { breezy: 1.35, fog: 1.55 },
    periodBoost: { night: 1.65 },
  },
  {
    key: 'curio_pixel_cartridge',
    category: 'curio',
    rarity: 'rare',
    name: '绝版像素游戏卡带',
    icon: '🕹️',
    description: '塑封完好的 1996 年街区限定版卡带，电玩城老板高价求购。',
    basePrice: 94,
    weatherBoost: { breezy: 1.4, fog: 1.5 },
  },
  {
    key: 'curio_treasure_map',
    category: 'curio',
    rarity: 'epic',
    name: '泛黄藏宝图残页',
    icon: '🗺️',
    description: '标注着街区古老秘密地窖的羊皮纸残页，边缘还留着火漆印。',
    basePrice: 176,
    weatherBoost: { breezy: 1.45, fog: 1.75, storm: 1.4 },
  },
] as const;

export const TOWN_FISHING_CATALOG_MAP = new Map<string, FishingItemDef>(
  TOWN_FISHING_CATALOG.map((item) => [item.key, item]),
);

const BASE_RARITY_WEIGHTS: Record<FishingRarity, number> = {
  common: 44,
  uncommon: 29,
  rare: 16.5,
  epic: 8.5,
  legendary: 2.0,
};

export interface FishingRollInput {
  weather: TownWeatherKind;
  period: TownTimePeriod;
  grade: FishingGrade;
  random?: () => number;
}

export interface FishingRollResult {
  def: FishingItemDef;
  sizeCm: number | null;
  recyclePrice: number;
}

export function parseFishingGrade(raw: unknown): FishingGrade {
  if (raw === 'perfect' || raw === 'good') return raw;
  return 'normal';
}

/** 服务端权威随机计算钓鱼掉落（天气 + 北京时间时段 + 温和收竿评级） */
export function rollFishingCatch(input: FishingRollInput): FishingRollResult {
  const rand = input.random ?? Math.random;
  const { weather, period, grade } = input;

  // 1. 先按天气与收竿评级计算各稀有度权重
  const rarityWeights: Record<FishingRarity, number> = { ...BASE_RARITY_WEIGHTS };
  if (weather === 'rain') {
    rarityWeights.rare *= 1.25;
    rarityWeights.epic *= 1.3;
    rarityWeights.legendary *= 1.25;
  } else if (weather === 'storm') {
    rarityWeights.rare *= 1.35;
    rarityWeights.epic *= 1.65;
    rarityWeights.legendary *= 2.2;
  } else if (weather === 'fog') {
    rarityWeights.rare *= 1.18;
    rarityWeights.epic *= 1.25;
    rarityWeights.legendary *= 1.3;
  } else if (weather === 'breezy') {
    rarityWeights.uncommon *= 1.1;
    rarityWeights.rare *= 1.15;
    rarityWeights.epic *= 1.2;
  }

  // 收竿评级仅温和提升约 8–15%，杜绝刷传说漏洞
  if (grade === 'good') {
    rarityWeights.uncommon *= 1.04;
    rarityWeights.rare *= 1.07;
    rarityWeights.epic *= 1.08;
    rarityWeights.legendary *= 1.06;
  } else if (grade === 'perfect') {
    rarityWeights.uncommon *= 1.06;
    rarityWeights.rare *= 1.12;
    rarityWeights.epic *= 1.14;
    rarityWeights.legendary *= 1.15;
  }

  const rarityTotal = FISHING_RARITIES.reduce((s, r) => s + rarityWeights[r], 0);
  let rarityRoll = rand() * rarityTotal;
  let pickedRarity: FishingRarity = 'common';
  for (const r of FISHING_RARITIES) {
    rarityRoll -= rarityWeights[r];
    if (rarityRoll <= 0) {
      pickedRarity = r;
      break;
    }
  }

  // 2. 在选中稀有度内，按物品天气/时段加成加权随机挑一件
  const pool = TOWN_FISHING_CATALOG.filter((item) => item.rarity === pickedRarity);
  const scored = pool.map((item) => {
    let w = 1;
    if (item.weatherBoost?.[weather]) {
      w *= item.weatherBoost[weather]!;
    }
    if (item.periodBoost?.[period]) {
      w *= item.periodBoost[period]!;
    }
    // 类别级的天气轻微偏好
    if (weather === 'breezy' && item.category === 'curio') w *= 1.35;
    if (weather === 'cloudy' && item.category === 'apparel') w *= 1.25;
    if (weather === 'rain' && item.category === 'antique') w *= 1.25;
    if (weather === 'fog' && (item.category === 'antique' || item.category === 'curio')) {
      w *= 1.4;
    }
    return { item, w };
  });

  const itemTotal = scored.reduce((s, e) => s + e.w, 0);
  let itemRoll = rand() * itemTotal;
  let def = scored[0].item;
  for (const entry of scored) {
    itemRoll -= entry.w;
    if (itemRoll <= 0) {
      def = entry.item;
      break;
    }
  }

  // 3. 鱼类生成尺寸（大体型提升回收价至多 1.5×）
  if (def.category === 'fish' && def.minCm != null && def.maxCm != null) {
    const sizeBias = grade === 'perfect' ? 0.12 : grade === 'good' ? 0.05 : 0;
    // 双随机平均让中间尺寸更自然，同时允许爆出大鱼
    const rawRatio = (rand() + rand()) * 0.5;
    const ratio = Math.min(1, Math.max(0, rawRatio + sizeBias));
    const sizeCm = Math.round(def.minCm + (def.maxCm - def.minCm) * ratio);
    const recyclePrice = Math.round(def.basePrice * (1 + ratio * 0.5));
    return { def, sizeCm, recyclePrice };
  }

  return { def, sizeCm: null, recyclePrice: def.basePrice };
}
