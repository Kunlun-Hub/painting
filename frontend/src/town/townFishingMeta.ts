// 街区钓鱼/背包/跳蚤集市通用展示元数据（分类、稀有度徽章配色、相对时间）
import type {
  TownFishingCategory,
  TownFishingRarity,
  TownTimePeriod,
  TownWeatherKind,
} from '@/api/client';
import { TOWN_TIME_PERIODS, TOWN_WEATHER_LABELS } from './townEnvironment';

export const FISHING_CATEGORY_LABELS: Record<TownFishingCategory, string> = {
  fish: '鱼类',
  apparel: '服饰鞋帽',
  antique: '古董',
  curio: '奇物',
};

export type FishingApparelWearSlot = 'footwear' | 'outfit' | 'shawl';

export const FISHING_APPAREL_META: Record<
  string,
  { name: string; icon: string; slot: FishingApparelWearSlot; slotLabel: string }
> = {
  apparel_straw_sandals: { name: '湿漉漉的草鞋', icon: '🩴', slot: 'footwear', slotLabel: '鞋履' },
  apparel_faded_boots: { name: '褪色雨靴', icon: '🥾', slot: 'footwear', slotLabel: '鞋履' },
  apparel_pixel_sneakers: { name: '像素帆布鞋', icon: '👟', slot: 'footwear', slotLabel: '鞋履' },
  apparel_striped_sweater: { name: '复古条纹毛衣', icon: '🧶', slot: 'outfit', slotLabel: '上装' },
  apparel_denim_overalls: { name: '怀旧牛仔背带裤', icon: '👖', slot: 'outfit', slotLabel: '整套' },
  apparel_silk_shawl: { name: '绣花丝绸披肩', icon: '🧣', slot: 'shawl', slotLabel: '披肩' },
};

export const FISHING_CATEGORY_OPTIONS: ReadonlyArray<{
  key: 'all' | TownFishingCategory;
  label: string;
}> = [
  { key: 'all', label: '全部' },
  { key: 'fish', label: '🐟 鱼类' },
  { key: 'apparel', label: '👟 服饰鞋帽' },
  { key: 'antique', label: '🏺 古董' },
  { key: 'curio', label: '🗝️ 奇物' },
];

export const FISHING_RARITY_META: Record<
  TownFishingRarity,
  { label: string; color: string; bg: string; border: string }
> = {
  common: {
    label: '普通',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.14)',
    border: 'rgba(148, 163, 184, 0.42)',
  },
  uncommon: {
    label: '精良',
    color: '#22c55e',
    bg: 'rgba(34, 197, 94, 0.14)',
    border: 'rgba(34, 197, 94, 0.45)',
  },
  rare: {
    label: '稀有',
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.15)',
    border: 'rgba(56, 189, 248, 0.5)',
  },
  epic: {
    label: '史诗',
    color: '#c084fc',
    bg: 'rgba(192, 132, 252, 0.16)',
    border: 'rgba(192, 132, 252, 0.55)',
  },
  legendary: {
    label: '传说',
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.18)',
    border: 'rgba(251, 191, 36, 0.72)',
  },
};

export function formatCaughtContext(weather: string | null, period: string | null): string {
  const parts: string[] = [];
  if (weather && weather in TOWN_WEATHER_LABELS) {
    const w = TOWN_WEATHER_LABELS[weather as TownWeatherKind];
    parts.push(`${w.icon} ${w.label}`);
  }
  if (period && period in TOWN_TIME_PERIODS) {
    const p = TOWN_TIME_PERIODS[period as TownTimePeriod];
    parts.push(`${p.icon} ${p.label}`);
  }
  return parts.join(' · ');
}

export function formatRelativeTime(ts: number | null): string {
  if (!ts) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}
