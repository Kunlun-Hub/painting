// 2D 像素艺术街区 Canvas 渲染器：离屏静态地图缓存 + 视口裁剪 + Y 轴深度排序 + 日/夜主题联动
import type { TownBillboardSlot } from '@/api/client';
import {
  AVENUE,
  AXIS,
  BUILDINGS,
  BUSHES,
  DISTRICT_LABELS,
  FLOWER_BEDS,
  FOUNTAIN,
  GROUND,
  INTERACTIVE_SPOTS,
  PARK_POND,
  STREETLIGHTS,
  STREET_PROPS,
  TOWN_H,
  TOWN_W,
  TREES,
  type BuildingDef,
  type InteractiveSpot,
  type InteractiveTarget,
  type StreetPropDef,
  type TreeDef,
} from './townMap';
import type { TownDir } from './townSocket';

export interface RenderAvatar {
  id: string;
  nickname: string;
  x: number;
  y: number;
  dir: TownDir;
  moving: boolean;
  avatarColor: string;
  hat: string | null;
  title: string | null;
  titleLabel?: string | null;
  aura: string | null;
  outfit: string | null;
  isSelf?: boolean;
  isGuest?: boolean;
}

export interface ChatBubble {
  id: string;
  text: string;
  expiresAt: number;
}

export interface EmoteBubble {
  id: string;
  key: string;
  startedAt: number;
  expiresAt: number;
}

export interface CoinFloat {
  x: number;
  y: number;
  text: string;
  color: string;
  startedAt: number;
  expiresAt: number;
}

export interface TownRenderFrame {
  theme: 'dark' | 'light';
  now: number;
  camX: number;
  camY: number;
  viewW: number;
  viewH: number;
  slots: readonly TownBillboardSlot[];
  avatars: readonly RenderAvatar[];
  nearby: InteractiveTarget | null;
  walkTarget: { x: number; y: number; until: number } | null;
  chatBubbles: ReadonlyMap<string, ChatBubble>;
  emoteBubbles: ReadonlyMap<string, EmoteBubble>;
  coinFloats: readonly CoinFloat[];
  onVisibleActiveBillboard?: (slotId: string) => void;
}

const EMOTE_META: Record<string, { label: string; bg: string; fg: string }> = {
  wave: { label: 'HI!', bg: '#fef08a', fg: '#713f12' },
  heart: { label: '♥', bg: '#fecdd3', fg: '#be123c' },
  sparkle: { label: '✦', bg: '#e0f2fe', fg: '#0369a1' },
  music: { label: '♪', bg: '#f3e8ff', fg: '#7e22ce' },
  coffee: { label: '☕', bg: '#ffedd5', fg: '#9a3412' },
  fire: { label: '★', bg: '#fee2e2', fg: '#b91c1c' },
  art: { label: 'ART', bg: '#dcfce7', fg: '#15803d' },
  star: { label: 'WOW', bg: '#fef3c7', fg: '#b45309' },
};

const SPOT_GLYPH: Record<InteractiveSpot['kind'], string> = {
  portal: '→',
  checkin: '★',
  jukebox: '♪',
  notices: '✎',
  shop: '◆',
  job: '✦',
};

const BUILDING_PAD = 36;

/** 像素风工具：颜色混合/透明度/稳定随机 */
function parseHex(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace('#', '');
  if (value.length === 3) {
    return {
      r: Number.parseInt(value[0] + value[0], 16),
      g: Number.parseInt(value[1] + value[1], 16),
      b: Number.parseInt(value[2] + value[2], 16),
    };
  }
  return {
    r: Number.parseInt(value.slice(0, 2), 16) || 0,
    g: Number.parseInt(value.slice(2, 4), 16) || 0,
    b: Number.parseInt(value.slice(4, 6), 16) || 0,
  };
}

function mixHex(hex: string, target: string, amount: number): string {
  const a = parseHex(hex);
  const b = parseHex(target);
  const t = Math.max(0, Math.min(1, amount));
  const r = Math.round(a.r + (b.r - a.r) * t);
  const g = Math.round(a.g + (b.g - a.g) * t);
  const bl = Math.round(a.b + (b.b - a.b) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl
    .toString(16)
    .padStart(2, '0')}`;
}

function shadeHex(hex: string, amount: number): string {
  return amount >= 0 ? mixHex(hex, '#ffffff', amount) : mixHex(hex, '#000000', -amount);
}

function hexAlpha(hex: string, alpha: number): string {
  const { r, g, b } = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 稳定的像素噪声：同一棵树的块面明暗不会逐帧闪动 */
function pixelNoise(x: number, y: number, seed: number): number {
  let h = Math.imul(x + 0x9e37, 374761393) + Math.imul(y + 0x85eb, 668265263) + seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface PixelSprite {
  canvas: HTMLCanvasElement;
  cell: number;
  originX: number;
  originY: number;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function truncatedText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

/** 绘制单个像素小人（街区主画布与装扮商店预览共用） */
export function drawPixelAvatar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  avatar: Pick<
    RenderAvatar,
    'dir' | 'moving' | 'avatarColor' | 'hat' | 'aura' | 'outfit' | 'isGuest'
  >,
  now: number,
  scale = 1,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  const phase = avatar.moving ? Math.sin(now * 0.015) : 0;
  const bounce = avatar.moving ? Math.abs(phase) * -3.5 : Math.sin(now * 0.003) * -0.8;

  // 脚下光环 Aura
  if (avatar.aura) {
    drawAura(ctx, avatar.aura, now);
  }

  // 地面阴影
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 12, 13, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 腿部（行走摆动）
  const leftLegY = 5 + (avatar.moving ? Math.max(0, phase * 3.5) : 0);
  const rightLegY = 5 + (avatar.moving ? Math.max(0, -phase * 3.5) : 0);
  ctx.fillStyle = '#262335';
  ctx.fillRect(-7, leftLegY, 5, 7);
  ctx.fillRect(2, rightLegY, 5, 7);

  ctx.translate(0, bounce);

  // 身体底色 / 服饰 Outfit
  const bodyColor = avatar.isGuest ? '#94a3b8' : avatar.avatarColor || '#e07a5f';
  ctx.fillStyle = bodyColor;
  roundRectPath(ctx, -10, -8, 20, 16, 4);
  ctx.fill();

  drawOutfit(ctx, avatar.outfit);

  // 身体描边
  ctx.strokeStyle = 'rgba(15, 13, 22, 0.72)';
  ctx.lineWidth = 1.6;
  roundRectPath(ctx, -10, -8, 20, 16, 4);
  ctx.stroke();

  // 像素头部
  ctx.fillStyle = '#fde6c4';
  roundRectPath(ctx, -9.5, -24, 19, 17, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(15, 13, 22, 0.72)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 头发顶盖
  ctx.fillStyle = avatar.isGuest ? '#475569' : '#2b2438';
  roundRectPath(ctx, -10, -25, 20, 7, 4);
  ctx.fill();

  // 朝向表情（眼睛）
  if (avatar.dir !== 'up') {
    const eyeShiftX = avatar.dir === 'left' ? -2.4 : avatar.dir === 'right' ? 2.4 : 0;
    ctx.fillStyle = '#18151f';
    ctx.fillRect(-4.5 + eyeShiftX, -15.5, 2.6, 3.4);
    ctx.fillRect(2.1 + eyeShiftX, -15.5, 2.6, 3.4);
    // 腮红
    ctx.fillStyle = 'rgba(244, 114, 182, 0.45)';
    ctx.fillRect(-7 + eyeShiftX, -12, 2.6, 1.6);
    ctx.fillRect(4.5 + eyeShiftX, -12, 2.6, 1.6);
  }

  // 头顶帽子 Hat
  if (avatar.hat) {
    drawHat(ctx, avatar.hat, now);
  }

  ctx.restore();
}

function drawAura(ctx: CanvasRenderingContext2D, aura: string, now: number): void {
  const pulse = 0.65 + 0.35 * Math.sin(now * 0.005);
  ctx.save();
  if (aura === 'aura_gold') {
    ctx.strokeStyle = `rgba(251, 191, 36, ${0.75 * pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 11, 21, 9.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(251, 191, 36, ${0.18 * pulse})`;
    ctx.fill();
  } else if (aura === 'aura_neon') {
    ctx.strokeStyle = `rgba(192, 132, 252, ${0.85 * pulse})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(0, 11, 19 + pulse * 3, 8.5 + pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(244, 114, 182, ${0.6 * pulse})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 11, 15, 6.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (aura === 'aura_star') {
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, 11, 19, 8.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 4; i += 1) {
      const angle = now * 0.0025 + (i * Math.PI) / 2;
      const sx = Math.cos(angle) * 19;
      const sy = 11 + Math.sin(angle) * 8.5;
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(sx - 2, sy - 2, 4, 4);
    }
  } else if (aura === 'aura_sakura') {
    for (let i = 0; i < 5; i += 1) {
      const a = now * 0.0018 + i * 1.25;
      const px = Math.cos(a) * 18;
      const py = 6 + Math.sin(a * 1.3) * 8;
      ctx.fillStyle = 'rgba(249, 168, 212, 0.85)';
      ctx.fillRect(px - 2, py - 1.5, 4, 3);
    }
  } else if (aura === 'aura_spark') {
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.8 * pulse})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.ellipse(0, 11, 19, 8.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawOutfit(ctx: CanvasRenderingContext2D, outfit: string | null): void {
  if (!outfit) return;
  if (outfit === 'outfit_apron') {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(-6, -4, 12, 11);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-3, 0, 2.5, 2.5);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(1.5, 2, 2.5, 2.5);
  } else if (outfit === 'outfit_barista') {
    ctx.fillStyle = '#78350f';
    ctx.fillRect(-8, -6, 16, 13);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(-2, -6, 4, 6);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-3, -5, 6, 2);
  } else if (outfit === 'outfit_hoodie') {
    ctx.fillStyle = '#10b981';
    ctx.fillRect(-9, -6, 18, 13);
    ctx.fillStyle = '#ecfdf5';
    ctx.fillRect(-5, 1, 10, 4);
  } else if (outfit === 'outfit_cyber') {
    ctx.fillStyle = '#312e81';
    ctx.fillRect(-9.5, -7, 19, 14);
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(-9.5, -5, 2, 11);
    ctx.fillRect(7.5, -5, 2, 11);
    ctx.fillStyle = '#f472b6';
    ctx.fillRect(-3, -3, 6, 2);
  } else if (outfit === 'outfit_tuxedo') {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-9.5, -7, 19, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-3, -7, 6, 10);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-3, -5, 6, 2.2);
  }
}

function drawHat(ctx: CanvasRenderingContext2D, hat: string, now: number): void {
  if (hat === 'hat_sprout') {
    const sway = Math.sin(now * 0.006) * 1.5;
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(-1, -31, 2, 7);
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(-6 + sway, -33, 5, 3);
    ctx.fillRect(1 + sway, -34, 5, 3);
  } else if (hat === 'hat_beret') {
    ctx.fillStyle = '#dc2626';
    roundRectPath(ctx, -11, -30, 22, 8, 4);
    ctx.fill();
    ctx.fillStyle = '#991b1b';
    ctx.fillRect(-2, -32, 4, 3);
  } else if (hat === 'hat_cat_ears') {
    ctx.fillStyle = '#f472b6';
    ctx.beginPath();
    ctx.moveTo(-9, -23);
    ctx.lineTo(-6, -33);
    ctx.lineTo(-2, -24);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(9, -23);
    ctx.lineTo(6, -33);
    ctx.lineTo(2, -24);
    ctx.closePath();
    ctx.fill();
  } else if (hat === 'hat_visor') {
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(-9, -18, 18, 5);
    ctx.fillStyle = '#bae6fd';
    ctx.fillRect(-7, -17, 6, 2);
  } else if (hat === 'hat_crown') {
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(-8, -24);
    ctx.lineTo(-8, -33);
    ctx.lineTo(-3, -28);
    ctx.lineTo(0, -34);
    ctx.lineTo(3, -28);
    ctx.lineTo(8, -33);
    ctx.lineTo(8, -24);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-1.5, -27, 3, 2.5);
  }
}

interface DepthItem {
  baseY: number;
  draw: () => void;
}

export class TownRenderer {
  private bgCanvas: HTMLCanvasElement | null = null;
  private bgTheme: 'dark' | 'light' | null = null;
  private readonly buildingCache = new Map<string, HTMLCanvasElement>();
  private readonly treeCache = new Map<string, PixelSprite>();
  private readonly bushCache = new Map<string, PixelSprite>();
  private readonly imageCache = new Map<
    string,
    { img: HTMLImageElement; loaded: boolean; failed: boolean }
  >();

  dispose(): void {
    this.bgCanvas = null;
    this.bgTheme = null;
    this.buildingCache.clear();
    this.treeCache.clear();
    this.bushCache.clear();
    this.imageCache.clear();
  }

  render(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
    this.ensureBackground(frame.theme);
    const { camX, camY, viewW, viewH, now, theme } = frame;
    const isNight = theme === 'dark';

    // 1. 视口裁剪绘制离屏静态底图（极快）
    if (this.bgCanvas) {
      const sx = Math.max(0, Math.floor(camX));
      const sy = Math.max(0, Math.floor(camY));
      const sw = Math.min(TOWN_W - sx, Math.ceil(viewW + 2));
      const sh = Math.min(TOWN_H - sy, Math.ceil(viewH + 2));
      const dx = sx - camX;
      const dy = sy - camY;
      ctx.fillStyle = isNight ? '#0e111a' : '#d6e3cf';
      ctx.fillRect(0, 0, viewW, viewH);
      if (sw > 0 && sh > 0) {
        ctx.drawImage(this.bgCanvas, sx, sy, sw, sh, dx, dy, sw, sh);
      }
    }

    ctx.save();
    ctx.translate(-camX, -camY);

    // 2. 动态水面与地面互动光圈（始终位于角色脚下）
    this.drawFountainAnim(ctx, now, isNight);
    this.drawPondAnim(ctx, now, isNight);
    this.drawInteractiveGrounds(ctx, frame);

    // 3. 点击寻路目标涟漪
    if (frame.walkTarget && frame.walkTarget.until > now) {
      const t = 1 - (frame.walkTarget.until - now) / 900;
      const r = 8 + Math.max(0, t) * 18;
      ctx.strokeStyle = isNight ? 'rgba(56, 189, 248, 0.7)' : 'rgba(232, 115, 74, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(frame.walkTarget.x, frame.walkTarget.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = isNight ? 'rgba(56, 189, 248, 0.22)' : 'rgba(232, 115, 74, 0.2)';
      ctx.beginPath();
      ctx.arc(frame.walkTarget.x, frame.walkTarget.y, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    const inView = (x: number, y: number, w: number, h: number, margin = 120): boolean =>
      x + w >= camX - margin &&
      x <= camX + viewW + margin &&
      y + h >= camY - margin &&
      y <= camY + viewH + margin;

    // 4. 场景实体统一按着地 Y 排序：建筑、树木、街景、广告牌、角色互相正确遮挡
    const items: DepthItem[] = [];

    for (const b of BUILDINGS) {
      if (!inView(b.x, b.y, b.w, b.h)) continue;
      const sprite = this.getBuildingSprite(b, isNight);
      items.push({
        baseY: b.y + b.h,
        draw: () => {
          ctx.drawImage(sprite, b.x - BUILDING_PAD, b.y - BUILDING_PAD);
        },
      });
    }

    for (const tree of TREES) {
      if (!inView(tree.x - tree.r, tree.y - tree.r * 1.3, tree.r * 2, tree.r * 2.1)) continue;
      items.push({
        baseY: tree.y + tree.r * 0.76,
        draw: () => this.drawTree(ctx, tree, isNight),
      });
    }

    for (const prop of STREET_PROPS) {
      if (!inView(prop.x - 60, prop.y - 70, 120, 90)) continue;
      items.push({
        baseY: prop.y + 2,
        draw: () => this.drawStreetProp(ctx, prop, isNight),
      });
    }

    for (const spot of INTERACTIVE_SPOTS) {
      if (spot.kind === 'portal') continue;
      if (!inView(spot.x - 40, spot.y - 50, 80, 70)) continue;
      items.push({
        baseY: spot.y + 6,
        draw: () => this.drawSpotKiosk(ctx, spot, isNight),
      });
    }

    for (const slot of frame.slots) {
      if (!inView(slot.x, slot.y, slot.w, slot.h + 18, 40)) continue;
      items.push({
        baseY: slot.y + slot.h + 12,
        draw: () => this.drawBillboardSlot(ctx, frame, slot, isNight),
      });
    }

    for (const avatar of frame.avatars) {
      if (
        avatar.x < camX - 90 ||
        avatar.x > camX + viewW + 90 ||
        avatar.y < camY - 120 ||
        avatar.y > camY + viewH + 80
      ) {
        continue;
      }
      items.push({
        baseY: avatar.y,
        draw: () => this.drawAvatarWithOverlays(ctx, avatar, frame, isNight),
      });
    }

    items.sort((a, b) => a.baseY - b.baseY);
    for (const item of items) item.draw();

    // 5. 地标标签始终置于场景之上，保证指引清晰
    this.drawSpotLabels(ctx, frame);

    // 6. 夜景路灯光晕（轻量径向渐变，无 CSS blur）
    if (isNight) {
      this.drawNightLights(ctx, camX, camY, viewW, viewH, now);
    }

    // 7. 飘字特效（金币奖励）
    for (const fl of frame.coinFloats) {
      const p = (now - fl.startedAt) / Math.max(1, fl.expiresAt - fl.startedAt);
      if (p < 0 || p > 1) continue;
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0b0a0d';
      ctx.fillText(fl.text, fl.x + 1, fl.y - p * 42 + 1);
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.text, fl.x, fl.y - p * 42);
      ctx.restore();
    }

    ctx.restore();
  }

  private ensureBackground(theme: 'dark' | 'light'): void {
    if (this.bgCanvas && this.bgTheme === theme) return;
    if (!this.bgCanvas) {
      this.bgCanvas = document.createElement('canvas');
      this.bgCanvas.width = TOWN_W;
      this.bgCanvas.height = TOWN_H;
    }
    this.bgTheme = theme;
    const ctx = this.bgCanvas.getContext('2d');
    if (!ctx) return;
    this.bakeStaticMap(ctx, theme === 'dark');
  }

  /** 静态地表：草地、分区分色、道路衔接、广场铺装、水景岸线、植被与街灯 */
  private bakeStaticMap(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const rnd = mulberry32(98712631);

    // 基底草坪
    ctx.fillStyle = isNight ? '#111922' : '#b8d69e';
    ctx.fillRect(0, 0, TOWN_W, TOWN_H);

    // 草坪明暗棋盘与草簇，远看有层次，近看不噪
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.016)' : 'rgba(56,98,45,0.045)';
    for (let x = 0; x < TOWN_W; x += 40) {
      for (let y = 0; y < TOWN_H; y += 40) {
        if (((x + y) / 40) % 2 === 0) ctx.fillRect(x, y, 40, 40);
      }
    }
    for (let i = 0; i < 1100; i += 1) {
      const x = Math.floor(rnd() * TOWN_W);
      const y = Math.floor(rnd() * TOWN_H);
      const light = rnd() < 0.45;
      ctx.fillStyle = isNight
        ? light
          ? 'rgba(148, 190, 150, 0.08)'
          : 'rgba(8, 20, 14, 0.16)'
        : light
          ? 'rgba(232, 244, 194, 0.34)'
          : 'rgba(74, 120, 58, 0.24)';
      ctx.fillRect(x, y, 2 + Math.floor(rnd() * 3), 1 + Math.floor(rnd() * 2));
    }

    // 公园草地（西南）
    this.fillRoundedArea(ctx, GROUND.park, isNight ? '#10251f' : '#a9d296');
    ctx.save();
    roundRectPath(
      ctx,
      GROUND.park.x,
      GROUND.park.y,
      GROUND.park.w,
      GROUND.park.h,
      GROUND.park.radius,
    );
    ctx.clip();
    ctx.fillStyle = isNight ? 'rgba(126, 211, 154, 0.028)' : 'rgba(94, 153, 74, 0.10)';
    for (let x = GROUND.park.x; x < GROUND.park.x + GROUND.park.w; x += 86) {
      ctx.fillRect(x, GROUND.park.y, 32, GROUND.park.h);
    }
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.045)' : 'rgba(52, 105, 42, 0.10)';
    ctx.lineWidth = 1;
    for (let y = GROUND.park.y + 32; y < GROUND.park.y + GROUND.park.h; y += 64) {
      ctx.beginPath();
      ctx.moveTo(GROUND.park.x, y);
      ctx.lineTo(GROUND.park.x + GROUND.park.w, y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = isNight ? 'rgba(74, 155, 119, 0.34)' : 'rgba(66, 130, 58, 0.38)';
    ctx.lineWidth = 3;
    roundRectPath(
      ctx,
      GROUND.park.x,
      GROUND.park.y,
      GROUND.park.w,
      GROUND.park.h,
      GROUND.park.radius,
    );
    ctx.stroke();

    // 游戏街区深色铺装（东南）
    this.fillRoundedArea(ctx, GROUND.arcade, isNight ? '#181427' : '#d7d0e1');
    ctx.save();
    roundRectPath(
      ctx,
      GROUND.arcade.x,
      GROUND.arcade.y,
      GROUND.arcade.w,
      GROUND.arcade.h,
      GROUND.arcade.radius,
    );
    ctx.clip();
    for (let x = GROUND.arcade.x; x < GROUND.arcade.x + GROUND.arcade.w; x += 48) {
      for (let y = GROUND.arcade.y; y < GROUND.arcade.y + GROUND.arcade.h; y += 48) {
        const dark = Math.floor((x - GROUND.arcade.x) / 48 + (y - GROUND.arcade.y) / 48) % 2;
        ctx.fillStyle = isNight
          ? dark
            ? 'rgba(104, 78, 160, 0.08)'
            : 'rgba(255,255,255,0.012)'
          : dark
            ? 'rgba(124, 104, 158, 0.08)'
            : 'rgba(255,255,255,0.12)';
        ctx.fillRect(x, y, 48, 48);
      }
    }
    ctx.strokeStyle = isNight ? 'rgba(192, 132, 252, 0.15)' : 'rgba(139, 92, 246, 0.14)';
    ctx.lineWidth = 2;
    for (let x = GROUND.arcade.x; x < GROUND.arcade.x + GROUND.arcade.w; x += 96) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND.arcade.y);
      ctx.lineTo(x, GROUND.arcade.y + GROUND.arcade.h);
      ctx.stroke();
    }
    for (let y = GROUND.arcade.y; y < GROUND.arcade.y + GROUND.arcade.h; y += 96) {
      ctx.beginPath();
      ctx.moveTo(GROUND.arcade.x, y);
      ctx.lineTo(GROUND.arcade.x + GROUND.arcade.w, y);
      ctx.stroke();
    }
    ctx.restore();

    // 北区广场铺装（美术馆 / 潮品店 / 画室前）
    this.fillRoundedArea(ctx, GROUND.northPlaza, isNight ? '#171b28' : '#e5ded1');
    ctx.save();
    roundRectPath(
      ctx,
      GROUND.northPlaza.x,
      GROUND.northPlaza.y,
      GROUND.northPlaza.w,
      GROUND.northPlaza.h,
      GROUND.northPlaza.radius,
    );
    ctx.clip();
    for (let y = GROUND.northPlaza.y; y < GROUND.northPlaza.y + GROUND.northPlaza.h; y += 26) {
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.018)' : 'rgba(120, 100, 75, 0.055)';
      ctx.fillRect(GROUND.northPlaza.x, y, GROUND.northPlaza.w, 13);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.03)' : 'rgba(120, 100, 75, 0.10)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(GROUND.northPlaza.x, y);
      ctx.lineTo(GROUND.northPlaza.x + GROUND.northPlaza.w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.035)' : 'rgba(120, 100, 75, 0.09)';
    for (let x = GROUND.northPlaza.x; x < GROUND.northPlaza.x + GROUND.northPlaza.w; x += 52) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND.northPlaza.y);
      ctx.lineTo(x, GROUND.northPlaza.y + GROUND.northPlaza.h);
      ctx.stroke();
    }
    // 建筑前的绿化种植带
    ctx.fillStyle = isNight ? 'rgba(44, 92, 70, 0.38)' : 'rgba(112, 158, 92, 0.34)';
    ctx.fillRect(GROUND.northPlaza.x + 20, 560, GROUND.northPlaza.w - 40, 34);
    ctx.fillStyle = isNight ? 'rgba(122, 184, 132, 0.28)' : 'rgba(74, 132, 66, 0.36)';
    for (let x = GROUND.northPlaza.x + 34; x < GROUND.northPlaza.x + GROUND.northPlaza.w - 40; x += 34) {
      ctx.fillRect(x, 568 + (x % 3), 12, 7);
    }
    ctx.restore();
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.08)' : 'rgba(120, 100, 75, 0.22)';
    ctx.lineWidth = 2;
    roundRectPath(
      ctx,
      GROUND.northPlaza.x,
      GROUND.northPlaza.y,
      GROUND.northPlaza.w,
      GROUND.northPlaza.h,
      GROUND.northPlaza.radius,
    );
    ctx.stroke();

    this.paintAvenueSidewalk(ctx, isNight);
    this.paintAvenueRoad(ctx, isNight);
    this.paintAxisRoads(ctx, isNight);
    this.paintLaneMarkings(ctx, isNight);
    this.paintCentralPlaza(ctx, isNight);
    this.paintCrosswalks(ctx, isNight);
    this.paintParkPath(ctx, isNight);
    this.paintParkPond(ctx, isNight);
    this.paintFlowerBeds(ctx, isNight);
    this.paintBushes(ctx, isNight);
    this.paintFountainBasin(ctx, isNight);
    this.paintStreetlights(ctx, isNight);
    this.paintDistrictLabels(ctx, isNight);
    this.paintBoundary(ctx, isNight);
  }

  private fillRoundedArea(
    ctx: CanvasRenderingContext2D,
    area: { x: number; y: number; w: number; h: number; radius: number },
    color: string,
  ): void {
    ctx.fillStyle = color;
    roundRectPath(ctx, area.x, area.y, area.w, area.h, area.radius);
    ctx.fill();
  }

  private paintAvenueSidewalk(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const { sidewalk, road } = AVENUE;
    ctx.fillStyle = isNight ? '#242a38' : '#d8d1c5';
    ctx.fillRect(sidewalk.x, sidewalk.y, sidewalk.w, sidewalk.h);

    // 人行道砖缝
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.035)' : 'rgba(104, 92, 76, 0.14)';
    ctx.lineWidth = 1;
    for (let x = sidewalk.x; x < sidewalk.x + sidewalk.w; x += 56) {
      ctx.beginPath();
      ctx.moveTo(x, sidewalk.y);
      ctx.lineTo(x, sidewalk.y + sidewalk.h);
      ctx.stroke();
    }
    for (let y = sidewalk.y + 24; y < sidewalk.y + sidewalk.h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(sidewalk.x, y);
      ctx.lineTo(sidewalk.x + sidewalk.w, y);
      ctx.stroke();
    }

    // 路缘石：上侧高光 + 下侧阴影，明确人行道与车道衔接
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.55)';
    ctx.fillRect(sidewalk.x, road.y - 5, sidewalk.w, 5);
    ctx.fillStyle = isNight ? 'rgba(0,0,0,0.28)' : 'rgba(70, 62, 52, 0.30)';
    ctx.fillRect(sidewalk.x, road.y, sidewalk.w, 4);
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.42)';
    ctx.fillRect(sidewalk.x, road.y + road.h, sidewalk.w, 4);
    ctx.fillStyle = isNight ? 'rgba(0,0,0,0.24)' : 'rgba(70, 62, 52, 0.24)';
    ctx.fillRect(sidewalk.x, road.y + road.h + 4, sidewalk.w, 3);
  }

  private paintAvenueRoad(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const { road } = AVENUE;
    ctx.fillStyle = isNight ? '#1b202d' : '#5f6572';
    ctx.fillRect(road.x, road.y, road.w, road.h);

    // 沥青颗粒与修补痕迹
    const rnd = mulberry32(47812);
    for (let i = 0; i < 620; i += 1) {
      const x = road.x + rnd() * road.w;
      const y = road.y + rnd() * road.h;
      ctx.fillStyle = isNight
        ? rnd() < 0.5
          ? 'rgba(255,255,255,0.035)'
          : 'rgba(0,0,0,0.18)'
        : rnd() < 0.5
          ? 'rgba(255,255,255,0.09)'
          : 'rgba(42, 46, 55, 0.16)';
      ctx.fillRect(x, y, 2 + rnd() * 3, 1 + rnd() * 2);
    }
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.025)' : 'rgba(40, 44, 52, 0.10)';
    ctx.fillRect(320, 880, 180, 18);
    ctx.fillRect(1880, 930, 230, 14);

    // 两侧边线
    ctx.fillStyle = isNight ? 'rgba(243, 239, 231, 0.22)' : 'rgba(255,255,255,0.52)';
    ctx.fillRect(road.x, road.y + 6, road.w, 2);
    ctx.fillRect(road.x, road.y + road.h - 8, road.w, 2);
  }

  private paintAxisRoads(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const { sidewalk, road } = AXIS;
    const avenueTop = AVENUE.sidewalk.y;
    const avenueBottom = AVENUE.sidewalk.y + AVENUE.sidewalk.h;
    ctx.fillStyle = isNight ? '#242a38' : '#d8d1c5';
    ctx.fillRect(sidewalk.x, sidewalk.y, sidewalk.w, avenueTop - sidewalk.y);
    ctx.fillRect(sidewalk.x, avenueBottom, sidewalk.w, sidewalk.y + sidewalk.h - avenueBottom);

    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.035)' : 'rgba(104, 92, 76, 0.14)';
    ctx.lineWidth = 1;
    for (let y = sidewalk.y; y < sidewalk.y + sidewalk.h; y += 32) {
      if (y > avenueTop - 8 && y < avenueBottom) continue;
      ctx.beginPath();
      ctx.moveTo(sidewalk.x, y);
      ctx.lineTo(sidewalk.x + sidewalk.w, y);
      ctx.stroke();
    }

    ctx.fillStyle = isNight ? '#1b202d' : '#5f6572';
    ctx.fillRect(road.x, road.y, road.w, road.h);
    const rnd = mulberry32(92741);
    for (let i = 0; i < 460; i += 1) {
      const x = road.x + rnd() * road.w;
      const y = road.y + rnd() * road.h;
      ctx.fillStyle = isNight
        ? rnd() < 0.5
          ? 'rgba(255,255,255,0.03)'
          : 'rgba(0,0,0,0.16)'
        : rnd() < 0.5
          ? 'rgba(255,255,255,0.08)'
          : 'rgba(42, 46, 55, 0.15)';
      ctx.fillRect(x, y, 2 + rnd() * 2, 1 + rnd() * 2);
    }

    // 中轴车道边线
    ctx.fillStyle = isNight ? 'rgba(243, 239, 231, 0.20)' : 'rgba(255,255,255,0.48)';
    ctx.fillRect(road.x + 7, road.y, 2, road.h);
    ctx.fillRect(road.x + road.w - 9, road.y, 2, road.h);
  }

  private paintLaneMarkings(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    ctx.strokeStyle = isNight ? 'rgba(251, 191, 36, 0.45)' : 'rgba(255, 255, 255, 0.68)';
    ctx.lineWidth = 3;
    ctx.setLineDash([24, 18]);
    ctx.beginPath();
    ctx.moveTo(120, 908);
    ctx.lineTo(950, 908);
    ctx.moveTo(1650, 908);
    ctx.lineTo(2480, 908);
    ctx.moveTo(1300, 420);
    ctx.lineTo(1300, 660);
    ctx.moveTo(1300, 1170);
    ctx.lineTo(1300, 1660);
    ctx.stroke();
    ctx.setLineDash([]);

    // 车道箭头（简化像素三角 + 杆）
    const drawArrow = (x: number, y: number, up: boolean): void => {
      ctx.fillStyle = isNight ? 'rgba(243, 239, 231, 0.30)' : 'rgba(255, 255, 255, 0.55)';
      if (up) {
        ctx.fillRect(x - 2, y - 18, 4, 18);
        ctx.beginPath();
        ctx.moveTo(x, y - 30);
        ctx.lineTo(x - 9, y - 15);
        ctx.lineTo(x + 9, y - 15);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(x - 2, y, 4, 18);
        ctx.beginPath();
        ctx.moveTo(x, y + 30);
        ctx.lineTo(x - 9, y + 15);
        ctx.lineTo(x + 9, y + 15);
        ctx.closePath();
        ctx.fill();
      }
    };
    drawArrow(1080, 900, false);
    drawArrow(1520, 928, true);
    drawArrow(1300, 1370, false);
    drawArrow(1300, 560, true);

    // 停车线与路缘阴影
    ctx.fillStyle = isNight ? 'rgba(243, 239, 231, 0.18)' : 'rgba(255,255,255,0.42)';
    ctx.fillRect(900, 840, 4, 140);
    ctx.fillRect(1696, 840, 4, 140);
    ctx.fillRect(1212, 616, 176, 4);
    ctx.fillRect(1212, 1180, 176, 4);
  }

  private paintCentralPlaza(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const area = GROUND.centralPlaza;
    this.fillRoundedArea(ctx, area, isNight ? '#212536' : '#ece5d7');
    ctx.save();
    roundRectPath(ctx, area.x, area.y, area.w, area.h, area.radius);
    ctx.clip();

    // 双色石砖棋盘
    for (let x = area.x; x < area.x + area.w; x += 40) {
      for (let y = area.y; y < area.y + area.h; y += 40) {
        const dark = ((x - area.x) / 40 + (y - area.y) / 40) % 2 === 0;
        ctx.fillStyle = isNight
          ? dark
            ? 'rgba(104, 116, 154, 0.10)'
            : 'rgba(255,255,255,0.012)'
          : dark
            ? 'rgba(176, 157, 126, 0.11)'
            : 'rgba(255,255,255,0.16)';
        ctx.fillRect(x, y, 40, 40);
      }
    }

    // 喷泉周围的菱形马赛克铺装：用方块边饰替代同心圆，避免“靶心”观感
    const cx = FOUNTAIN.x + FOUNTAIN.w / 2;
    const cy = FOUNTAIN.y + FOUNTAIN.h / 2;
    const diamond = (hw: number, hh: number): void => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - hh);
      ctx.lineTo(cx + hw, cy);
      ctx.lineTo(cx, cy + hh);
      ctx.lineTo(cx - hw, cy);
      ctx.closePath();
    };
    ctx.strokeStyle = isNight ? 'rgba(232, 115, 74, 0.14)' : 'rgba(190, 142, 92, 0.24)';
    ctx.lineWidth = 7;
    diamond(250, 205);
    ctx.stroke();
    ctx.strokeStyle = isNight ? 'rgba(251, 191, 36, 0.08)' : 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.5;
    diamond(232, 190);
    ctx.stroke();

    // 菱形尖角与边线中点的小方块，像手工镶嵌的广场砖
    ctx.fillStyle = isNight ? 'rgba(232, 115, 74, 0.20)' : 'rgba(176, 126, 78, 0.34)';
    const tips: ReadonlyArray<[number, number]> = [
      [cx, cy - 205],
      [cx + 250, cy],
      [cx, cy + 205],
      [cx - 250, cy],
    ];
    for (const [tx, ty] of tips) {
      ctx.fillRect(tx - 5, ty - 5, 10, 10);
    }
    ctx.fillStyle = isNight ? 'rgba(251, 191, 36, 0.14)' : 'rgba(255, 255, 255, 0.3)';
    const edgeMarks: ReadonlyArray<[number, number]> = [
      [cx + 125, cy - 102],
      [cx + 125, cy + 102],
      [cx - 125, cy + 102],
      [cx - 125, cy - 102],
    ];
    for (const [tx, ty] of edgeMarks) {
      ctx.fillRect(tx - 4, ty - 4, 8, 8);
    }
    ctx.restore();

    ctx.strokeStyle = isNight ? 'rgba(232, 115, 74, 0.46)' : 'rgba(180, 155, 115, 0.62)';
    ctx.lineWidth = 5;
    roundRectPath(ctx, area.x, area.y, area.w, area.h, area.radius);
    ctx.stroke();
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.42)';
    ctx.lineWidth = 2;
    roundRectPath(ctx, area.x + 8, area.y + 8, area.w - 16, area.h - 16, area.radius - 5);
    ctx.stroke();
  }

  private paintCrosswalks(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    ctx.fillStyle = isNight ? 'rgba(243, 239, 231, 0.34)' : 'rgba(255, 255, 255, 0.78)';
    for (let i = 0; i < 6; i += 1) {
      ctx.fillRect(918, 846 + i * 22, 34, 11);
      ctx.fillRect(1648, 846 + i * 22, 34, 11);
      ctx.fillRect(1222 + i * 26, 634, 13, 32);
      ctx.fillRect(1222 + i * 26, 1148, 13, 32);
    }
  }

  private paintParkPath(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const path = GROUND.parkPath;
    ctx.fillStyle = isNight ? '#263631' : '#d8cfb8';
    roundRectPath(ctx, path.x, path.y, path.w, path.h, path.radius);
    ctx.fill();
    // 两侧碎石镶边
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.46)';
    ctx.fillRect(path.x, path.y + 10, 4, path.h - 20);
    ctx.fillRect(path.x + path.w - 4, path.y + 10, 4, path.h - 20);
    // 踏步石
    for (let y = path.y + 18; y < path.y + path.h - 20; y += 34) {
      const inset = 8 + ((y / 34) % 3) * 2;
      ctx.fillStyle = isNight ? '#40524a' : '#efe8d7';
      roundRectPath(ctx, path.x + inset, y, path.w - inset * 2, 22, 7);
      ctx.fill();
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.08)' : 'rgba(120, 100, 75, 0.18)';
      ctx.fillRect(path.x + inset + 6, y + 4, path.w - inset * 2 - 12, 3);
    }
  }

  private paintParkPond(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const p = PARK_POND;
    // 岸线沙土
    ctx.fillStyle = isNight ? '#2c3a33' : '#d9cba9';
    roundRectPath(ctx, p.x - 10, p.y - 10, p.w + 20, p.h + 20, 46);
    ctx.fill();
    // 水面
    ctx.fillStyle = isNight ? '#143d4d' : '#63b4d1';
    roundRectPath(ctx, p.x, p.y, p.w, p.h, 36);
    ctx.fill();
    // 水色分层
    ctx.fillStyle = isNight ? 'rgba(125, 211, 252, 0.10)' : 'rgba(255, 255, 255, 0.26)';
    roundRectPath(ctx, p.x + 20, p.y + 16, p.w - 40, p.h * 0.42, 28);
    ctx.fill();

    // 岸边石块
    const rnd = mulberry32(7431);
    for (let i = 0; i < 18; i += 1) {
      const side = i % 4;
      let x = p.x;
      let y = p.y;
      if (side === 0) {
        x = p.x + 20 + rnd() * (p.w - 40);
        y = p.y - 8;
      } else if (side === 1) {
        x = p.x + 20 + rnd() * (p.w - 40);
        y = p.y + p.h - 2;
      } else if (side === 2) {
        x = p.x - 8;
        y = p.y + 20 + rnd() * (p.h - 40);
      } else {
        x = p.x + p.w - 2;
        y = p.y + 20 + rnd() * (p.h - 40);
      }
      ctx.fillStyle = isNight ? '#46544d' : '#a9a18e';
      ctx.beginPath();
      ctx.ellipse(x, y, 8 + rnd() * 5, 5 + rnd() * 3, rnd(), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.ellipse(x - 2, y - 2, 4 + rnd() * 3, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 芦苇与水草
    ctx.strokeStyle = isNight ? '#2f6b49' : '#3f8a54';
    ctx.lineWidth = 2;
    for (let i = 0; i < 12; i += 1) {
      const x = p.x + 24 + rnd() * (p.w - 48);
      const y = p.y + 16 + rnd() * (p.h - 32);
      ctx.beginPath();
      ctx.moveTo(x, y + 10);
      ctx.lineTo(x + 2, y - 10);
      ctx.stroke();
      ctx.fillStyle = isNight ? '#7c5a36' : '#b07c45';
      ctx.fillRect(x + 1, y - 12, 3, 7);
    }

    // 静态睡莲
    for (let i = 0; i < 5; i += 1) {
      const x = p.x + 60 + i * 44;
      const y = p.y + 48 + (i % 3) * 34;
      ctx.fillStyle = isNight ? '#2c6b55' : '#4f9d67';
      ctx.beginPath();
      ctx.ellipse(x, y, 12, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? '#f9a8d4' : '#f472b6';
      ctx.fillRect(x - 3, y - 5, 6, 4);
    }
  }

  private paintFlowerBeds(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    for (const bed of FLOWER_BEDS) {
      ctx.fillStyle = isNight ? '#3a3730' : '#8a6f4f';
      roundRectPath(ctx, bed.x, bed.y, bed.w, bed.h, 10);
      ctx.fill();
      // 边缘石
      ctx.strokeStyle = isNight ? '#59605d' : '#c7b89e';
      ctx.lineWidth = 3;
      roundRectPath(ctx, bed.x + 2, bed.y + 2, bed.w - 4, bed.h - 4, 8);
      ctx.stroke();
      // 深色土壤
      ctx.fillStyle = isNight ? '#2b241e' : '#6b4d34';
      roundRectPath(ctx, bed.x + 8, bed.y + 8, bed.w - 16, bed.h - 16, 6);
      ctx.fill();
      const rnd = mulberry32(bed.x * 13 + bed.y);
      for (let i = 0; i < 34; i += 1) {
        const x = bed.x + 14 + rnd() * (bed.w - 28);
        const y = bed.y + 12 + rnd() * (bed.h - 24);
        ctx.fillStyle = isNight ? 'rgba(72, 124, 76, 0.7)' : '#4e8a4c';
        ctx.fillRect(x, y + 2, 1, 5);
        const color = bed.palette[Math.floor(rnd() * bed.palette.length)];
        ctx.fillStyle = isNight ? hexAlpha(color, 0.62) : color;
        ctx.fillRect(x - 2, y - 2, 5, 4);
        ctx.fillStyle = isNight ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.55)';
        ctx.fillRect(x - 1, y - 1, 2, 1);
      }
    }
  }

  private paintBushes(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    for (const bush of BUSHES) {
      this.drawBushSprite(ctx, bush, isNight);
    }
  }

  private paintFountainBasin(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    const f = FOUNTAIN;
    const oct = (x: number, y: number, w: number, h: number, step: number): void => {
      ctx.beginPath();
      ctx.moveTo(x + step, y);
      ctx.lineTo(x + w - step, y);
      ctx.lineTo(x + w, y + step);
      ctx.lineTo(x + w, y + h - step);
      ctx.lineTo(x + w - step, y + h);
      ctx.lineTo(x + step, y + h);
      ctx.lineTo(x, y + h - step);
      ctx.lineTo(x, y + step);
      ctx.closePath();
    };

    // 台阶式石沿投影
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    oct(f.x + 9, f.y + 12, f.w, f.h, 14);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    oct(f.x + 4, f.y + 6, f.w, f.h, 14);
    ctx.fill();

    // 外层石台与内层石沿
    const stoneOuter = isNight ? '#333a4a' : '#c9bfae';
    const stoneInner = isNight ? '#293040' : '#b3a997';
    const stoneDark = isNight ? '#1d222d' : '#8b806f';
    const stoneLight = isNight ? '#4a5365' : '#e6ddcc';
    ctx.fillStyle = stoneOuter;
    oct(f.x, f.y, f.w, f.h, 14);
    ctx.fill();
    ctx.strokeStyle = stoneDark;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = stoneLight;
    ctx.fillRect(f.x + 15, f.y + 2, f.w - 30, 3);
    ctx.fillRect(f.x + 2, f.y + 15, 3, f.h - 30);
    ctx.fillStyle = stoneDark;
    ctx.fillRect(f.x + 15, f.y + f.h - 4, f.w - 30, 3);
    ctx.fillRect(f.x + f.w - 4, f.y + 15, 3, f.h - 30);

    ctx.fillStyle = stoneInner;
    oct(f.x + 10, f.y + 10, f.w - 20, f.h - 20, 10);
    ctx.fill();
    ctx.strokeStyle = stoneLight;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 石沿分块缝，表现一块块石料
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(80, 68, 54, 0.24)';
    ctx.lineWidth = 1.5;
    for (let i = 1; i < 5; i += 1) {
      const x = f.x + 14 + ((f.w - 28) / 5) * i;
      ctx.beginPath();
      ctx.moveTo(x, f.y + 11);
      ctx.lineTo(x, f.y + 18);
      ctx.moveTo(x, f.y + f.h - 18);
      ctx.lineTo(x, f.y + f.h - 11);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i += 1) {
      const y = f.y + 12 + ((f.h - 24) / 4) * i;
      ctx.beginPath();
      ctx.moveTo(f.x + 11, y);
      ctx.lineTo(f.x + 18, y);
      ctx.moveTo(f.x + f.w - 18, y);
      ctx.lineTo(f.x + f.w - 11, y);
      ctx.stroke();
    }

    // 水池：深、中、浅三层次，不用同心圆
    ctx.fillStyle = isNight ? '#0f3449' : '#4c9cc7';
    oct(f.x + 21, f.y + 21, f.w - 42, f.h - 42, 8);
    ctx.fill();
    ctx.fillStyle = isNight ? '#1b4d70' : '#67b7e1';
    oct(f.x + 27, f.y + 27, f.w - 54, f.h - 54, 7);
    ctx.fill();
    ctx.fillStyle = isNight ? 'rgba(125, 211, 252, 0.16)' : 'rgba(255, 255, 255, 0.30)';
    ctx.fillRect(f.x + 38, f.y + 32, f.w - 76, 4);
    ctx.fillRect(f.x + 48, f.y + 40, f.w - 96, 2);
    // 水面碎波
    ctx.fillStyle = isNight ? 'rgba(186, 230, 253, 0.34)' : 'rgba(255, 255, 255, 0.62)';
    ctx.fillRect(f.x + 36, f.y + 57, 18, 2);
    ctx.fillRect(f.x + 78, f.y + 47, 14, 2);
    ctx.fillRect(f.x + 64, f.y + 72, 22, 2);
    ctx.fillRect(f.x + 42, f.y + 84, 12, 2);

    // 中央石阶基座
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    ctx.fillStyle = stoneDark;
    ctx.fillRect(cx - 18, cy - 6, 36, 20);
    ctx.fillStyle = stoneInner;
    ctx.fillRect(cx - 14, cy - 12, 28, 20);
    ctx.fillStyle = stoneLight;
    ctx.fillRect(cx - 11, cy - 16, 22, 14);
    ctx.fillStyle = stoneOuter;
    ctx.fillRect(cx - 8, cy - 19, 16, 10);
    ctx.fillStyle = stoneDark;
    ctx.fillRect(cx - 6, cy - 22, 12, 6);
    ctx.fillStyle = isNight ? '#7dd3fc' : '#eaf7ff';
    ctx.fillRect(cx - 3, cy - 25, 6, 4);
  }

  private paintStreetlights(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    for (const lamp of STREETLIGHTS) {
      // 底座
      ctx.fillStyle = isNight ? '#2a3142' : '#4b5563';
      roundRectPath(ctx, lamp.x - 7, lamp.y - 4, 14, 7, 3);
      ctx.fill();
      // 灯杆
      ctx.fillStyle = isNight ? '#475569' : '#64748b';
      ctx.fillRect(lamp.x - 2.5, lamp.y - 28, 5, 26);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.35)';
      ctx.fillRect(lamp.x - 2, lamp.y - 28, 1.5, 24);
      // 横臂
      ctx.fillStyle = isNight ? '#3d4657' : '#5a6474';
      ctx.fillRect(lamp.x - 11, lamp.y - 30, 22, 3);
      // 灯罩
      ctx.fillStyle = isNight ? '#fde047' : '#fef3c7';
      roundRectPath(ctx, lamp.x - 7, lamp.y - 37, 14, 9, 4);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(253, 224, 71, 0.55)' : 'rgba(120, 100, 70, 0.5)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  private paintDistrictLabels(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = isNight ? 'rgba(243,239,231,0.22)' : 'rgba(36,31,25,0.25)';
    for (const label of DISTRICT_LABELS) {
      ctx.fillText(label.text, label.x, label.y);
    }
  }

  private paintBoundary(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    // 绿篱边界
    ctx.strokeStyle = isNight ? 'rgba(47, 107, 73, 0.55)' : 'rgba(74, 128, 67, 0.55)';
    ctx.lineWidth = 14;
    ctx.strokeRect(27, 27, TOWN_W - 54, TOWN_H - 54);
    ctx.strokeStyle = isNight ? 'rgba(126, 211, 154, 0.18)' : 'rgba(214, 236, 178, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(27, 27, TOWN_W - 54, TOWN_H - 54);

    // 木栅栏立柱与横杆
    ctx.strokeStyle = isNight ? 'rgba(120, 86, 58, 0.6)' : 'rgba(164, 121, 80, 0.75)';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, TOWN_W - 40, TOWN_H - 40);
    ctx.fillStyle = isNight ? '#5c402c' : '#a77a52';
    for (let x = 20; x <= TOWN_W - 20; x += 64) {
      ctx.fillRect(x - 2, 14, 4, 14);
      ctx.fillRect(x - 2, TOWN_H - 28, 4, 14);
    }
    for (let y = 20; y <= TOWN_H - 20; y += 64) {
      ctx.fillRect(14, y - 2, 14, 4);
      ctx.fillRect(TOWN_W - 28, y - 2, 14, 4);
    }
  }

  /** 建筑精灵按主题缓存，每帧只 drawImage，细节可以画得很足 */
  private getBuildingSprite(b: BuildingDef, isNight: boolean): HTMLCanvasElement {
    const key = `${b.id}:${isNight ? 'night' : 'day'}`;
    const cached = this.buildingCache.get(key);
    if (cached) return cached;

    const sprite = document.createElement('canvas');
    sprite.width = b.w + BUILDING_PAD * 2;
    sprite.height = b.h + BUILDING_PAD * 2;
    const sctx = sprite.getContext('2d');
    if (sctx) {
      // 让建筑的世界坐标映射到精灵画布留白内，保留右下投影空间
      sctx.translate(BUILDING_PAD - b.x, BUILDING_PAD - b.y);
      this.paintBuilding(sctx, b, isNight);
    }
    this.buildingCache.set(key, sprite);
    return sprite;
  }

  private paintBuilding(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
  ): void {
    const wall = isNight ? b.wallColorNight : b.wallColorDay;
    const roof = isNight ? b.roofColorNight : b.roofColorDay;
    const accent = b.accent;
    const roofTop = mixHex(roof, '#ffffff', isNight ? 0.06 : 0.18);
    const roofDark = mixHex(roof, '#000000', isNight ? 0.32 : 0.18);
    const wallLight = mixHex(wall, '#ffffff', isNight ? 0.05 : 0.16);
    const wallDark = mixHex(wall, '#000000', isNight ? 0.38 : 0.18);
    const isZoo = b.kind === 'park';

    // 统一光源：左上受光，右下投影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
    roundRectPath(ctx, b.x + 18, b.y + 20, b.w, b.h, 16);
    ctx.fill();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.13)';
    roundRectPath(ctx, b.x + 10, b.y + 12, b.w, b.h, 14);
    ctx.fill();

    // 墙体
    ctx.fillStyle = wall;
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.fill();

    // 左亮右暗的体块明暗
    ctx.save();
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.clip();
    ctx.fillStyle = wallLight;
    ctx.fillRect(b.x, b.y, b.w * 0.16, b.h);
    ctx.fillStyle = wallDark;
    ctx.fillRect(b.x + b.w * 0.86, b.y, b.w * 0.14, b.h);
    // 墙面横向砖缝
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.035)' : 'rgba(90, 72, 58, 0.08)';
    ctx.lineWidth = 1;
    for (let y = b.y + 20; y < b.y + b.h; y += 18) {
      ctx.beginPath();
      ctx.moveTo(b.x, y);
      ctx.lineTo(b.x + b.w, y);
      ctx.stroke();
    }
    ctx.restore();

    const roofH = isZoo
      ? 0
      : Math.round(
          b.h *
            (b.kind === 'arcade' ? 0.36 : b.kind === 'shop' ? 0.3 : b.kind === 'studio' ? 0.32 : 0.34),
        );

    if (!isZoo) {
      // 斜俯视屋顶：大屋檐 + 屋脊 + 瓦片，角色可以走到屋顶后方被自然遮挡
      ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
      roundRectPath(ctx, b.x - 8, b.y - 4, b.w + 22, roofH + 18, 10);
      ctx.fill();
      ctx.fillStyle = roof;
      roundRectPath(ctx, b.x - 9, b.y - 8, b.w + 18, roofH + 14, 9);
      ctx.fill();

      // 上坡面受光、下坡面压暗，形成 3/4 视角的屋顶体积
      ctx.fillStyle = shadeHex(roof, isNight ? 0.04 : 0.14);
      ctx.fillRect(b.x - 6, b.y - 6, b.w + 12, Math.round(roofH * 0.38));
      ctx.fillStyle = roofTop;
      ctx.fillRect(b.x - 2, b.y + Math.round(roofH * 0.4), b.w + 4, 3);
      ctx.fillStyle = roofDark;
      ctx.fillRect(b.x - 6, b.y + Math.round(roofH * 0.44), b.w + 12, 3);

      // 瓦片：交错排列的像素砖
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.05)' : 'rgba(20, 16, 12, 0.12)';
      ctx.lineWidth = 1;
      const tileRows = Math.max(2, Math.floor((roofH - 8) / 10));
      for (let row = 1; row <= tileRows; row += 1) {
        const ty = b.y - 2 + (roofH / tileRows) * row;
        ctx.beginPath();
        ctx.moveTo(b.x - 6, ty);
        ctx.lineTo(b.x + b.w + 6, ty);
        ctx.stroke();
        const offset = row % 2 === 0 ? 0 : 14;
        for (let tx = b.x + 8 + offset; tx < b.x + b.w - 8; tx += 28) {
          ctx.beginPath();
          ctx.moveTo(tx, ty - (roofH / tileRows) * 0.55);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
      }

      // 檐口木板与墙面落影
      ctx.fillStyle = roofDark;
      ctx.fillRect(b.x - 9, b.y + roofH + 4, b.w + 18, 6);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.20)';
      ctx.fillRect(b.x, b.y + roofH + 10, b.w, 7);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.30)';
      ctx.fillRect(b.x - 7, b.y + roofH + 3, b.w + 14, 1.5);

      // 屋顶设备（避免每栋一样）
      if (b.kind === 'shop') {
        ctx.fillStyle = isNight ? '#4b3a2d' : '#b48a5d';
        ctx.fillRect(b.x + b.w - 132, b.y - 16, 48, 20);
        ctx.fillStyle = isNight ? '#31261e' : '#8f6a44';
        ctx.fillRect(b.x + b.w - 126, b.y - 22, 36, 8);
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(b.x + b.w - 124, b.y + 4, 32, 3);
      } else if (b.kind === 'studio') {
        // 天窗与天线
        ctx.fillStyle = isNight ? 'rgba(56, 189, 248, 0.24)' : 'rgba(186, 230, 253, 0.8)';
        roundRectPath(ctx, b.x + 46, b.y + 10, 108, Math.max(14, roofH - 34), 5);
        ctx.fill();
        ctx.strokeStyle = isNight ? 'rgba(56, 189, 248, 0.48)' : 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = isNight ? '#475569' : '#64748b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(b.x + b.w - 48, b.y + 6);
        ctx.lineTo(b.x + b.w - 48, b.y - 18);
        ctx.moveTo(b.x + b.w - 58, b.y - 10);
        ctx.lineTo(b.x + b.w - 48, b.y - 18);
        ctx.lineTo(b.x + b.w - 38, b.y - 10);
        ctx.stroke();
      } else if (b.kind === 'arcade') {
        // 屋顶霓虹管
        ctx.strokeStyle = isNight ? accent : mixHex(accent, '#ffffff', 0.2);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(b.x + 24, b.y + Math.round(roofH * 0.66));
        ctx.lineTo(b.x + b.w - 24, b.y + Math.round(roofH * 0.66));
        ctx.stroke();
        ctx.fillStyle = isNight ? '#fde047' : '#fef3c7';
        for (let x = b.x + 34; x < b.x + b.w - 24; x += 30) {
          ctx.fillRect(x, b.y + Math.round(roofH * 0.66) - 2, 4, 4);
        }
      } else if (b.kind === 'museum') {
        // 屋顶天窗
        ctx.fillStyle = isNight ? '#3a4054' : '#c9c0ad';
        roundRectPath(ctx, b.x + b.w / 2 - 34, b.y + roofH * 0.22, 68, roofH * 0.34, 8);
        ctx.fill();
        ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // 各建筑专属立面
    if (b.kind === 'museum') this.paintMuseumFacade(ctx, b, isNight, roofH);
    else if (b.kind === 'shop') this.paintShopFacade(ctx, b, isNight, roofH);
    else if (b.kind === 'studio') this.paintStudioFacade(ctx, b, isNight, roofH);
    else if (b.kind === 'arcade') this.paintArcadeFacade(ctx, b, isNight, roofH);
    else this.paintZooGate(ctx, b, isNight);

    // 建筑招牌最后绘制，保证店招不会被立面细节盖住
    this.paintBuildingSign(ctx, b, isNight, roofH);

    // 门口台阶与地垫
    if (!isZoo) {
      ctx.fillStyle = isNight ? '#2b3040' : '#b7ad9d';
      roundRectPath(ctx, b.doorX - 34, b.y + b.h - 16, 68, 12, 4);
      ctx.fill();
      ctx.fillStyle = isNight ? '#343b4f' : '#c9c0b1';
      roundRectPath(ctx, b.doorX - 40, b.y + b.h - 7, 80, 9, 4);
      ctx.fill();
    }

    // 建筑外轮廓
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.14)' : 'rgba(36,31,25,0.24)';
    ctx.lineWidth = 2;
    if (!isZoo) {
      roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
      ctx.stroke();
    }
  }

  private paintBuildingSign(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
    roofH: number,
  ): void {
    const signW = Math.min(b.w - 36, 236);
    const signH = b.kind === 'shop' || b.kind === 'park' ? 40 : 46;
    const signX = b.x + (b.w - signW) / 2;
    const signY = b.y + (b.kind === 'park' ? 8 : roofH + 10);

    ctx.save();
    if (isNight) {
      ctx.shadowColor = hexAlpha(b.accent, 0.55);
      ctx.shadowBlur = 14;
    }
    ctx.fillStyle = isNight ? '#12101a' : '#26211c';
    roundRectPath(ctx, signX, signY, signW, signH, 8);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = b.accent;
    ctx.lineWidth = 2;
    roundRectPath(ctx, signX, signY, signW, signH, 8);
    ctx.stroke();
    ctx.fillStyle = hexAlpha(b.accent, isNight ? 0.20 : 0.14);
    ctx.fillRect(signX + 4, signY + 4, signW - 8, 5);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText(truncatedText(ctx, b.name, signW - 18), b.x + b.w / 2, signY + 22);
    ctx.fillStyle = isNight ? mixHex(b.accent, '#ffffff', 0.32) : b.accent;
    ctx.font = '600 10.5px system-ui, sans-serif';
    ctx.fillText(truncatedText(ctx, b.subtitle, signW - 18), b.x + b.w / 2, signY + 38);
  }

  private paintMuseumFacade(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
    roofH: number,
  ): void {
    const accent = b.accent;
    // 山花（三角楣）
    const cx = b.x + b.w / 2;
    const pedW = Math.min(b.w * 0.54, 250);
    const pedBase = b.y + roofH + 16;
    const pedTop = b.y + 18;
    ctx.fillStyle = isNight ? '#3c4054' : '#d4cbb9';
    ctx.beginPath();
    ctx.moveTo(cx - pedW / 2, pedBase);
    ctx.lineTo(cx, pedTop);
    ctx.lineTo(cx + pedW / 2, pedBase);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, pedBase - 18, 10, 0, Math.PI * 2);
    ctx.fill();

    // 立柱
    const colY = b.y + roofH + 64;
    const colH = b.h - roofH - 92;
    const colCount = 5;
    const span = b.w - 76;
    for (let i = 0; i < colCount; i += 1) {
      const x = b.x + 38 + (span / (colCount - 1)) * i;
      if (Math.abs(x - b.doorX) < 30) continue;
      ctx.fillStyle = isNight ? '#4b5064' : '#f3eee3';
      ctx.fillRect(x - 7, colY, 14, colH);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.85)';
      ctx.fillRect(x - 7, colY, 4, colH);
      ctx.fillStyle = isNight ? '#5d6277' : '#d8cfc0';
      ctx.fillRect(x - 10, colY - 6, 20, 7);
      ctx.fillRect(x - 10, colY + colH - 4, 20, 7);
    }

    // 拱窗
    const winY = b.y + roofH + 70;
    for (let i = 0; i < 4; i += 1) {
      const x = b.x + 66 + i * ((b.w - 132) / 3);
      if (Math.abs(x - b.doorX) < 52) continue;
      ctx.fillStyle = isNight ? 'rgba(253, 224, 71, 0.55)' : '#9cc8e6';
      roundRectPath(ctx, x - 15, winY, 30, 40, 6);
      ctx.fill();
      ctx.fillStyle = isNight ? `rgba(253, 224, 71, ${0.55 + 0.15 * Math.sin(i)})` : '#bfe3f7';
      ctx.beginPath();
      ctx.arc(x, winY, 15, Math.PI, 0);
      ctx.fill();
      ctx.strokeStyle = isNight ? '#0f172a' : '#64748b';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 大门
    ctx.fillStyle = isNight ? '#171422' : '#5b4734';
    roundRectPath(ctx, b.doorX - 30, b.y + b.h - 70, 60, 66, 7);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(b.doorX - 32, b.y + b.h - 78, 64, 8);
    ctx.fillStyle = isNight ? 'rgba(253, 224, 71, 0.65)' : 'rgba(255,255,255,0.28)';
    ctx.fillRect(b.doorX - 20, b.y + b.h - 60, 16, 30);
    ctx.fillRect(b.doorX + 4, b.y + b.h - 60, 16, 30);

    // 门口海报/旗帜
    for (const side of [-1, 1]) {
      const x = b.doorX + side * 58;
      ctx.fillStyle = isNight ? '#26303f' : '#ffffff';
      ctx.fillRect(x - 8, b.y + b.h - 118, 16, 40);
      ctx.fillStyle = accent;
      ctx.fillRect(x - 8, b.y + b.h - 118, 16, 8);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.16)' : 'rgba(60, 50, 40, 0.18)';
      ctx.fillRect(x - 4, b.y + b.h - 102, 8, 3);
      ctx.fillRect(x - 4, b.y + b.h - 94, 8, 3);
    }
  }

  private paintShopFacade(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
    roofH: number,
  ): void {
    const accent = b.accent;
    // 大展示橱窗：位于招牌与店门之间的墙面
    const signBottom = b.y + roofH + 50;
    const winY = signBottom + 16;
    const winH = Math.max(20, b.y + b.h - 70 - winY);
    for (const side of [-1, 1]) {
      const x = b.doorX + side * (58 + 42);
      const w = 84;
      ctx.fillStyle = isNight ? 'rgba(253, 224, 71, 0.22)' : '#cde7f4';
      roundRectPath(ctx, x - w / 2, winY, w, winH, 6);
      ctx.fill();
      ctx.strokeStyle = isNight ? accent : '#7d6a58';
      ctx.lineWidth = 3;
      ctx.stroke();

      // 橱窗里的帽子和服饰
      const hatR = Math.min(9, winH * 0.28);
      ctx.fillStyle = isNight ? '#fbbf24' : '#e0a63c';
      ctx.beginPath();
      ctx.arc(x, winY + winH * 0.34, hatR, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(x - hatR - 3, winY + winH * 0.34, (hatR + 3) * 2, 3);
      ctx.fillStyle = isNight ? '#f472b6' : '#d95f8d';
      ctx.fillRect(x - 7, winY + winH * 0.5, 14, Math.max(8, winH * 0.38));
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.65)';
      ctx.fillRect(x - w / 2 + 6, winY + 5, 5, Math.max(8, winH - 10));
    }

    // 条纹遮阳棚
    const awningY = winY - 14;
    for (const side of [-1, 1]) {
      const start = b.doorX + side * 34;
      const width = 120;
      const x0 = side === -1 ? start - width : start;
      for (let i = 0; i < 6; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? accent : isNight ? '#f3efe7' : '#fffdf6';
        ctx.fillRect(x0 + i * 20, awningY, 20, 18);
        ctx.beginPath();
        ctx.arc(x0 + i * 20 + 10, awningY + 18, 10, 0, Math.PI);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(x0, awningY + 24, width, 4);
    }

    // 店门
    ctx.fillStyle = isNight ? '#201624' : '#6d4c33';
    roundRectPath(ctx, b.doorX - 25, b.y + b.h - 62, 50, 58, 6);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(b.doorX - 27, b.y + b.h - 68, 54, 7);
    ctx.fillStyle = isNight ? 'rgba(253, 224, 71, 0.55)' : 'rgba(255,255,255,0.24)';
    ctx.fillRect(b.doorX - 16, b.y + b.h - 52, 12, 26);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(b.doorX + 12, b.y + b.h - 38, 3, 3);

    // 屋顶小旗 / 灯泡串
    ctx.strokeStyle = isNight ? 'rgba(251, 191, 36, 0.7)' : 'rgba(140, 100, 50, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(b.x + 20, b.y + roofH + 4);
    ctx.quadraticCurveTo(b.x + b.w / 2, b.y + roofH + 18, b.x + b.w - 20, b.y + roofH + 4);
    ctx.stroke();
    ctx.fillStyle = isNight ? '#fde047' : '#fbbf24';
    for (let x = b.x + 34; x < b.x + b.w - 20; x += 30) {
      ctx.fillRect(x, b.y + roofH + 8 + Math.sin((x - b.x) * 0.05) * 4, 3, 3);
    }
  }

  private paintStudioFacade(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
    roofH: number,
  ): void {
    const accent = b.accent;
    // 大面积玻璃幕墙
    const gx = b.x + 42;
    const gy = b.y + roofH + 76;
    const gw = b.w - 84;
    const gh = b.h - roofH - 114;
    ctx.fillStyle = isNight ? 'rgba(56, 189, 248, 0.18)' : '#c5e6f5';
    roundRectPath(ctx, gx, gy, gw, gh, 6);
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(56, 189, 248, 0.55)' : '#7d93a3';
    ctx.lineWidth = 2;
    ctx.stroke();
    // 玻璃分格 + 反光
    ctx.strokeStyle = isNight ? 'rgba(125, 211, 252, 0.26)' : 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.5;
    for (let x = gx + gw / 4; x < gx + gw; x += gw / 4) {
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x, gy + gh);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(gx, gy + gh / 2);
    ctx.lineTo(gx + gw, gy + gh / 2);
    ctx.stroke();
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.50)';
    ctx.beginPath();
    ctx.moveTo(gx + 10, gy + gh);
    ctx.lineTo(gx + gw * 0.45, gy);
    ctx.lineTo(gx + gw * 0.60, gy);
    ctx.lineTo(gx + 25, gy + gh);
    ctx.closePath();
    ctx.fill();

    // 霓虹竖管
    for (const side of [-1, 1]) {
      const x = b.doorX + side * (b.w / 2 - 22);
      ctx.fillStyle = accent;
      ctx.fillRect(x - 3, b.y + roofH + 60, 6, b.h - roofH - 86);
      ctx.fillStyle = isNight ? hexAlpha(accent, 0.55) : hexAlpha(accent, 0.24);
      ctx.fillRect(x - 7, b.y + roofH + 60, 14, b.h - roofH - 86);
    }

    // 门与画架
    ctx.fillStyle = isNight ? '#101b2c' : '#4c5562';
    roundRectPath(ctx, b.doorX - 26, b.y + b.h - 64, 52, 60, 6);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(b.doorX - 28, b.y + b.h - 70, 56, 7);

    // 门外画架
    const ex = b.doorX + 78;
    const ey = b.y + b.h - 18;
    ctx.strokeStyle = isNight ? '#5d4635' : '#9c7049';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(ex - 14, ey);
    ctx.lineTo(ex, ey - 38);
    ctx.lineTo(ex + 14, ey);
    ctx.moveTo(ex - 9, ey - 12);
    ctx.lineTo(ex + 9, ey - 24);
    ctx.stroke();
    ctx.fillStyle = isNight ? '#2a3245' : '#f7f1e4';
    ctx.fillRect(ex - 13, ey - 46, 26, 20);
    ctx.fillStyle = accent;
    ctx.fillRect(ex - 9, ey - 42, 8, 5);
    ctx.fillStyle = '#f472b6';
    ctx.fillRect(ex + 1, ey - 36, 7, 5);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(ex - 4, ey - 32, 5, 4);
  }

  private paintArcadeFacade(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
    roofH: number,
  ): void {
    const accent = b.accent;
    // 霓虹灯带
    ctx.fillStyle = accent;
    ctx.fillRect(b.x + 14, b.y + roofH + 66, b.w - 28, 4);
    ctx.fillStyle = isNight ? hexAlpha(accent, 0.28) : hexAlpha(accent, 0.16);
    ctx.fillRect(b.x + 14, b.y + roofH + 62, b.w - 28, 12);

    // CRT 游戏橱窗
    const winY = b.y + roofH + 68;
    const winH = Math.max(22, b.y + b.h - 70 - winY);
    const colors = ['#22d3ee', '#f472b6', '#fbbf24', '#4ade80'];
    for (let i = 0; i < 4; i += 1) {
      const x = b.x + 34 + i * ((b.w - 68) / 3);
      if (Math.abs(x - b.doorX) < 44) continue;
      ctx.fillStyle = isNight ? '#12101c' : '#1c1830';
      roundRectPath(ctx, x - 24, winY, 48, winH, 6);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      // 像素屏画面
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = isNight ? 0.85 : 0.7;
      ctx.fillRect(x - 15, winY + 8, 30, winH - 16);
      ctx.globalAlpha = 1;
      ctx.fillStyle = isNight ? '#0b0a12' : '#2b1d3d';
      for (let py = winY + 12; py < winY + winH - 8; py += 8) {
        ctx.fillRect(x - 12, py, 10 + ((py / 8) % 3) * 5, 3);
      }
      // 摇杆
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x - 10, winY + winH - 8, 4, 4);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(x + 4, winY + winH - 9, 5, 5);
    }

    // 门与霓虹门框
    ctx.strokeStyle = isNight ? accent : mixHex(accent, '#000000', 0.1);
    ctx.lineWidth = 5;
    ctx.strokeRect(b.doorX - 30, b.y + b.h - 76, 60, 72);
    ctx.fillStyle = isNight ? '#0f0c18' : '#322546';
    roundRectPath(ctx, b.doorX - 24, b.y + b.h - 70, 48, 66, 5);
    ctx.fill();
    ctx.fillStyle = isNight ? 'rgba(192, 132, 252, 0.55)' : 'rgba(255,255,255,0.25)';
    ctx.fillRect(b.doorX - 17, b.y + b.h - 60, 15, 32);
    ctx.fillRect(b.doorX + 3, b.y + b.h - 60, 15, 32);

    // 门口像素星星
    for (let i = 0; i < 3; i += 1) {
      const x = b.doorX - 62 + i * 62;
      const y = b.y + b.h - 92;
      ctx.fillStyle = i === 1 ? '#fde047' : accent;
      ctx.fillRect(x - 2, y - 8, 4, 16);
      ctx.fillRect(x - 8, y - 2, 16, 4);
    }
  }

  private paintZooGate(ctx: CanvasRenderingContext2D, b: BuildingDef, isNight: boolean): void {
    const accent = b.accent;
    const doorX = b.doorX;
    // 暖石墙面与绿篱基座，避免和公园草地糊成一片
    ctx.fillStyle = isNight ? '#16352e' : '#d3cab2';
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.fill();

    // 左右石柱
    for (const side of [-1, 1]) {
      const x = doorX + side * 72;
      ctx.fillStyle = isNight ? '#3a4a44' : '#97a487';
      ctx.fillRect(x - 18, b.y + 38, 36, b.h - 46);
      ctx.fillStyle = isNight ? '#4d5f57' : '#b5c2a5';
      ctx.fillRect(x - 18, b.y + 38, 8, b.h - 46);
      ctx.fillStyle = accent;
      ctx.fillRect(x - 22, b.y + 30, 44, 10);
      // 柱头灯
      ctx.fillStyle = isNight ? '#fde047' : '#fef3c7';
      ctx.beginPath();
      ctx.arc(x, b.y + 24, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // 中央拱门
    ctx.fillStyle = isNight ? '#0b1a17' : '#5f7d55';
    ctx.beginPath();
    ctx.moveTo(doorX - 42, b.y + b.h - 6);
    ctx.lineTo(doorX - 42, b.y + 74);
    ctx.quadraticCurveTo(doorX, b.y + 30, doorX + 42, b.y + 74);
    ctx.lineTo(doorX + 42, b.y + b.h - 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.stroke();

    // 拱门内的绿植与远山
    ctx.fillStyle = isNight ? '#143d33' : '#a8cf9a';
    ctx.beginPath();
    ctx.arc(doorX - 14, b.y + 104, 24, 0, Math.PI * 2);
    ctx.arc(doorX + 16, b.y + 96, 30, 0, Math.PI * 2);
    ctx.fill();

    // 藤蔓
    ctx.strokeStyle = isNight ? '#2f6b49' : '#4a8a4e';
    ctx.lineWidth = 3;
    for (let i = 0; i < 5; i += 1) {
      const x = b.x + 22 + i * 18;
      ctx.beginPath();
      ctx.moveTo(x, b.y + 30);
      ctx.quadraticCurveTo(x + 8, b.y + 66, x + 2, b.y + 100);
      ctx.stroke();
      ctx.fillStyle = isNight ? '#3d8259' : '#6cb36a';
      ctx.fillRect(x + 1, b.y + 56 + i * 6, 6, 4);
    }
    for (let i = 0; i < 5; i += 1) {
      const x = b.x + b.w - 26 - i * 18;
      ctx.beginPath();
      ctx.moveTo(x, b.y + 30);
      ctx.quadraticCurveTo(x - 8, b.y + 66, x - 2, b.y + 100);
      ctx.stroke();
      ctx.fillStyle = isNight ? '#3d8259' : '#6cb36a';
      ctx.fillRect(x - 7, b.y + 58 + i * 6, 6, 4);
    }

    // 动物园剪影招牌：长颈鹿 + 大象
    const sx = b.x + 54;
    const sy = b.y + b.h - 30;
    ctx.fillStyle = isNight ? '#f3efe7' : '#365c46';
    // 长颈鹿
    ctx.fillRect(sx, sy - 34, 6, 26);
    ctx.fillRect(sx + 4, sy - 38, 9, 5);
    ctx.fillRect(sx - 2, sy - 28, 5, 3);
    ctx.fillRect(sx - 1, sy - 10, 3, 10);
    ctx.fillRect(sx + 5, sy - 10, 3, 10);
    // 大象剪影
    const ex2 = b.x + b.w - 78;
    ctx.beginPath();
    ctx.ellipse(ex2, sy - 14, 15, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(ex2 - 5, sy - 8, 4, 10);
    ctx.fillRect(ex2 + 4, sy - 8, 4, 10);
    ctx.fillRect(ex2 + 12, sy - 20, 4, 18);
  }

  private drawTree(ctx: CanvasRenderingContext2D, tree: TreeDef, isNight: boolean): void {
    const sprite = this.getTreeSprite(tree, isNight);
    const w = sprite.canvas.width * sprite.cell;
    const h = sprite.canvas.height * sprite.cell;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sprite.canvas,
      tree.x - sprite.originX * sprite.cell,
      tree.y - sprite.originY * sprite.cell,
      w,
      h,
    );
    ctx.restore();
  }

  /** 低分辨率像素树精灵：方块树冠、阶梯树干、抖动树影，按尺寸/主题缓存 */
  private getTreeSprite(tree: TreeDef, isNight: boolean): PixelSprite {
    const key = `tree:${tree.variant}:${tree.r}:${isNight ? 'n' : 'd'}`;
    const cached = this.treeCache.get(key);
    if (cached) return cached;

    const { r, variant } = tree;
    const cell = r >= 26 ? 4 : 3;
    const seed = Math.round(r * 17 + variant.length * 31);
    const originX = Math.ceil((r + 12) / cell);
    const originY = Math.ceil((r + 8) / cell);
    const rightCells = Math.ceil((r + 12) / cell);
    const bottomCells = Math.ceil((r * 1.02 + 10) / cell);
    const canvas = document.createElement('canvas');
    canvas.width = originX + rightCells;
    canvas.height = originY + bottomCells;
    const c = canvas.getContext('2d');
    const sprite: PixelSprite = { canvas, cell, originX, originY };
    this.treeCache.set(key, sprite);
    if (!c) return sprite;

    const pw = canvas.width;
    const ph = canvas.height;
    const mask = new Uint8Array(pw * ph);

    const insideCanopy = (wx: number, wy: number): boolean => {
      if (variant === 'pine') {
        const tiers = [
          { top: -r * 0.95, base: -r * 0.12, hw: r * 0.48 },
          { top: -r * 0.52, base: r * 0.3, hw: r * 0.78 },
          { top: -r * 0.08, base: r * 0.72, hw: r * 1.04 },
        ];
        return tiers.some(
          (tier) =>
            wy >= tier.top &&
            wy <= tier.base &&
            Math.abs(wx) <= (tier.hw * (wy - tier.top)) / (tier.base - tier.top),
        );
      }
      const angle = Math.atan2(wy + r * 0.24, wx);
      const wobble =
        0.055 * Math.sin(angle * 5 + seed * 0.11) + 0.035 * Math.sin(angle * 9 + seed * 0.7);
      const dist = Math.hypot(wx / r, (wy + r * 0.24) / (r * 0.84));
      return dist <= 1 - wobble;
    };

    for (let py = 0; py < ph; py += 1) {
      const wy = (py + 0.5 - originY) * cell;
      for (let px = 0; px < pw; px += 1) {
        const wx = (px + 0.5 - originX) * cell;
        if (insideCanopy(wx, wy)) mask[py * pw + px] = 1;
      }
    }

    // 像素抖动树影：两层 alpha + 棋盘缺口，避免平滑椭圆
    const shadowRx = r * 1.15;
    const shadowRy = r * 0.46;
    const shadowCy = r * 0.82;
    for (let py = 0; py < ph; py += 1) {
      const wy = (py + 0.5 - originY) * cell;
      for (let px = 0; px < pw; px += 1) {
        const wx = (px + 0.5 - originX) * cell;
        const d =
          (wx / shadowRx) ** 2 + ((wy - shadowCy) / shadowRy) ** 2;
        if (d > 1) continue;
        const dither = pixelNoise(px, py, seed + 9);
        if (d > 0.72 && dither < 0.35) continue;
        c.fillStyle =
          d < 0.55
            ? isNight
              ? 'rgba(0,0,0,0.30)'
              : 'rgba(0,0,0,0.18)'
            : isNight
              ? 'rgba(0,0,0,0.17)'
              : 'rgba(0,0,0,0.10)';
        c.fillRect(px, py, 1, 1);
      }
    }

    // 阶梯树干与根部外扩
    const trunkOutline = isNight ? '#201711' : '#3f2a1c';
    const trunkBody = isNight ? '#3b2b21' : '#7a5136';
    const trunkLight = isNight ? '#5b4230' : '#a9774d';
    const trunkW = Math.max(2, Math.round((r * 0.16) / cell));
    const trunkX = originX - Math.floor(trunkW / 2);
    const trunkTop = originY - 1;
    const trunkBottom = originY + Math.round((r * 0.95) / cell);
    c.fillStyle = trunkOutline;
    c.fillRect(trunkX - 1, trunkTop, trunkW + 2, trunkBottom - trunkTop);
    c.fillStyle = trunkBody;
    c.fillRect(trunkX, trunkTop, trunkW, trunkBottom - trunkTop);
    c.fillStyle = trunkLight;
    c.fillRect(trunkX, trunkTop + 1, 1, trunkBottom - trunkTop - 1);
    c.fillStyle = trunkOutline;
    c.fillRect(trunkX - 2, trunkBottom - 1, trunkW + 4, 2);

    // 树冠分色
    const palettes =
      variant === 'pine'
        ? isNight
          ? { outline: '#0d251b', dark: '#12392b', mid: '#1b4d36', light: '#276545', hi: '#3a7d54' }
          : { outline: '#1a3d2c', dark: '#2a5f41', mid: '#3d7f51', light: '#5fa264', hi: '#83c07c' }
        : variant === 'blossom'
          ? isNight
            ? { outline: '#4f2340', dark: '#7b3b5b', mid: '#a15479', light: '#c27697', hi: '#e3a7c0' }
            : { outline: '#8c4164', dark: '#d77ea6', mid: '#efa0c2', light: '#f9c8dc', hi: '#fff0f7' }
          : isNight
            ? { outline: '#0e2a20', dark: '#153d2c', mid: '#1f5438', light: '#2f6d48', hi: '#4a875d' }
            : { outline: '#1d4a30', dark: '#2f7148', mid: '#4e9a5f', light: '#75bc77', hi: '#a6d98d' };

    for (let py = 0; py < ph; py += 1) {
      const wy = (py + 0.5 - originY) * cell;
      for (let px = 0; px < pw; px += 1) {
        const idx = py * pw + px;
        if (!mask[idx]) continue;
        const wx = (px + 0.5 - originX) * cell;
        const edge =
          px === 0 ||
          py === 0 ||
          px === pw - 1 ||
          py === ph - 1 ||
          !mask[idx - 1] ||
          !mask[idx + 1] ||
          !mask[idx - pw] ||
          !mask[idx + pw];
        if (edge) {
          c.fillStyle = palettes.outline;
        } else if (variant === 'pine') {
          if (wy < -r * 0.46) c.fillStyle = palettes.light;
          else if (wy < r * 0.16) c.fillStyle = palettes.mid;
          else c.fillStyle = palettes.dark;
          if (wx < -r * 0.06 && wy < r * 0.3) c.fillStyle = palettes.light;
        } else {
          const noise = pixelNoise(px, py, seed);
          const topLeft = wx < -r * 0.08 && wy < -r * 0.16;
          if (wy < -r * 0.48) c.fillStyle = palettes.light;
          else if (wy > r * 0.34) c.fillStyle = palettes.dark;
          else if (topLeft) c.fillStyle = palettes.light;
          else c.fillStyle = palettes.mid;
          if (!topLeft) {
            if (noise > 0.78) c.fillStyle = palettes.dark;
            else if (noise < 0.1) c.fillStyle = palettes.light;
          }
          if (noise > 0.9 && wy < -r * 0.12) c.fillStyle = palettes.hi;
        }
        c.fillRect(px, py, 1, 1);
      }
    }

    // 樱花树的花簇与飘落花瓣
    if (variant === 'blossom') {
      for (let i = 0; i < 9; i += 1) {
        const px = Math.floor(originX + (pixelNoise(i, 2, seed) - 0.5) * r * 1.2);
        const py = Math.floor(originY + (pixelNoise(i, 7, seed) - 0.5) * r * 1.1);
        if (px > 0 && py > 0 && px < pw && py < ph) {
          c.fillStyle = palettes.hi;
          c.fillRect(px, py, 1, 1);
        }
      }
      for (let i = 0; i < 3; i += 1) {
        const px =
          originX + Math.floor((pixelNoise(i, 12, seed) - 0.5) * r * 1.1);
        const py = originY + Math.round((r * 0.55 + i * 5) / cell);
        if (px > 0 && py < ph) {
          c.fillStyle = palettes.light;
          c.fillRect(px, py, 1, 1);
        }
      }
    }

    return sprite;
  }

  private drawBushSprite(
    ctx: CanvasRenderingContext2D,
    bush: { x: number; y: number; r: number },
    isNight: boolean,
  ): void {
    const key = `bush:${bush.r}:${isNight ? 'n' : 'd'}`;
    let sprite = this.bushCache.get(key);
    if (!sprite) {
      const { r } = bush;
      const cell = 3;
      const seed = Math.round(r * 23 + 5);
      const originX = Math.ceil((r + 8) / cell);
      const originY = Math.ceil((r + 6) / cell);
      const rightCells = Math.ceil((r + 8) / cell);
      const bottomCells = Math.ceil((r * 0.85 + 6) / cell);
      const canvas = document.createElement('canvas');
      canvas.width = originX + rightCells;
      canvas.height = originY + bottomCells;
      sprite = { canvas, cell, originX, originY };
      this.bushCache.set(key, sprite);
      const c = canvas.getContext('2d');
      if (c) {
        const pw = canvas.width;
        const ph = canvas.height;
        const mask = new Uint8Array(pw * ph);
        for (let py = 0; py < ph; py += 1) {
          const wy = (py + 0.5 - originY) * cell;
          for (let px = 0; px < pw; px += 1) {
            const wx = (px + 0.5 - originX) * cell;
            const inMain = (wx / (r * 1.02)) ** 2 + ((wy + r * 0.12) / (r * 0.86)) ** 2 <= 1;
            const inLeft = ((wx + r * 0.55) / (r * 0.62)) ** 2 + ((wy - r * 0.02) / (r * 0.58)) ** 2 <= 1;
            const inRight = ((wx - r * 0.58) / (r * 0.6)) ** 2 + ((wy + r * 0.02) / (r * 0.55)) ** 2 <= 1;
            if (inMain || inLeft || inRight) mask[py * pw + px] = 1;
          }
        }

        // 树影
        for (let py = 0; py < ph; py += 1) {
          const wy = (py + 0.5 - originY) * cell;
          for (let px = 0; px < pw; px += 1) {
            const wx = (px + 0.5 - originX) * cell;
            const d = (wx / (r * 0.95)) ** 2 + ((wy - r * 0.62) / (r * 0.34)) ** 2;
            if (d <= 1 && pixelNoise(px, py, seed + 3) > 0.3) {
              c.fillStyle = isNight ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.13)';
              c.fillRect(px, py, 1, 1);
            }
          }
        }

        const outline = isNight ? '#0f2b21' : '#1f4b31';
        const dark = isNight ? '#173f31' : '#3d8350';
        const mid = isNight ? '#245f45' : '#5aa469';
        const light = isNight ? '#357a56' : '#79bd7a';
        for (let py = 0; py < ph; py += 1) {
          const wy = (py + 0.5 - originY) * cell;
          for (let px = 0; px < pw; px += 1) {
            const idx = py * pw + px;
            if (!mask[idx]) continue;
            const wx = (px + 0.5 - originX) * cell;
            const edge =
              px === 0 ||
              py === 0 ||
              px === pw - 1 ||
              py === ph - 1 ||
              !mask[idx - 1] ||
              !mask[idx + 1] ||
              !mask[idx - pw] ||
              !mask[idx + pw];
            if (edge) c.fillStyle = outline;
            else {
              const noise = pixelNoise(px, py, seed);
              c.fillStyle = wy < -r * 0.18 ? (wx < 0 ? light : mid) : noise > 0.66 ? dark : mid;
            }
            c.fillRect(px, py, 1, 1);
          }
        }

        // 少量小花，融入街区
        for (let i = 0; i < 4; i += 1) {
          const px = Math.floor(originX + (pixelNoise(i, 4, seed) - 0.5) * r * 1.2);
          const py = Math.floor(originY + (pixelNoise(i, 8, seed) - 0.5) * r * 0.9);
          if (px > 0 && py > 0 && px < pw && py < ph && mask[py * pw + px]) {
            c.fillStyle = isNight ? '#c084fc' : i % 2 === 0 ? '#f472b6' : '#fbbf24';
            c.fillRect(px, py, 1, 1);
          }
        }
      }
    }
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sprite.canvas,
      bush.x - sprite.originX * sprite.cell,
      bush.y - sprite.originY * sprite.cell,
      sprite.canvas.width * sprite.cell,
      sprite.canvas.height * sprite.cell,
    );
    ctx.restore();
  }

  private drawStreetProp(
    ctx: CanvasRenderingContext2D,
    prop: StreetPropDef,
    isNight: boolean,
  ): void {
    const { x, y } = prop;
    const wood = isNight ? '#7a5436' : '#b07c4f';
    const woodLight = isNight ? '#956a47' : '#d19a68';
    const metal = isNight ? '#334155' : '#5b6472';

    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(x + 3, y + 3, 28, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (prop.kind === 'bench') {
      ctx.fillStyle = metal;
      ctx.fillRect(x - 24, y - 12, 5, 14);
      ctx.fillRect(x + 19, y - 12, 5, 14);
      ctx.fillStyle = wood;
      ctx.fillRect(x - 30, y - 20, 60, 7);
      ctx.fillStyle = woodLight;
      ctx.fillRect(x - 30, y - 24, 60, 4);
      ctx.fillStyle = metal;
      ctx.fillRect(x - 30, y - 34, 5, 16);
      ctx.fillRect(x + 25, y - 34, 5, 16);
      ctx.fillStyle = wood;
      for (let i = 0; i < 3; i += 1) {
        ctx.fillRect(x - 27, y - 34 + i * 5, 54, 3);
      }
    } else if (prop.kind === 'planter') {
      ctx.fillStyle = isNight ? '#4c4f4b' : '#b6aa96';
      roundRectPath(ctx, x - 20, y - 22, 40, 24, 4);
      ctx.fill();
      ctx.fillStyle = isNight ? '#353a38' : '#8a7d68';
      ctx.fillRect(x - 20, y - 22, 40, 4);
      ctx.fillStyle = isNight ? '#1e4433' : '#4c8a52';
      ctx.beginPath();
      ctx.arc(x - 8, y - 27, 9, 0, Math.PI * 2);
      ctx.arc(x + 8, y - 27, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? '#f472b6' : '#f472b6';
      ctx.fillRect(x - 12, y - 31, 4, 4);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(x + 4, y - 32, 4, 4);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x - 1, y - 28, 3, 3);
    } else if (prop.kind === 'hydrant') {
      ctx.fillStyle = isNight ? '#7f1d1d' : '#dc2626';
      roundRectPath(ctx, x - 7, y - 24, 14, 24, 3);
      ctx.fill();
      ctx.fillStyle = isNight ? '#991b1b' : '#ef4444';
      ctx.fillRect(x - 10, y - 16, 20, 5);
      ctx.fillRect(x - 5, y - 28, 10, 5);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.5)';
      ctx.fillRect(x - 5, y - 22, 3, 12);
    } else if (prop.kind === 'bin') {
      ctx.fillStyle = isNight ? '#1f3d33' : '#2f6b52';
      roundRectPath(ctx, x - 11, y - 28, 22, 28, 4);
      ctx.fill();
      ctx.fillStyle = isNight ? '#2c5747' : '#42876a';
      ctx.fillRect(x - 13, y - 32, 26, 6);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.35)';
      ctx.fillRect(x - 7, y - 24, 3, 16);
    } else if (prop.kind === 'cafe') {
      // 遮阳伞
      ctx.strokeStyle = metal;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y - 50);
      ctx.lineTo(x, y - 16);
      ctx.stroke();
      ctx.fillStyle = isNight ? '#7f1d4d' : '#e11d63';
      ctx.beginPath();
      ctx.arc(x, y - 50, 30, Math.PI, 0);
      ctx.fill();
      for (let i = 0; i < 4; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? (isNight ? '#fdf2f8' : '#fff7fb') : isNight ? '#9d174d' : '#ec4899';
        ctx.beginPath();
        ctx.moveTo(x, y - 50);
        ctx.arc(x, y - 50, 30, Math.PI + (i * Math.PI) / 4, Math.PI + ((i + 1) * Math.PI) / 4);
        ctx.closePath();
        ctx.fill();
      }
      // 圆桌
      ctx.fillStyle = isNight ? '#6b4a30' : '#c18b58';
      ctx.beginPath();
      ctx.ellipse(x, y - 18, 19, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = metal;
      ctx.fillRect(x - 2, y - 16, 4, 16);
      // 两把椅子
      for (const side of [-1, 1]) {
        ctx.fillStyle = metal;
        ctx.fillRect(x + side * 30 - 5, y - 14, 10, 4);
        ctx.fillRect(x + side * 30 - 4, y - 10, 3, 10);
      }
      // 咖啡杯
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x - 6, y - 25, 6, 6);
      ctx.fillRect(x + 3, y - 23, 5, 5);
      ctx.fillStyle = '#92400e';
      ctx.fillRect(x - 5, y - 24, 4, 2);
    } else if (prop.kind === 'vending') {
      ctx.fillStyle = isNight ? '#1e293b' : '#475569';
      roundRectPath(ctx, x - 16, y - 52, 32, 52, 4);
      ctx.fill();
      ctx.fillStyle = isNight ? 'rgba(56, 189, 248, 0.7)' : '#bae6fd';
      ctx.fillRect(x - 11, y - 46, 22, 24);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(x - 11, y - 18, 22, 6);
      ctx.fillStyle = isNight ? '#0f172a' : '#334155';
      ctx.fillRect(x - 11, y - 9, 13, 5);
      if (isNight) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
        ctx.beginPath();
        ctx.arc(x, y - 34, 34, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (prop.kind === 'cabinet') {
      ctx.fillStyle = isNight ? '#231a38' : '#4c3a6b';
      roundRectPath(ctx, x - 16, y - 48, 32, 48, 5);
      ctx.fill();
      ctx.strokeStyle = isNight ? '#c084fc' : '#7c3aed';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#22d3ee' : '#a5f3fc';
      ctx.fillRect(x - 11, y - 42, 22, 20);
      ctx.fillStyle = '#f472b6';
      for (let i = 0; i < 3; i += 1) {
        ctx.fillRect(x - 8, y - 39 + i * 5, 10 + i * 3, 2);
      }
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(x - 9, y - 17, 6, 4);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x + 4, y - 17, 5, 5);
    } else if (prop.kind === 'crates') {
      for (let i = 0; i < 3; i += 1) {
        const cx = x - 20 + (i % 2) * 22;
        const cy = y - 18 - Math.floor(i / 2) * 18;
        ctx.fillStyle = isNight ? '#5c4029' : '#a97645';
        ctx.fillRect(cx, cy, 22, 18);
        ctx.strokeStyle = isNight ? '#3d2a1b' : '#7c5432';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx, cy, 22, 18);
        ctx.beginPath();
        ctx.moveTo(cx + 3, cy + 3);
        ctx.lineTo(cx + 19, cy + 15);
        ctx.moveTo(cx + 19, cy + 3);
        ctx.lineTo(cx + 3, cy + 15);
        ctx.stroke();
      }
    } else if (prop.kind === 'sign') {
      ctx.fillStyle = isNight ? '#4b3a2b' : '#8b6646';
      ctx.fillRect(x - 2, y - 58, 4, 58);
      ctx.fillStyle = isNight ? '#f3efe7' : '#fbf7ec';
      roundRectPath(ctx, x - 26, y - 62, 52, 20, 4);
      ctx.fill();
      ctx.strokeStyle = isNight ? '#38bdf8' : '#2f6b52';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#38bdf8' : '#2f6b52';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ZOO →', x, y - 48);
      ctx.fillStyle = isNight ? '#f3efe7' : '#fbf7ec';
      roundRectPath(ctx, x - 22, y - 38, 44, 16, 4);
      ctx.fill();
      ctx.strokeStyle = isNight ? '#fbbf24' : '#b45309';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#fbbf24' : '#92400e';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.fillText('PLAZA', x, y - 27);
    }
  }

  private drawInteractiveGrounds(
    ctx: CanvasRenderingContext2D,
    frame: TownRenderFrame,
  ): void {
    const { now, nearby, theme, camX, camY, viewW, viewH } = frame;
    const isNight = theme === 'dark';

    for (const spot of INTERACTIVE_SPOTS) {
      if (
        spot.x < camX - 100 ||
        spot.x > camX + viewW + 100 ||
        spot.y < camY - 100 ||
        spot.y > camY + viewH + 100
      ) {
        continue;
      }
      const isNear = nearby?.type === 'spot' && nearby.spot.id === spot.id;
      const pulse = 0.7 + 0.3 * Math.sin(now * 0.006);

      ctx.save();
      // 地面柔光
      ctx.fillStyle = hexAlpha(spot.color, isNear ? 0.24 : 0.10 * pulse);
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y + 4, isNear ? 34 : 26, isNear ? 16 : 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = spot.color;
      ctx.globalAlpha = isNear ? 0.95 : 0.45 * pulse;
      ctx.lineWidth = isNear ? 3 : 2;
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y + 4, isNear ? 28 : 22, isNear ? 13 : 10, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (spot.kind === 'portal') {
        // 传送门踏板
        ctx.globalAlpha = isNear ? 0.55 : 0.26;
        ctx.fillStyle = isNight ? '#0f1420' : '#f4efe4';
        ctx.beginPath();
        ctx.ellipse(spot.x, spot.y + 4, 20, 9, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawSpotKiosk(
    ctx: CanvasRenderingContext2D,
    spot: InteractiveSpot,
    isNight: boolean,
  ): void {
    const { x, y } = spot;
    const accent = spot.color;
    ctx.fillStyle = 'rgba(0,0,0,0.20)';
    ctx.beginPath();
    ctx.ellipse(x + 3, y + 3, 24, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    if (spot.kind === 'checkin') {
      // 打卡钟亭
      ctx.fillStyle = isNight ? '#2f2a20' : '#fff7e6';
      roundRectPath(ctx, x - 20, y - 34, 40, 34, 5);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(x - 20, y - 34, 40, 6);
      ctx.fillStyle = isNight ? '#fef3c7' : '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y - 50, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y - 50);
      ctx.lineTo(x, y - 57);
      ctx.moveTo(x, y - 50);
      ctx.lineTo(x + 5, y - 48);
      ctx.stroke();
    } else if (spot.kind === 'jukebox') {
      // 点歌台 / 音箱
      ctx.fillStyle = isNight ? '#3b1030' : '#fbe4f1';
      roundRectPath(ctx, x - 19, y - 42, 38, 42, 6);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#1f1029' : '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y - 28, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(x, y - 28, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? '#fde047' : '#ec4899';
      for (let i = 0; i < 3; i += 1) {
        ctx.fillRect(x - 12 + i * 10, y - 15, 5, 5);
      }
      // 音符
      ctx.fillStyle = accent;
      ctx.fillRect(x + 13, y - 50, 3, 16);
      ctx.beginPath();
      ctx.arc(x + 10, y - 32, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (spot.kind === 'notices') {
      // 公告板
      ctx.fillStyle = isNight ? '#3b3224' : '#c49a67';
      ctx.fillRect(x - 24, y - 42, 7, 42);
      ctx.fillRect(x + 17, y - 42, 7, 42);
      ctx.fillStyle = isNight ? '#231f18' : '#8a6038';
      roundRectPath(ctx, x - 26, y - 54, 52, 34, 4);
      ctx.fill();
      ctx.fillStyle = isNight ? '#d9cbb0' : '#e7d3b0';
      ctx.fillRect(x - 22, y - 50, 44, 26);
      const notes = ['#fef3c7', '#dbeafe', '#fce7f3'];
      for (let i = 0; i < 3; i += 1) {
        ctx.fillStyle = notes[i];
        ctx.fillRect(x - 19 + i * 14, y - 47 + (i % 2) * 3, 11, 10);
        ctx.fillStyle = 'rgba(60, 50, 40, 0.3)';
        ctx.fillRect(x - 17 + i * 14, y - 44 + (i % 2) * 3, 7, 1);
        ctx.fillRect(x - 17 + i * 14, y - 41 + (i % 2) * 3, 5, 1);
      }
    } else if (spot.kind === 'shop') {
      // 装扮摊
      ctx.fillStyle = isNight ? '#3a2a16' : '#fff6e8';
      roundRectPath(ctx, x - 23, y - 32, 46, 32, 5);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(x - 23, y - 32, 46, 6);
      // 条纹顶棚
      for (let i = 0; i < 4; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? accent : isNight ? '#f3efe7' : '#fffdf6';
        ctx.fillRect(x - 28 + i * 14, y - 48, 14, 16);
        ctx.beginPath();
        ctx.arc(x - 21 + i * 14, y - 32, 7, 0, Math.PI);
        ctx.fill();
      }
      // 帽子
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(x, y - 20, 8, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(x - 11, y - 20, 22, 3);
    } else if (spot.kind === 'job') {
      // 打工工具车
      ctx.fillStyle = isNight ? '#25303e' : '#e8eef5';
      roundRectPath(ctx, x - 20, y - 30, 40, 30, 5);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillRect(x - 20, y - 30, 40, 6);
      ctx.fillStyle = isNight ? '#111827' : '#6b7280';
      ctx.fillRect(x - 15, y - 12, 12, 8);
      ctx.fillStyle = isNight ? '#fde047' : '#fbbf24';
      ctx.fillRect(x + 2, y - 14, 9, 9);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.7)';
      ctx.fillRect(x - 16, y - 21, 32, 2);
    }
  }

  private drawSpotLabels(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
    const { now, nearby, theme, camX, camY, viewW, viewH } = frame;
    const isNight = theme === 'dark';
    for (const spot of INTERACTIVE_SPOTS) {
      if (
        spot.x < camX - 100 ||
        spot.x > camX + viewW + 100 ||
        spot.y < camY - 100 ||
        spot.y > camY + viewH + 100
      ) {
        continue;
      }
      const isNear = nearby?.type === 'spot' && nearby.spot.id === spot.id;
      const bob = Math.sin(now * 0.004 + spot.x * 0.01) * 2.5;
      const glyph = SPOT_GLYPH[spot.kind];
      ctx.font = 'bold 11.5px system-ui, sans-serif';
      const label = `${glyph} ${spot.label}`;
      const labelW = ctx.measureText(label).width + 18;
      const labelY = spot.kind === 'portal' ? spot.y - 52 : spot.y - 58;
      ctx.fillStyle = isNight ? 'rgba(13, 12, 20, 0.90)' : 'rgba(255, 252, 245, 0.95)';
      roundRectPath(ctx, spot.x - labelW / 2, labelY + bob, labelW, 21, 10);
      ctx.fill();
      ctx.strokeStyle = isNear ? spot.color : 'rgba(148, 163, 184, 0.4)';
      ctx.lineWidth = isNear ? 2 : 1;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#f8fafc' : '#1e1b18';
      ctx.fillText(label, spot.x, labelY + 14.5 + bob);
      ctx.fillStyle = spot.color;
      ctx.fillRect(spot.x - labelW / 2 + 5, labelY + 17 + bob, labelW - 10, 2);

      // 传送门上方漂浮菱形，远处也能认出来
      if (spot.kind === 'portal') {
        ctx.save();
        ctx.translate(spot.x, labelY - 14 + bob * 1.4);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = spot.color;
        ctx.fillRect(-5, -5, 10, 10);
        ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-5, -5, 10, 10);
        ctx.restore();
      }
    }
  }

  private drawBillboardSlot(
    ctx: CanvasRenderingContext2D,
    frame: TownRenderFrame,
    slot: TownBillboardSlot,
    isNight: boolean,
  ): void {
    const { nearby, onVisibleActiveBillboard } = frame;
    const isNear = nearby?.type === 'billboard' && nearby.slot.id === slot.id;
    const order = slot.order;
    if (order && onVisibleActiveBillboard) {
      onVisibleActiveBillboard(slot.id);
    }

    // 立柱底座
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(slot.x + 8, slot.y + slot.h + 9, slot.w - 16, 6);
    ctx.fillStyle = isNight ? '#334155' : '#64748b';
    ctx.fillRect(slot.x + 14, slot.y + slot.h - 2, 7, 16);
    ctx.fillRect(slot.x + slot.w - 21, slot.y + slot.h - 2, 7, 16);
    ctx.fillStyle = isNight ? '#1e293b' : '#475569';
    ctx.fillRect(slot.x + 10, slot.y + slot.h + 10, 15, 4);
    ctx.fillRect(slot.x + slot.w - 25, slot.y + slot.h + 10, 15, 4);

    const accent = order?.accent_color || (slot.tier === 'mega' ? '#fbbf24' : '#e8734a');
    const bg =
      order?.bg_color || (isNight ? '#1a1e28' : '#cfc5b1');

    // 外框
    ctx.fillStyle = bg;
    roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 7);
    ctx.fill();

    if (order && slot.tier === 'mega') {
      // 已投放的巨屏才有灯珠边框，空置牌保持克制
      ctx.fillStyle = isNight ? '#fde047' : '#fbbf24';
      const step = 22;
      for (let x = slot.x + 8; x < slot.x + slot.w - 6; x += step) {
        ctx.fillRect(x, slot.y + 2, 4, 3);
        ctx.fillRect(x, slot.y + slot.h - 5, 4, 3);
      }
      for (let y = slot.y + 8; y < slot.y + slot.h - 6; y += step) {
        ctx.fillRect(slot.x + 2, y, 3, 4);
        ctx.fillRect(slot.x + slot.w - 5, y, 3, 4);
      }
    }

    if (order) {
      if (order.image_url) {
        const entry = this.getCachedImage(order.image_url);
        if (entry.loaded && !entry.failed) {
          ctx.save();
          roundRectPath(ctx, slot.x + 3, slot.y + 3, slot.w - 6, slot.h - 6, 5);
          ctx.clip();
          const img = entry.img;
          const innerW = slot.w - 6;
          const innerH = slot.h - 6;
          const scale = Math.max(innerW / img.naturalWidth, innerH / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          ctx.drawImage(
            img,
            slot.x + 3 + (innerW - dw) / 2,
            slot.y + 3 + (innerH - dh) / 2,
            dw,
            dh,
          );
          const grad = ctx.createLinearGradient(0, slot.y + slot.h * 0.45, 0, slot.y + slot.h);
          grad.addColorStop(0, 'rgba(10, 10, 18, 0)');
          grad.addColorStop(1, 'rgba(10, 10, 18, 0.86)');
          ctx.fillStyle = grad;
          ctx.fillRect(slot.x + 3, slot.y + slot.h * 0.45, innerW, slot.h * 0.55 - 3);
          ctx.restore();
        }
      } else {
        // 无图时加一层斜纹与光晕，避免空荡
        ctx.save();
        roundRectPath(ctx, slot.x + 3, slot.y + 3, slot.w - 6, slot.h - 6, 5);
        ctx.clip();
        ctx.strokeStyle = hexAlpha(accent, 0.18);
        ctx.lineWidth = 8;
        for (let i = -slot.h; i < slot.w; i += 28) {
          ctx.beginPath();
          ctx.moveTo(slot.x + i, slot.y + slot.h);
          ctx.lineTo(slot.x + i + slot.h, slot.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (order.badge) {
        ctx.font = 'bold 10px system-ui, sans-serif';
        const bw = Math.min(slot.w - 14, ctx.measureText(order.badge).width + 10);
        ctx.fillStyle = accent;
        roundRectPath(ctx, slot.x + 6, slot.y + 6, bw, 16, 4);
        ctx.fill();
        ctx.fillStyle = '#0b0a0d';
        ctx.textAlign = 'left';
        ctx.fillText(truncatedText(ctx, order.badge, bw - 8), slot.x + 10, slot.y + 17.5);
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font =
        slot.tier === 'mega' ? 'bold 14px system-ui, sans-serif' : 'bold 12px system-ui, sans-serif';
      const titleY = order.subtitle ? slot.y + slot.h - 21 : slot.y + slot.h - 10;
      ctx.fillText(truncatedText(ctx, order.title, slot.w - 16), slot.x + 8, titleY);

      if (order.subtitle) {
        ctx.fillStyle = 'rgba(243, 239, 231, 0.82)';
        ctx.font = '10.5px system-ui, sans-serif';
        ctx.fillText(
          truncatedText(ctx, order.subtitle, slot.w - 16),
          slot.x + 8,
          slot.y + slot.h - 7,
        );
      }
    } else {
      // 空置招租牌：旧帆布/木质告示板质感，降低亮度与对比度，不再抢地标
      const ink = isNight ? '#cbd5e1' : '#55483a';
      const inkMuted = isNight ? 'rgba(203, 213, 225, 0.76)' : 'rgba(85, 72, 58, 0.82)';
      const priceInk = isNight ? '#c9a75a' : '#8a632f';
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.028)' : 'rgba(255,255,255,0.20)';
      roundRectPath(ctx, slot.x + 4, slot.y + 4, slot.w - 8, slot.h - 8, 4);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.07)' : 'rgba(80, 65, 48, 0.18)';
      ctx.lineWidth = 1;
      roundRectPath(ctx, slot.x + 4, slot.y + 4, slot.w - 8, slot.h - 8, 4);
      ctx.stroke();

      // 四角固定钉
      ctx.fillStyle = isNight ? 'rgba(203,213,225,0.32)' : 'rgba(90, 75, 55, 0.38)';
      for (const [nx, ny] of [
        [slot.x + 8, slot.y + 8],
        [slot.x + slot.w - 11, slot.y + 8],
        [slot.x + 8, slot.y + slot.h - 11],
        [slot.x + slot.w - 11, slot.y + slot.h - 11],
      ]) {
        ctx.fillRect(nx, ny, 3, 3);
      }

      // 小字说明，保留招租信息但弱化
      ctx.textAlign = 'left';
      ctx.fillStyle = inkMuted;
      ctx.font = '600 8.5px system-ui, sans-serif';
      ctx.fillText(truncatedText(ctx, '街区广告位 · 空置', slot.w - 16), slot.x + 8, slot.y + 14);

      ctx.textAlign = 'center';
      ctx.fillStyle = ink;
      ctx.font =
        slot.tier === 'mega'
          ? 'bold 13px system-ui, sans-serif'
          : 'bold 11.5px system-ui, sans-serif';
      ctx.fillText(
        truncatedText(ctx, slot.name, slot.w - 20),
        slot.x + slot.w / 2,
        slot.y + slot.h / 2 + 1,
      );
      ctx.fillStyle = priceInk;
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.fillText(
        `招租 · ${slot.price_coins} 币`,
        slot.x + slot.w / 2,
        slot.y + slot.h / 2 + 16,
      );
    }

    // 边框：空置牌用低对比度细框；靠近时仍用高亮提示可交互
    if (isNear) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
    } else if (order) {
      ctx.strokeStyle = isNight ? accent : 'rgba(255,255,255,0.28)';
      ctx.lineWidth = slot.tier === 'mega' ? 2.5 : 1.8;
    } else {
      ctx.strokeStyle = isNight ? 'rgba(148, 163, 184, 0.30)' : 'rgba(94, 81, 63, 0.48)';
      ctx.lineWidth = 1.5;
    }
    roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 7);
    ctx.stroke();

    if (order && isNight && !isNear) {
      ctx.strokeStyle = hexAlpha(accent, 0.28);
      ctx.lineWidth = 6;
      roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 8);
      ctx.stroke();
    }
  }

  private drawFountainAnim(ctx: CanvasRenderingContext2D, now: number, isNight: boolean): void {
    const cx = FOUNTAIN.x + FOUNTAIN.w / 2;
    const cy = FOUNTAIN.y + FOUNTAIN.h / 2;
    const water = isNight ? '#bae6fd' : '#ffffff';
    const waterSoft = isNight ? 'rgba(186, 230, 253, 0.55)' : 'rgba(255, 255, 255, 0.78)';
    const jet = isNight ? '#7dd3fc' : '#e0f7ff';

    // 阶梯水沿上的像素水圈：由短块拼出，保持低分辨率质感
    for (let ring = 0; ring < 2; ring += 1) {
      const t = (now * 0.00055 + ring * 0.5) % 1;
      const rx = 22 + t * 40;
      const ry = 11 + t * 23;
      ctx.fillStyle = ring === 0 ? waterSoft : isNight ? 'rgba(125, 211, 252, 0.28)' : 'rgba(255, 255, 255, 0.42)';
      for (let i = 0; i < 26; i += 1) {
        const angle = (i / 26) * Math.PI * 2;
        if ((i + ring) % 3 === 0) continue;
        const px = cx + Math.cos(angle) * rx;
        const py = cy + Math.sin(angle) * ry;
        ctx.fillRect(px - 1.5, py - 1, 3, 2);
      }
    }

    // 基座周围的水花泡沫
    ctx.fillStyle = waterSoft;
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2 + now * 0.001;
      const px = cx + Math.cos(angle) * (16 + (i % 3) * 4);
      const py = cy + 4 + Math.sin(angle) * (5 + (i % 2) * 3);
      ctx.fillRect(px - 1, py - 1, 2 + (i % 3), 2);
    }

    // 中央水柱：向上喷起，顶部散成水花
    const columnH = 34 + Math.sin(now * 0.005) * 9;
    for (let i = 0; i < columnH; i += 3) {
      const progress = i / columnH;
      const wobble = Math.sin(now * 0.011 + i * 0.42) * progress * 2.6;
      const width = i > columnH * 0.72 ? 4 : 6;
      ctx.fillStyle = i > columnH - 9 ? water : jet;
      ctx.fillRect(cx - width / 2 + wobble, cy - 24 - i, width, 3);
      ctx.fillStyle = water;
      ctx.fillRect(cx - 1 + wobble, cy - 24 - i, 2, 2);
    }

    // 顶部水花冠
    const topY = cy - 24 - columnH;
    ctx.fillStyle = water;
    ctx.fillRect(cx - 1, topY - 5, 3, 6);
    for (let i = -2; i <= 2; i += 1) {
      ctx.fillRect(cx + i * 3 - 1, topY - 4 - Math.abs(i) * 2, 3, 2);
    }
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2 + now * 0.002;
      const spread = 9 + Math.sin(now * 0.004 + i) * 5;
      const px = cx + Math.cos(angle) * spread;
      const py = topY - 3 + Math.sin(angle) * spread * 0.42;
      ctx.fillRect(px - 1, py - 1, 3, 2);
    }

    // 下落的水珠
    for (let i = 0; i < 7; i += 1) {
      const phase = ((now * 0.0011 + i * 0.19) % 1);
      const angle = i * 1.35;
      const px = cx + Math.cos(angle) * (10 + phase * 22);
      const py = topY + 4 + phase * phase * (cy - topY - 14);
      ctx.fillStyle = phase > 0.75 ? waterSoft : water;
      ctx.fillRect(px - 1, py - 1, 2, 3);
    }

    // 两侧小喷口，增加喷泉的层次
    for (const side of [-1, 1]) {
      const baseX = cx + side * 36;
      const h = 9 + Math.sin(now * 0.006 + side) * 3;
      ctx.fillStyle = jet;
      ctx.fillRect(baseX - 1, cy - 8 - h, 2, h);
      ctx.fillStyle = water;
      ctx.fillRect(baseX - 2, cy - 10 - h, 4, 2);
      ctx.fillRect(baseX - 5, cy - 12 - h + Math.sin(now * 0.008 + side) * 2, 2, 2);
      ctx.fillRect(baseX + 3, cy - 12 - h + Math.cos(now * 0.008 + side) * 2, 2, 2);
    }
  }

  private drawPondAnim(ctx: CanvasRenderingContext2D, now: number, isNight: boolean): void {
    ctx.fillStyle = isNight ? 'rgba(125, 211, 252, 0.25)' : 'rgba(255, 255, 255, 0.48)';
    for (let i = 0; i < 5; i += 1) {
      const px = PARK_POND.x + 55 + i * 56 + Math.sin(now * 0.002 + i) * 10;
      const py = PARK_POND.y + 44 + (i % 2) * 46;
      ctx.fillRect(px, py, 22, 3);
    }
    // 漂移的睡莲
    for (let i = 0; i < 3; i += 1) {
      const px = PARK_POND.x + 84 + i * 74 + Math.sin(now * 0.0008 + i) * 6;
      const py = PARK_POND.y + 92 + Math.cos(now * 0.0006 + i) * 5;
      ctx.fillStyle = isNight ? 'rgba(76, 160, 120, 0.72)' : 'rgba(84, 158, 105, 0.86)';
      ctx.beginPath();
      ctx.ellipse(px, py, 11, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? 'rgba(249, 168, 212, 0.7)' : 'rgba(244, 114, 182, 0.9)';
      ctx.fillRect(px - 2, py - 4, 5, 3);
    }
  }

  private drawAvatarWithOverlays(
    ctx: CanvasRenderingContext2D,
    avatar: RenderAvatar,
    frame: TownRenderFrame,
    isNight: boolean,
  ): void {
    const { now, chatBubbles, emoteBubbles } = frame;

    drawPixelAvatar(ctx, avatar.x, avatar.y, avatar, now, 1);

    // 称号 + 昵称
    ctx.textAlign = 'center';
    let topY = avatar.y - 34;
    if (avatar.hat) topY -= 6;

    ctx.font = '600 11px system-ui, sans-serif';
    const nameW = ctx.measureText(avatar.nickname).width + 12;
    ctx.fillStyle = avatar.isSelf
      ? 'rgba(232, 115, 74, 0.94)'
      : isNight
        ? 'rgba(15, 14, 24, 0.84)'
        : 'rgba(255, 253, 248, 0.92)';
    roundRectPath(ctx, avatar.x - nameW / 2, topY - 14, nameW, 17, 8);
    ctx.fill();

    ctx.fillStyle = avatar.isSelf ? '#ffffff' : isNight ? '#f3efe7' : '#241f19';
    ctx.fillText(avatar.nickname, avatar.x, topY - 2);
    topY -= 18;

    if (avatar.titleLabel) {
      ctx.font = 'bold 10px system-ui, sans-serif';
      const tw = ctx.measureText(avatar.titleLabel).width + 10;
      ctx.fillStyle = isNight ? 'rgba(251, 191, 36, 0.22)' : 'rgba(251, 191, 36, 0.32)';
      roundRectPath(ctx, avatar.x - tw / 2, topY - 13, tw, 15, 7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#fde68a' : '#78350f';
      ctx.fillText(avatar.titleLabel, avatar.x, topY - 2.5);
      topY -= 17;
    }

    // 头顶聊天气泡
    const chat = chatBubbles.get(avatar.id);
    if (chat && chat.expiresAt > now) {
      const remain = chat.expiresAt - now;
      const alpha = remain < 500 ? remain / 500 : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '12px system-ui, sans-serif';
      const text = truncatedText(ctx, chat.text, 190);
      const bw = Math.max(36, ctx.measureText(text).width + 18);
      const bh = 25;
      const bx = avatar.x - bw / 2;
      const by = topY - bh - 6;

      ctx.fillStyle = isNight ? '#1e1b2c' : '#ffffff';
      roundRectPath(ctx, bx, by, bw, bh, 9);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(243,239,231,0.28)' : 'rgba(36,31,25,0.22)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = isNight ? '#f8fafc' : '#18151c';
      ctx.fillText(text, avatar.x, by + 16.5);
      ctx.restore();
      topY = by - 4;
    }

    // 头顶表情漂浮
    const emote = emoteBubbles.get(avatar.id);
    if (emote && emote.expiresAt > now) {
      const p = (now - emote.startedAt) / Math.max(1, emote.expiresAt - emote.startedAt);
      const meta = EMOTE_META[emote.key] ?? { label: '★', bg: '#fef3c7', fg: '#78350f' };
      const ey = topY - 14 - p * 22;
      ctx.save();
      ctx.globalAlpha = p > 0.75 ? (1 - p) / 0.25 : 1;
      ctx.fillStyle = meta.bg;
      roundRectPath(ctx, avatar.x - 16, ey - 12, 32, 22, 11);
      ctx.fill();
      ctx.fillStyle = meta.fg;
      ctx.font = 'bold 11.5px system-ui, sans-serif';
      ctx.fillText(meta.label, avatar.x, ey + 3);
      ctx.restore();
    }
  }

  private drawNightLights(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    now: number,
  ): void {
    const flicker = 0.92 + 0.08 * Math.sin(now * 0.005);
    for (const lamp of STREETLIGHTS) {
      if (
        lamp.x < camX - 90 ||
        lamp.x > camX + viewW + 90 ||
        lamp.y < camY - 90 ||
        lamp.y > camY + viewH + 90
      ) {
        continue;
      }
      const grad = ctx.createRadialGradient(lamp.x, lamp.y - 28, 4, lamp.x, lamp.y - 28, 82);
      grad.addColorStop(0, `rgba(253, 224, 71, ${0.26 * flicker})`);
      grad.addColorStop(0.45, `rgba(251, 191, 36, ${0.10 * flicker})`);
      grad.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lamp.x, lamp.y - 28, 82, 0, Math.PI * 2);
      ctx.fill();
    }

    // 霓虹地标周围的地面光池
    for (const spot of INTERACTIVE_SPOTS) {
      if (spot.kind === 'job') continue;
      if (
        spot.x < camX - 80 ||
        spot.x > camX + viewW + 80 ||
        spot.y < camY - 80 ||
        spot.y > camY + viewH + 80
      ) {
        continue;
      }
      const grad = ctx.createRadialGradient(spot.x, spot.y, 2, spot.x, spot.y, 54);
      grad.addColorStop(0, hexAlpha(spot.color, 0.18));
      grad.addColorStop(1, hexAlpha(spot.color, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, 54, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private getCachedImage(url: string) {
    let entry = this.imageCache.get(url);
    if (!entry) {
      const img = new Image();
      entry = { img, loaded: false, failed: false };
      this.imageCache.set(url, entry);
      img.onload = () => {
        if (entry) entry.loaded = true;
      };
      img.onerror = () => {
        if (entry) entry.failed = true;
      };
      img.src = url;
    }
    return entry;
  }
}
