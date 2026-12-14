// 2D 星露谷像素街区环境引擎：四时段现实时间系统 + 6 种动态天气轻量对象池渲染
import type { TownTimePeriod, TownWeatherKind, TownWeatherState } from '@/api/client';
import type { TownIconName } from './townIcons';
import { PARK_POND } from './townMap';

export type TownTimeMode = 'realtime' | TownTimePeriod;

const TIME_MODE_STORAGE_KEY = 'and888_town_time_mode';

export interface TownTimePeriodMeta {
  period: TownTimePeriod;
  label: string;
  icon: TownIconName;
  desc: string;
  /** 建筑与路灯暖光强度（0 = 关闭，1 = 深夜全亮） */
  lightStrength: number;
  /** 是否使用夜景底图与夜景精灵 */
  useNightSprites: boolean;
  /** 画面氛围罩色 */
  tintColor: string;
  /** 画面边缘暗角颜色 */
  vignetteColor: string;
  /** 地图外底色 */
  backdropColor: string;
}

export const TOWN_TIME_PERIODS: Record<TownTimePeriod, TownTimePeriodMeta> = {
  dawn: {
    period: 'dawn',
    label: '清晨',
    icon: 'sunrise',
    desc: '05:30–08:00 · 暖金柔粉晨曦与薄晨雾',
    lightStrength: 0.25,
    useNightSprites: false,
    tintColor: 'rgba(255, 206, 168, 0.20)',
    vignetteColor: 'rgba(244, 152, 134, 0.16)',
    backdropColor: '#86b56a',
  },
  day: {
    period: 'day',
    label: '白天',
    icon: 'sun',
    desc: '08:00–17:00 · 明媚温暖晴空日景',
    lightStrength: 0,
    useNightSprites: false,
    tintColor: 'rgba(255, 248, 220, 0.04)',
    vignetteColor: 'rgba(0, 0, 0, 0)',
    backdropColor: '#7eb652',
  },
  dusk: {
    period: 'dusk',
    label: '黄昏',
    icon: 'sunset',
    desc: '17:00–19:30 · 橘金琥珀夕阳余晖，窗灯渐亮',
    lightStrength: 0.68,
    useNightSprites: false,
    tintColor: 'rgba(226, 108, 42, 0.26)',
    vignetteColor: 'rgba(66, 26, 54, 0.28)',
    backdropColor: '#6f8548',
  },
  night: {
    period: 'night',
    label: '夜晚',
    icon: 'moon',
    desc: '19:30–05:30 · 暮蓝月夜、暖金窗灯与萤火虫',
    lightStrength: 1,
    useNightSprites: true,
    tintColor: 'rgba(18, 28, 64, 0.10)',
    vignetteColor: 'rgba(8, 12, 32, 0.26)',
    backdropColor: '#111b31',
  },
};

export const TOWN_TIME_MODE_OPTIONS: ReadonlyArray<{
  mode: TownTimeMode;
  label: string;
  icon: TownIconName;
  hint: string;
}> = [
  { mode: 'realtime', label: '跟随现实', icon: 'clock', hint: '默认 · 同步本地时钟' },
  { mode: 'dawn', label: '清晨', icon: 'sunrise', hint: '暖金柔粉晨曦' },
  { mode: 'day', label: '白天', icon: 'sun', hint: '明媚晴空日景' },
  { mode: 'dusk', label: '黄昏', icon: 'sunset', hint: '橘金夕阳余晖' },
  { mode: 'night', label: '夜晚', icon: 'moon', hint: '月夜窗灯萤火' },
];

export const TOWN_WEATHER_LABELS: Record<TownWeatherKind, { label: string; icon: TownIconName }> = {
  sunny: { label: '晴朗', icon: 'weather-sunny' },
  breezy: { label: '微风落英', icon: 'weather-breezy' },
  cloudy: { label: '多云微风', icon: 'weather-cloudy' },
  rain: { label: '细雨绵绵', icon: 'weather-rain' },
  storm: { label: '雷阵雨', icon: 'weather-storm' },
  fog: { label: '湖畔薄雾', icon: 'weather-fog' },
};

export function getWeatherIcon(kind: TownWeatherKind | string | null | undefined): TownIconName {
  if (kind && kind in TOWN_WEATHER_LABELS) {
    return TOWN_WEATHER_LABELS[kind as TownWeatherKind].icon;
  }
  return 'weather-sunny';
}

export function getPeriodIcon(period: TownTimePeriod | string | null | undefined): TownIconName {
  if (period && period in TOWN_TIME_PERIODS) {
    return TOWN_TIME_PERIODS[period as TownTimePeriod].icon;
  }
  return 'sun';
}

export function loadSavedTimeMode(): TownTimeMode {
  if (typeof window === 'undefined') return 'realtime';
  try {
    const raw = window.localStorage.getItem(TIME_MODE_STORAGE_KEY);
    if (
      raw === 'realtime' ||
      raw === 'dawn' ||
      raw === 'day' ||
      raw === 'dusk' ||
      raw === 'night'
    ) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'realtime';
}

export function saveTimeMode(mode: TownTimeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TIME_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

/** 按本地现实时间或手动模式解析当前街区时段 */
export function resolveTimePeriod(mode: TownTimeMode, date = new Date()): TownTimePeriod {
  if (mode !== 'realtime') return mode;
  const mins = date.getHours() * 60 + date.getMinutes();
  if (mins >= 5 * 60 + 30 && mins < 8 * 60) return 'dawn';
  if (mins >= 8 * 60 && mins < 17 * 60) return 'day';
  if (mins >= 17 * 60 && mins < 19 * 60 + 30) return 'dusk';
  return 'night';
}

export function formatLocalClock(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatWeatherCountdown(endsAt: number, nowMs = Date.now()): string {
  const remainSec = Math.max(0, Math.ceil((endsAt - nowMs) / 1000));
  const mm = String(Math.floor(remainSec / 60)).padStart(2, '0');
  const ss = String(remainSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

// =========================================================================
// 轻量零 GC 对象池动态天气渲染层（低配电脑 60fps 流畅）
// =========================================================================

interface RainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
  drift: number;
  alpha: number;
}

interface WaterRipple {
  active: boolean;
  wx: number;
  wy: number;
  age: number;
  maxAge: number;
  maxR: number;
}

interface DriftParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  colorIdx: number;
  isLeaf: boolean;
}

interface CloudShadow {
  x: number;
  y: number;
  rx: number;
  ry: number;
  speed: number;
  alpha: number;
}

interface FogBand {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

const PETAL_COLORS = ['#fbcfe8', '#f9a8d4', '#fff1f2', '#bbf7d0', '#86efac'] as const;

export class TownWeatherLayer {
  private readonly rainPool: RainDrop[] = [];
  private readonly ripplePool: WaterRipple[] = [];
  private readonly petalPool: DriftParticle[] = [];
  private readonly cloudPool: CloudShadow[] = [];
  private readonly fogPool: FogBand[] = [];

  private initialized = false;
  private lastTs = 0;
  private rippleSpawnAccum = 0;
  private flashAlpha = 0;
  private nextFlashAt = 0;

  private ensureInit(viewW: number, viewH: number, now: number): void {
    if (this.initialized) return;
    this.initialized = true;
    const w = Math.max(800, viewW);
    const h = Math.max(600, viewH);

    for (let i = 0; i < 125; i += 1) {
      this.rainPool.push({
        x: Math.random() * (w + 220) - 110,
        y: Math.random() * h,
        len: 12 + Math.random() * 14,
        speed: 440 + Math.random() * 240,
        drift: -115 - Math.random() * 55,
        alpha: 0.25 + Math.random() * 0.35,
      });
    }

    for (let i = 0; i < 34; i += 1) {
      this.ripplePool.push({
        active: false,
        wx: 0,
        wy: 0,
        age: 0,
        maxAge: 0.85,
        maxR: 12,
      });
    }

    for (let i = 0; i < 40; i += 1) {
      this.petalPool.push({
        x: Math.random() * (w + 160) - 80,
        y: Math.random() * h,
        vx: 26 + Math.random() * 34,
        vy: 18 + Math.random() * 24,
        size: 3 + Math.random() * 2.5,
        phase: Math.random() * Math.PI * 2,
        colorIdx: i % PETAL_COLORS.length,
        isLeaf: i % 3 === 2,
      });
    }

    for (let i = 0; i < 7; i += 1) {
      this.cloudPool.push({
        x: (i / 7) * (w + 600) - 300,
        y: (i * 173) % (h + 160) - 80,
        rx: 140 + (i % 3) * 65,
        ry: 62 + (i % 2) * 28,
        speed: 14 + (i % 3) * 6,
        alpha: 0.08 + (i % 3) * 0.025,
      });
    }

    for (let i = 0; i < 7; i += 1) {
      this.fogPool.push({
        x: (i / 7) * (w + 500) - 250,
        y: (i / 7) * h + (i % 2) * 32,
        w: 360 + (i % 3) * 140,
        h: 110 + (i % 2) * 48,
        speed: 10 + (i % 3) * 5,
        alpha: 0.14 + (i % 3) * 0.04,
      });
    }

    this.nextFlashAt = now + 4500 + Math.random() * 5500;
  }

  /**
   * 渲染世界坐标系内的雨滴涟漪（在实体之后、屏幕氛围之前）
   */
  renderWorldEffects(
    ctx: CanvasRenderingContext2D,
    weather: TownWeatherState | null,
    period: TownTimePeriod,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    now: number,
  ): void {
    this.ensureInit(viewW, viewH, now);
    const dt = this.lastTs ? Math.min(0.05, Math.max(0.004, (now - this.lastTs) / 1000)) : 0.016;
    this.lastTs = now;

    const kind: TownWeatherKind = weather?.kind ?? 'sunny';
    if (kind !== 'rain' && kind !== 'storm') return;

    const spawnRate = kind === 'storm' ? 28 : 16;
    this.rippleSpawnAccum += dt * spawnRate;
    while (this.rippleSpawnAccum >= 1) {
      this.rippleSpawnAccum -= 1;
      const slot = this.ripplePool.find((r) => !r.active);
      if (!slot) break;
      slot.active = true;
      slot.age = 0;
      // 约 35% 涟漪落在动物园池塘水面（如果在视野内），更显生动
      const pondInView =
        PARK_POND.x + PARK_POND.w >= camX &&
        PARK_POND.x <= camX + viewW &&
        PARK_POND.y + PARK_POND.h >= camY &&
        PARK_POND.y <= camY + viewH;
      if (pondInView && Math.random() < 0.38) {
        slot.wx = PARK_POND.x + 18 + Math.random() * (PARK_POND.w - 36);
        slot.wy = PARK_POND.y + 18 + Math.random() * (PARK_POND.h - 36);
        slot.maxAge = 0.72 + Math.random() * 0.35;
        slot.maxR = 12 + Math.random() * 7;
      } else {
        slot.wx = camX + Math.random() * viewW;
        slot.wy = camY + Math.random() * viewH;
        slot.maxAge = 0.55 + Math.random() * 0.25;
        slot.maxR = 7 + Math.random() * 5;
      }
    }

    const isDark = period === 'night' || period === 'dusk';
    ctx.save();
    ctx.lineWidth = 1.3;
    for (const r of this.ripplePool) {
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.active = false;
        continue;
      }
      const p = r.age / r.maxAge;
      const rad = 2 + p * r.maxR;
      const alpha = (1 - p) * (isDark ? 0.48 : 0.42);
      ctx.strokeStyle = isDark
        ? `rgba(186, 230, 253, ${alpha})`
        : `rgba(235, 248, 255, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(r.wx, r.wy, rad, rad * 0.48, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 渲染视口坐标系内的时段色罩 + 动态天气粒子（雨丝/雷光/落英/云影/薄雾/暖阳光尘）
   */
  renderScreenOverlay(
    ctx: CanvasRenderingContext2D,
    weather: TownWeatherState | null,
    period: TownTimePeriod,
    viewW: number,
    viewH: number,
    now: number,
  ): void {
    this.ensureInit(viewW, viewH, now);
    const dt = this.lastTs ? Math.min(0.05, Math.max(0.004, (now - this.lastTs) / 1000)) : 0.016;
    const kind: TownWeatherKind = weather?.kind ?? 'sunny';
    const pMeta = TOWN_TIME_PERIODS[period];

    ctx.save();

    // 1. 四时段细腻氛围色调与边缘暗角
    if (pMeta.tintColor !== 'rgba(0, 0, 0, 0)') {
      ctx.fillStyle = pMeta.tintColor;
      ctx.fillRect(0, 0, viewW, viewH);
    }
    if (period === 'dawn') {
      // 清晨斜向柔金晨曦微光 + 底部薄晨雾
      const sunGrad = ctx.createLinearGradient(0, 0, viewW * 0.7, viewH * 0.7);
      sunGrad.addColorStop(0, 'rgba(255, 222, 166, 0.22)');
      sunGrad.addColorStop(0.55, 'rgba(255, 198, 178, 0.08)');
      sunGrad.addColorStop(1, 'rgba(255, 240, 230, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, viewW, viewH);
    } else if (period === 'dusk') {
      // 黄昏橘金夕阳梯度
      const duskGrad = ctx.createLinearGradient(viewW, 0, 0, viewH);
      duskGrad.addColorStop(0, 'rgba(255, 168, 76, 0.22)');
      duskGrad.addColorStop(0.55, 'rgba(218, 92, 52, 0.14)');
      duskGrad.addColorStop(1, 'rgba(54, 24, 62, 0.24)');
      ctx.fillStyle = duskGrad;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    if (pMeta.vignetteColor !== 'rgba(0, 0, 0, 0)') {
      const vig = ctx.createRadialGradient(
        viewW / 2,
        viewH / 2,
        Math.min(viewW, viewH) * 0.3,
        viewW / 2,
        viewH / 2,
        Math.max(viewW, viewH) * 0.72,
      );
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(1, pMeta.vignetteColor);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    // 2. 天气专属氛围与粒子
    if (kind === 'sunny') {
      this.drawSunnyMotes(ctx, viewW, viewH, now, period);
    } else if (kind === 'breezy') {
      this.drawBreezyPetals(ctx, viewW, viewH, dt, now, period);
    } else if (kind === 'cloudy') {
      this.drawCloudShadows(ctx, viewW, viewH, dt, period);
    } else if (kind === 'rain' || kind === 'storm') {
      this.drawRainAndStorm(ctx, viewW, viewH, dt, now, kind === 'storm', period);
    } else if (kind === 'fog') {
      this.drawFogBands(ctx, viewW, viewH, dt, period);
    }

    ctx.restore();
  }

  private drawSunnyMotes(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    now: number,
    period: TownTimePeriod,
  ): void {
    if (period === 'night') return;
    // 暖阳斜射光斑
    if (period === 'day' || period === 'dawn') {
      const beam = ctx.createLinearGradient(0, 0, viewW * 0.65, viewH * 0.65);
      beam.addColorStop(0, 'rgba(255, 247, 200, 0.12)');
      beam.addColorStop(1, 'rgba(255, 247, 200, 0)');
      ctx.fillStyle = beam;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    for (let i = 0; i < 18; i += 1) {
      const x = ((i * 197.3 + now * (0.015 + (i % 3) * 0.005)) % (viewW + 80)) - 40;
      const y = ((i * 131.7 + now * (0.009 + (i % 4) * 0.003)) % (viewH + 80)) - 40;
      const alpha = 0.22 + 0.18 * Math.sin(now * 0.0028 + i * 1.9);
      ctx.fillStyle = `rgba(255, 249, 208, ${alpha})`;
      ctx.fillRect(x + Math.sin(now * 0.0018 + i) * 10, y, 2.8, 2.8);
    }
  }

  private drawBreezyPetals(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dt: number,
    now: number,
    period: TownTimePeriod,
  ): void {
    const dim = period === 'night' ? 0.72 : 0.92;
    for (const p of this.petalPool) {
      p.x += (p.vx + Math.sin(now * 0.0018 + p.phase) * 18) * dt;
      p.y += (p.vy + Math.cos(now * 0.0022 + p.phase) * 8) * dt;
      if (p.x > viewW + 40) p.x = -30;
      if (p.y > viewH + 40) {
        p.y = -20;
        p.x = Math.random() * viewW;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.sin(now * 0.003 + p.phase) * 0.7);
      ctx.globalAlpha = dim;
      ctx.fillStyle = PETAL_COLORS[p.colorIdx];
      if (p.isLeaf) {
        ctx.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9);
      } else {
        ctx.fillRect(-p.size * 0.85, -p.size * 0.55, p.size * 1.7, p.size * 1.1);
        ctx.fillStyle = 'rgba(255, 250, 252, 0.75)';
        ctx.fillRect(-p.size * 0.35, -p.size * 0.3, p.size * 0.7, p.size * 0.5);
      }
      ctx.restore();
    }
  }

  private drawCloudShadows(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dt: number,
    period: TownTimePeriod,
  ): void {
    const isNight = period === 'night';
    ctx.fillStyle = isNight ? 'rgba(12, 18, 36, 0.14)' : 'rgba(54, 72, 98, 0.10)';
    ctx.fillRect(0, 0, viewW, viewH);

    for (const c of this.cloudPool) {
      c.x += c.speed * dt;
      if (c.x - c.rx > viewW + 120) {
        c.x = -c.rx - 80;
      }
      const grad = ctx.createRadialGradient(c.x, c.y, c.rx * 0.15, c.x, c.y, c.rx);
      const a = isNight ? c.alpha * 1.25 : c.alpha;
      grad.addColorStop(0, `rgba(26, 38, 60, ${a})`);
      grad.addColorStop(1, 'rgba(26, 38, 60, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, c.rx, c.ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawRainAndStorm(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dt: number,
    now: number,
    isStorm: boolean,
    period: TownTimePeriod,
  ): void {
    // 湿润阴云色调
    const tintAlpha = isStorm
      ? period === 'night'
        ? 0.24
        : 0.22
      : period === 'night'
        ? 0.14
        : 0.12;
    ctx.fillStyle = `rgba(24, 44, 78, ${tintAlpha})`;
    ctx.fillRect(0, 0, viewW, viewH);

    // 斜向半透明雨丝
    const dropCount = isStorm ? this.rainPool.length : 72;
    const speedMult = isStorm ? 1.32 : 0.92;
    const streakColor =
      period === 'night' ? 'rgba(186, 228, 255, ' : 'rgba(218, 240, 255, ';

    ctx.lineCap = 'round';
    ctx.lineWidth = isStorm ? 1.55 : 1.2;
    for (let i = 0; i < dropCount; i += 1) {
      const d = this.rainPool[i];
      d.x += d.drift * speedMult * dt;
      d.y += d.speed * speedMult * dt;
      if (d.y > viewH + 24 || d.x < -80) {
        d.x = Math.random() * (viewW + 240) - 40;
        d.y = -20 - Math.random() * 60;
      }
      ctx.strokeStyle = `${streakColor}${Math.min(0.7, d.alpha * (isStorm ? 1.25 : 1))})`;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x + d.drift * 0.032, d.y + d.len);
      ctx.stroke();
    }

    // 雷阵雨偶发极轻柔的远方闪电微光（柔和不刺眼）
    if (isStorm) {
      if (now >= this.nextFlashAt) {
        this.flashAlpha = 0.17;
        this.nextFlashAt = now + 6200 + Math.random() * 8800;
      }
      if (this.flashAlpha > 0.004) {
        ctx.fillStyle = `rgba(232, 244, 255, ${this.flashAlpha})`;
        ctx.fillRect(0, 0, viewW, viewH);
        this.flashAlpha = Math.max(0, this.flashAlpha - dt * 0.65);
      }
    }
  }

  private drawFogBands(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dt: number,
    period: TownTimePeriod,
  ): void {
    const isNight = period === 'night';
    ctx.fillStyle = isNight ? 'rgba(148, 174, 206, 0.12)' : 'rgba(236, 244, 248, 0.18)';
    ctx.fillRect(0, 0, viewW, viewH);

    for (const f of this.fogPool) {
      f.x += f.speed * dt;
      if (f.x - f.w * 0.5 > viewW + 100) {
        f.x = -f.w * 0.5 - 80;
      }
      const grad = ctx.createRadialGradient(f.x, f.y, f.h * 0.12, f.x, f.y, f.w * 0.55);
      const baseRgb = isNight ? '176, 198, 224' : '244, 248, 252';
      grad.addColorStop(0, `rgba(${baseRgb}, ${f.alpha})`);
      grad.addColorStop(0.65, `rgba(${baseRgb}, ${f.alpha * 0.45})`);
      grad.addColorStop(1, `rgba(${baseRgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y, f.w * 0.55, f.h * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
