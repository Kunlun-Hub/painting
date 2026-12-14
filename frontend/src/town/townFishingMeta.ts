// 街区钓鱼/背包/跳蚤集市通用展示元数据（28 种物品 SVG 图标映射、分类、稀有度徽章配色、相对时间）
import type {
  TownFishingCategory,
  TownFishingRarity,
  TownTimePeriod,
  TownWeatherKind,
} from '@/api/client';
import { TOWN_TIME_PERIODS, TOWN_WEATHER_LABELS } from './townEnvironment';
import type { TownIconName } from './townIcons';

export const FISHING_CATEGORY_LABELS: Record<TownFishingCategory, string> = {
  fish: '鱼类',
  apparel: '服饰鞋帽',
  antique: '古董',
  curio: '奇物',
};

export const FISHING_CATEGORY_ICONS: Record<TownFishingCategory, TownIconName> = {
  fish: 'cat-fish',
  apparel: 'cat-apparel',
  antique: 'cat-antique',
  curio: 'cat-curio',
};

/** 28 种钓鱼掉落物品 item_key → 专属 SVG 图标映射（未知 key 按 category 回落） */
export const FISHING_ITEM_ICON_MAP: Record<string, TownIconName> = {
  // 鱼类（12）
  fish_crucian: 'fish_crucian',
  fish_grass_carp: 'fish_grass_carp',
  fish_silver_bass: 'fish_silver_bass',
  fish_catfish: 'fish_catfish',
  fish_betta: 'fish_betta',
  fish_lotus_koi: 'fish_lotus_koi',
  fish_golden_carp: 'fish_golden_carp',
  fish_moon_jelly: 'fish_moon_jelly',
  fish_storm_eel: 'fish_storm_eel',
  fish_sakura_fish: 'fish_sakura_fish',
  fish_rainbow_trout: 'fish_rainbow_trout',
  fish_dragon_koi: 'fish_dragon_koi',
  // 服饰鞋帽（6）
  apparel_straw_sandals: 'apparel_straw_sandals',
  apparel_faded_boots: 'apparel_faded_boots',
  apparel_pixel_sneakers: 'apparel_pixel_sneakers',
  apparel_striped_sweater: 'apparel_striped_sweater',
  apparel_denim_overalls: 'apparel_denim_overalls',
  apparel_silk_shawl: 'apparel_silk_shawl',
  // 古董（6）
  antique_porcelain_shard: 'antique_porcelain_shard',
  antique_pocket_watch: 'antique_pocket_watch',
  antique_tlr_camera: 'antique_tlr_camera',
  antique_gilded_palette: 'antique_gilded_palette',
  antique_studio_seal: 'antique_studio_seal',
  antique_jade_pendant: 'antique_jade_pendant',
  // 奇物（4）
  curio_drift_bottle: 'curio_drift_bottle',
  curio_glow_pebble: 'curio_glow_pebble',
  curio_pixel_cartridge: 'curio_pixel_cartridge',
  curio_treasure_map: 'curio_treasure_map',
};

/** 按 item_key 解析物品专属 SVG 图标，未知 key 回落至分类通用图标 */
export function getFishingItemIcon(
  itemKey: string | null | undefined,
  category?: TownFishingCategory | null,
): TownIconName {
  if (itemKey && itemKey in FISHING_ITEM_ICON_MAP) {
    return FISHING_ITEM_ICON_MAP[itemKey];
  }
  if (category && category in FISHING_CATEGORY_ICONS) {
    return FISHING_CATEGORY_ICONS[category];
  }
  if (itemKey?.startsWith('apparel_')) return 'cat-apparel';
  if (itemKey?.startsWith('antique_')) return 'cat-antique';
  if (itemKey?.startsWith('curio_')) return 'cat-curio';
  return 'cat-fish';
}

export type FishingApparelWearSlot = 'footwear' | 'outfit' | 'shawl';

export const FISHING_APPAREL_META: Record<
  string,
  { name: string; icon: TownIconName; slot: FishingApparelWearSlot; slotLabel: string }
> = {
  apparel_straw_sandals: {
    name: '湿漉漉的草鞋',
    icon: 'apparel_straw_sandals',
    slot: 'footwear',
    slotLabel: '鞋履',
  },
  apparel_faded_boots: {
    name: '褪色雨靴',
    icon: 'apparel_faded_boots',
    slot: 'footwear',
    slotLabel: '鞋履',
  },
  apparel_pixel_sneakers: {
    name: '像素帆布鞋',
    icon: 'apparel_pixel_sneakers',
    slot: 'footwear',
    slotLabel: '鞋履',
  },
  apparel_striped_sweater: {
    name: '复古条纹毛衣',
    icon: 'apparel_striped_sweater',
    slot: 'outfit',
    slotLabel: '上装',
  },
  apparel_denim_overalls: {
    name: '怀旧牛仔背带裤',
    icon: 'apparel_denim_overalls',
    slot: 'outfit',
    slotLabel: '整套',
  },
  apparel_silk_shawl: {
    name: '绣花丝绸披肩',
    icon: 'apparel_silk_shawl',
    slot: 'shawl',
    slotLabel: '披肩',
  },
};

export const FISHING_CATEGORY_OPTIONS: ReadonlyArray<{
  key: 'all' | TownFishingCategory;
  label: string;
  icon: TownIconName;
}> = [
  { key: 'all', label: '全部', icon: 'layers' },
  { key: 'fish', label: '鱼类', icon: 'cat-fish' },
  { key: 'apparel', label: '服饰鞋帽', icon: 'cat-apparel' },
  { key: 'antique', label: '古董', icon: 'cat-antique' },
  { key: 'curio', label: '奇物', icon: 'cat-curio' },
];

export const FISHING_RARITY_META: Record<
  TownFishingRarity,
  { label: string; icon: TownIconName; color: string; bg: string; border: string }
> = {
  common: {
    label: '普通',
    icon: 'rarity-common',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.14)',
    border: 'rgba(148, 163, 184, 0.42)',
  },
  uncommon: {
    label: '精良',
    icon: 'rarity-uncommon',
    color: '#22c55e',
    bg: 'rgba(34, 197, 94, 0.14)',
    border: 'rgba(34, 197, 94, 0.45)',
  },
  rare: {
    label: '稀有',
    icon: 'rarity-rare',
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.15)',
    border: 'rgba(56, 189, 248, 0.5)',
  },
  epic: {
    label: '史诗',
    icon: 'rarity-epic',
    color: '#c084fc',
    bg: 'rgba(192, 132, 252, 0.16)',
    border: 'rgba(192, 132, 252, 0.55)',
  },
  legendary: {
    label: '传说',
    icon: 'rarity-legendary',
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.18)',
    border: 'rgba(251, 191, 36, 0.72)',
  },
};

export interface CaughtContextPart {
  icon: TownIconName;
  label: string;
}

export function getCaughtContextParts(
  weather: string | null,
  period: string | null,
): CaughtContextPart[] {
  const parts: CaughtContextPart[] = [];
  if (weather && weather in TOWN_WEATHER_LABELS) {
    const w = TOWN_WEATHER_LABELS[weather as TownWeatherKind];
    parts.push({ icon: w.icon, label: w.label });
  }
  if (period && period in TOWN_TIME_PERIODS) {
    const p = TOWN_TIME_PERIODS[period as TownTimePeriod];
    parts.push({ icon: p.icon, label: p.label });
  }
  return parts;
}

export function formatCaughtContext(weather: string | null, period: string | null): string {
  return getCaughtContextParts(weather, period)
    .map((p) => p.label)
    .join(' · ');
}

export function formatRelativeTime(ts: number | null): string {
  if (!ts) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}
