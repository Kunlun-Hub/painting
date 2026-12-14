// 2D 像素街区全街区共享动态天气引擎：6 种天气随机轮换、持续时间追踪、管理员手动切换
import { now } from './time.js';

export type TownWeatherKind = 'sunny' | 'breezy' | 'cloudy' | 'rain' | 'storm' | 'fog';
export type TownTimePeriod = 'dawn' | 'day' | 'dusk' | 'night';

export interface TownWeatherMeta {
  kind: TownWeatherKind;
  label: string;
  icon: string;
  minMinutes: number;
  maxMinutes: number;
  weight: number;
  fishingBonusText: string;
}

export interface TownWeatherState {
  kind: TownWeatherKind;
  label: string;
  icon: string;
  startedAt: number;
  endsAt: number;
  durationMs: number;
  fishingBonusText: string;
}

export const TOWN_WEATHER_CATALOG: readonly TownWeatherMeta[] = [
  {
    kind: 'sunny',
    label: '晴朗',
    icon: '☀️',
    minMinutes: 8,
    maxMinutes: 15,
    weight: 30,
    fishingBonusText: '晴空微暖 · 均衡鱼情，溪流鱼类与锦鲤活跃',
  },
  {
    kind: 'breezy',
    label: '微风落英',
    icon: '🌸',
    minMinutes: 6,
    maxMinutes: 12,
    weight: 22,
    fishingBonusText: '花瓣飘落 · 樱瓣花鱼与神秘奇物掉率 UP',
  },
  {
    kind: 'cloudy',
    label: '多云微风',
    icon: '⛅',
    minMinutes: 6,
    maxMinutes: 12,
    weight: 20,
    fishingBonusText: '凉爽多云 · 银背鲈鱼与潮流服饰打捞率小幅 UP',
  },
  {
    kind: 'rain',
    label: '细雨绵绵',
    icon: '🌧️',
    minMinutes: 5,
    maxMinutes: 10,
    weight: 15,
    fishingBonusText: '细雨润池 · 稀有鱼类与古董掉率 UP',
  },
  {
    kind: 'storm',
    label: '雷阵雨',
    icon: '⛈️',
    minMinutes: 4,
    maxMinutes: 8,
    weight: 7,
    fishingBonusText: '雷电交加 · 雷雨电鳗、传说鱼与古董掉率大幅 UP',
  },
  {
    kind: 'fog',
    label: '湖畔薄雾',
    icon: '🌫️',
    minMinutes: 5,
    maxMinutes: 9,
    weight: 12,
    fishingBonusText: '雾漫湖心 · 古董与神秘奇物掉率 UP',
  },
] as const;

export const TOWN_WEATHER_MAP = new Map<TownWeatherKind, TownWeatherMeta>(
  TOWN_WEATHER_CATALOG.map((w) => [w.kind, w]),
);

export const TOWN_WEATHER_KINDS = new Set<string>(TOWN_WEATHER_CATALOG.map((w) => w.kind));

export function isTownWeatherKind(raw: unknown): raw is TownWeatherKind {
  return typeof raw === 'string' && TOWN_WEATHER_KINDS.has(raw);
}

/** 按当前北京时间（UTC+8）换算街区现实四时段 */
export function beijingTimePeriod(ts = now()): TownTimePeriod {
  const bjt = new Date(ts + 8 * 60 * 60 * 1000);
  const mins = bjt.getUTCHours() * 60 + bjt.getUTCMinutes();
  if (mins >= 5 * 60 + 30 && mins < 8 * 60) return 'dawn';
  if (mins >= 8 * 60 && mins < 17 * 60) return 'day';
  if (mins >= 17 * 60 && mins < 19 * 60 + 30) return 'dusk';
  return 'night';
}

export const TOWN_PERIOD_LABELS: Record<TownTimePeriod, string> = {
  dawn: '清晨',
  day: '白天',
  dusk: '黄昏',
  night: '夜晚',
};

const EXTREME_WEATHERS = new Set<TownWeatherKind>(['rain', 'storm']);

export interface TownWeatherEngineOptions {
  onChange?: (weather: TownWeatherState) => void;
  random?: () => number;
  nowFn?: () => number;
  autoSchedule?: boolean;
}

export class TownWeatherEngine {
  private current: TownWeatherState;
  private timer: NodeJS.Timeout | null = null;
  private readonly onChange?: (weather: TownWeatherState) => void;
  private readonly random: () => number;
  private readonly nowFn: () => number;
  private readonly autoSchedule: boolean;

  constructor(options: TownWeatherEngineOptions = {}) {
    this.onChange = options.onChange;
    this.random = options.random ?? Math.random;
    this.nowFn = options.nowFn ?? now;
    this.autoSchedule = options.autoSchedule ?? true;
    this.current = this.pickNextWeather(null, this.nowFn());
    this.scheduleNext();
  }

  /** 获取当前全街区权威天气；若已到期则立即自动轮换 */
  getCurrent(ts = this.nowFn()): TownWeatherState {
    if (ts >= this.current.endsAt) {
      this.rotate(ts);
    }
    return { ...this.current };
  }

  /** 管理员手动切换全街区天气并指定持续分钟数（1–60 分钟） */
  setWeather(
    kind: TownWeatherKind,
    durationMinutes: number,
    ts = this.nowFn(),
  ): TownWeatherState {
    const meta = TOWN_WEATHER_MAP.get(kind) ?? TOWN_WEATHER_CATALOG[0];
    const clampedMin = Math.min(60, Math.max(1, Math.round(durationMinutes)));
    const durationMs = clampedMin * 60 * 1000;
    this.current = {
      kind: meta.kind,
      label: meta.label,
      icon: meta.icon,
      startedAt: ts,
      endsAt: ts + durationMs,
      durationMs,
      fishingBonusText: meta.fishingBonusText,
    };
    this.scheduleNext();
    this.onChange?.({ ...this.current });
    return { ...this.current };
  }

  /** 立即随机切换到下一种天气 */
  rotate(ts = this.nowFn()): TownWeatherState {
    this.current = this.pickNextWeather(this.current.kind, ts);
    this.scheduleNext();
    this.onChange?.({ ...this.current });
    return { ...this.current };
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private pickNextWeather(prevKind: TownWeatherKind | null, ts: number): TownWeatherState {
    const candidates = TOWN_WEATHER_CATALOG.filter((item) => {
      if (prevKind === null) return true;
      if (item.kind === prevKind) return false;
      // 避免连续两次极端雨暴天气，让街区天色张弛有度
      if (EXTREME_WEATHERS.has(prevKind) && EXTREME_WEATHERS.has(item.kind)) {
        return false;
      }
      return true;
    });

    const pool = candidates.length > 0 ? candidates : TOWN_WEATHER_CATALOG;
    const totalWeight = pool.reduce((sum, item) => sum + item.weight, 0);
    let roll = this.random() * totalWeight;
    let chosen = pool[0];
    for (const item of pool) {
      roll -= item.weight;
      if (roll <= 0) {
        chosen = item;
        break;
      }
    }

    const spanMin = chosen.maxMinutes - chosen.minMinutes;
    const durationMin = chosen.minMinutes + Math.round(this.random() * spanMin);
    const durationMs = durationMin * 60 * 1000;

    return {
      kind: chosen.kind,
      label: chosen.label,
      icon: chosen.icon,
      startedAt: ts,
      endsAt: ts + durationMs,
      durationMs,
      fishingBonusText: chosen.fishingBonusText,
    };
  }

  private scheduleNext(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.autoSchedule) return;
    const delay = Math.max(1000, this.current.endsAt - this.nowFn());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.rotate(this.nowFn());
    }, delay);
    this.timer.unref();
  }
}
