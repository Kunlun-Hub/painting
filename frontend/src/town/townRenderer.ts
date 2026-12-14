// 2D 像素艺术街区 Canvas 渲染器：星露谷物语手绘像素精灵 + 无缝地表纹理 + Y 轴纵深遮挡 + 温暖日/夜景氛围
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
import { TownSpriteBank, type TownSpriteKey } from './townSprites';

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

const OUTLINE = '#2f1c16';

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

interface BuildingSpriteSpec {
  spriteKey: TownSpriteKey;
  drawW: number;
  /** 可选最大绘制高度，确保高屋顶不会遮挡建筑后方既有的广告牌 */
  maxH?: number;
  offsetX: number;
  bottomPad: number;
  plaqueOffsetY: number;
  /** 夜景暖光窗/灯笼（归一化到精灵宽高的坐标与光晕半径） */
  nightLights: ReadonlyArray<{ nx: number; ny: number; r: number; color?: string }>;
}

const BUILDING_SPECS: Record<BuildingDef['id'], BuildingSpriteSpec> = {
  museum: {
    spriteKey: 'buildingMuseum',
    drawW: 452,
    offsetX: 22,
    bottomPad: 6,
    plaqueOffsetY: -14,
    nightLights: [
      { nx: 0.16, ny: 0.56, r: 54 },
      { nx: 0.50, ny: 0.65, r: 68 },
      { nx: 0.84, ny: 0.56, r: 54 },
      { nx: 0.50, ny: 0.14, r: 42 },
    ],
  },
  boutique: {
    spriteKey: 'buildingBoutique',
    drawW: 356,
    offsetX: 0,
    bottomPad: 6,
    plaqueOffsetY: -10,
    nightLights: [
      { nx: 0.25, ny: 0.72, r: 56 },
      { nx: 0.50, ny: 0.74, r: 46 },
      { nx: 0.75, ny: 0.72, r: 56 },
      { nx: 0.57, ny: 0.36, r: 34 },
    ],
  },
  studio: {
    spriteKey: 'buildingStudio',
    drawW: 448,
    offsetX: 8,
    bottomPad: 6,
    plaqueOffsetY: -10,
    nightLights: [
      { nx: 0.24, ny: 0.72, r: 58 },
      { nx: 0.44, ny: 0.72, r: 58 },
      { nx: 0.64, ny: 0.76, r: 44 },
      { nx: 0.60, ny: 0.28, r: 50, color: 'rgba(186, 230, 253, 0.34)' },
    ],
  },
  arcade: {
    spriteKey: 'buildingArcade',
    drawW: 404,
    maxH: 306,
    offsetX: 0,
    bottomPad: 10,
    plaqueOffsetY: 18,
    nightLights: [
      { nx: 0.25, ny: 0.74, r: 64, color: 'rgba(253, 214, 118, 0.38)' },
      { nx: 0.40, ny: 0.68, r: 42 },
      { nx: 0.60, ny: 0.68, r: 42 },
      { nx: 0.75, ny: 0.74, r: 64, color: 'rgba(216, 180, 254, 0.34)' },
      { nx: 0.30, ny: 0.36, r: 44 },
      { nx: 0.72, ny: 0.48, r: 48 },
    ],
  },
  'zoo-gate': {
    spriteKey: 'buildingZooGate',
    drawW: 392,
    offsetX: 0,
    bottomPad: 8,
    plaqueOffsetY: -12,
    nightLights: [
      { nx: 0.35, ny: 0.58, r: 48 },
      { nx: 0.65, ny: 0.58, r: 48 },
    ],
  },
};

interface KioskSpriteSpec {
  spriteKey: TownSpriteKey;
  drawW: number;
  labelLift: number;
  glowColor?: string;
}

const KIOSK_SPECS: Record<string, KioskSpriteSpec> = {
  'kiosk-shop': { spriteKey: 'kioskShopStand', drawW: 58, labelLift: 64, glowColor: '#fbbf24' },
  'kiosk-checkin': { spriteKey: 'kioskCheckin', drawW: 88, labelLift: 108, glowColor: '#fde047' },
  'kiosk-jukebox': { spriteKey: 'kioskJukebox', drawW: 92, labelLift: 114, glowColor: '#f472b6' },
  'kiosk-notices': { spriteKey: 'kioskNotices', drawW: 100, labelLift: 98, glowColor: '#fde047' },
  'job-gallery_guide': { spriteKey: 'kioskGuide', drawW: 104, labelLift: 96, glowColor: '#93c5fd' },
  'job-flyer_runner': { spriteKey: 'kioskFlyer', drawW: 96, labelLift: 96, glowColor: '#fdba74' },
  'job-neon_fixer': { spriteKey: 'kioskRepair', drawW: 96, labelLift: 106, glowColor: '#d8b4fe' },
  'job-pixel_barista': { spriteKey: 'kioskCoffee', drawW: 98, labelLift: 112, glowColor: '#fde68a' },
};

/** 像素风工具：颜色解析 / 混合 / 稳定伪随机 */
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

/**
 * 绘制星露谷 16-bit 质感像素小人（街区主画布与装扮商店试穿台共用）：
 * 暖棕像素描边 + 层次发丝与高光 + 四方向清晰行走动作 + 20 款装扮精修
 */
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
  const bounce = avatar.moving ? Math.abs(phase) * -3.0 : Math.sin(now * 0.0032) * -0.7;
  const isSide = avatar.dir === 'left' || avatar.dir === 'right';
  const sideFlip = avatar.dir === 'left' ? -1 : 1;

  // 1. 脚下光环 Aura
  if (avatar.aura) {
    drawAura(ctx, avatar.aura, now);
  }

  // 2. 柔和暖色调地面阴影
  ctx.fillStyle = 'rgba(47, 28, 22, 0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 12.5, 13.5, 5.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // 3. 腿部与棕色靴子（四方向行走帧）
  const strideL = avatar.moving ? phase * 3.8 : 0;
  const strideR = avatar.moving ? -phase * 3.8 : 0;
  const pantsColor = '#46536b';
  const bootColor = '#6b3e26';
  const bootHi = '#8c5636';

  if (isSide) {
    // 侧面行走前后交叉步
    const backX = -2.5 + strideR * 0.7;
    const frontX = -2.5 + strideL * 0.7;
    const backY = 4 + Math.max(0, -strideR * 0.5);
    const frontY = 4 + Math.max(0, -strideL * 0.5);

    ctx.fillStyle = OUTLINE;
    ctx.fillRect(backX - 1, backY, 7, 9);
    ctx.fillStyle = shadeHex(pantsColor, -0.18);
    ctx.fillRect(backX, backY, 5, 5);
    ctx.fillStyle = shadeHex(bootColor, -0.15);
    ctx.fillRect(backX, backY + 5, 5.5, 3);

    ctx.fillStyle = OUTLINE;
    ctx.fillRect(frontX - 1, frontY, 7, 9);
    ctx.fillStyle = pantsColor;
    ctx.fillRect(frontX, frontY, 5, 5);
    ctx.fillStyle = bootColor;
    ctx.fillRect(frontX, frontY + 5, 5.5, 3);
    ctx.fillStyle = bootHi;
    ctx.fillRect(frontX + (sideFlip > 0 ? 1 : 0), frontY + 5, 2, 1.5);
  } else {
    const leftLegY = 4.5 + Math.max(0, strideL * 0.85);
    const rightLegY = 4.5 + Math.max(0, strideR * 0.85);

    for (const [lx, ly] of [
      [-7, leftLegY],
      [2, rightLegY],
    ]) {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(lx - 1, ly, 7, 8.5);
      ctx.fillStyle = pantsColor;
      ctx.fillRect(lx, ly, 5, 4.5);
      ctx.fillStyle = bootColor;
      ctx.fillRect(lx, ly + 4.5, 5, 3);
      ctx.fillStyle = bootHi;
      ctx.fillRect(lx + 1, ly + 4.5, 2, 1.2);
    }
  }

  ctx.translate(0, bounce);

  // 4. 身体与手臂（星露谷农夫/村民质感层次着色）
  const baseBody = avatar.isGuest ? '#8fa0b5' : avatar.avatarColor || '#e07a5f';
  const bodyLight = shadeHex(baseBody, 0.22);
  const bodyDark = shadeHex(baseBody, -0.22);
  const skinBase = '#fbdcb8';
  const skinShadow = '#e6b88e';

  // 后臂（侧面或摆动）
  const armSwing = avatar.moving ? phase * 2.8 : 0;
  if (!isSide) {
    // 左右双臂
    for (const [ax, ay] of [
      [-12.5, -5.5 + armSwing * 0.65],
      [9.5, -5.5 - armSwing * 0.65],
    ]) {
      ctx.fillStyle = OUTLINE;
      roundRectPath(ctx, ax - 1, ay - 1, 5.5, 11.5, 2.5);
      ctx.fill();
      ctx.fillStyle = ax < 0 ? bodyLight : bodyDark;
      roundRectPath(ctx, ax, ay, 3.5, 7.5, 1.5);
      ctx.fill();
      ctx.fillStyle = skinBase;
      ctx.fillRect(ax + 0.5, ay + 7, 2.5, 2.5);
    }
  }

  // 躯干底色
  const torsoW = isSide ? 15 : 19;
  const torsoX = -torsoW / 2;
  ctx.fillStyle = baseBody;
  roundRectPath(ctx, torsoX, -8.5, torsoW, 15.5, 4);
  ctx.fill();

  // 躯干左上受光 + 右下压暗 + 腰带细节
  ctx.save();
  roundRectPath(ctx, torsoX, -8.5, torsoW, 15.5, 4);
  ctx.clip();
  ctx.fillStyle = bodyLight;
  ctx.fillRect(torsoX, -8.5, 4.5, 15.5);
  ctx.fillStyle = bodyDark;
  ctx.fillRect(torsoX + torsoW - 4.5, -8.5, 4.5, 15.5);
  // 领口与腰带
  ctx.fillStyle = '#fff5e4';
  ctx.fillRect(-3.5, -8.5, 7, 2.5);
  ctx.fillStyle = '#5c3820';
  ctx.fillRect(torsoX, 3.2, torsoW, 2.4);
  ctx.fillStyle = '#f2c14e';
  ctx.fillRect(-1.5, 3.2, 3, 2.4);

  // 服饰 Outfit 覆盖层
  drawOutfit(ctx, avatar.outfit, isSide);
  ctx.restore();

  // 躯干暖棕像素描边
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.6;
  roundRectPath(ctx, torsoX, -8.5, torsoW, 15.5, 4);
  ctx.stroke();

  // 侧面前景摆动手臂
  if (isSide) {
    const fx = sideFlip * 1.2 + armSwing * 0.7;
    ctx.fillStyle = OUTLINE;
    roundRectPath(ctx, fx - 2.6, -5.5, 5.4, 11.5, 2.4);
    ctx.fill();
    ctx.fillStyle = bodyLight;
    roundRectPath(ctx, fx - 1.6, -4.5, 3.4, 7.5, 1.5);
    ctx.fill();
    ctx.fillStyle = skinBase;
    ctx.fillRect(fx - 1.2, 2.5, 2.4, 2.4);
  }

  // 5. 像素头部（暖色调皮肤 + 脸颊层次）
  const headW = isSide ? 17.5 : 19.5;
  const headX = -headW / 2;
  ctx.fillStyle = skinBase;
  roundRectPath(ctx, headX, -25.5, headW, 17.5, 5.5);
  ctx.fill();

  ctx.save();
  roundRectPath(ctx, headX, -25.5, headW, 17.5, 5.5);
  ctx.clip();
  // 下颌微阴影与左上柔光
  ctx.fillStyle = skinShadow;
  ctx.fillRect(headX, -10.5, headW, 3);
  ctx.fillStyle = 'rgba(255, 250, 240, 0.45)';
  ctx.fillRect(headX + 2, -23.5, 5, 4);
  ctx.restore();

  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.6;
  roundRectPath(ctx, headX, -25.5, headW, 17.5, 5.5);
  ctx.stroke();

  // 6. 层次头发（星露谷标志性暖棕/深栗色发簇 + 刘海 + 高光带）
  const hairBase = avatar.isGuest ? '#5a6678' : '#4a2e22';
  const hairDark = avatar.isGuest ? '#3b4454' : '#321e16';
  const hairHi = avatar.isGuest ? '#7e8ca1' : '#734a35';

  if (avatar.dir === 'up') {
    // 背面完整后发
    ctx.fillStyle = hairBase;
    roundRectPath(ctx, headX - 0.8, -26.5, headW + 1.6, 17.5, 5.5);
    ctx.fill();
    ctx.fillStyle = hairDark;
    ctx.fillRect(headX + 1, -13, headW - 2, 4);
    ctx.fillStyle = hairHi;
    ctx.fillRect(-5.5, -23.5, 11, 2.4);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.6;
    roundRectPath(ctx, headX - 0.8, -26.5, headW + 1.6, 17.5, 5.5);
    ctx.stroke();
  } else {
    // 顶发 + 鬓角
    ctx.fillStyle = hairBase;
    roundRectPath(ctx, headX - 1, -26.8, headW + 2, 9.2, 4.5);
    ctx.fill();
    // 鬓角侧发
    if (isSide) {
      const backHairX = sideFlip > 0 ? headX - 0.6 : headX + headW - 5.4;
      ctx.fillRect(backHairX, -22, 6, 11.5);
    } else {
      ctx.fillRect(headX - 0.8, -21, 3.2, 8.5);
      ctx.fillRect(headX + headW - 2.4, -21, 3.2, 8.5);
    }
    // 锯齿状像素刘海
    ctx.fillRect(-6, -19.5, 4, 2.8);
    ctx.fillRect(-1.5, -19.5, 4.5, 3.4);
    ctx.fillRect(4, -19.5, 3.5, 2.4);
    // 暖阳光泽高光带
    ctx.fillStyle = hairHi;
    ctx.fillRect(-5.5, -24.5, 9.5, 2.2);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    roundRectPath(ctx, headX - 1, -26.8, headW + 2, 9.2, 4.5);
    ctx.stroke();

    // 7. 朝向表情（清澈像素眼睛 + 高光点 + 暖粉腮红）
    if (isSide) {
      const ex = sideFlip * 3.4;
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(ex - 1.2, -16.5, 2.6, 3.8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(ex - 0.9, -16.2, 1.1, 1.2);
      ctx.fillStyle = 'rgba(235, 114, 134, 0.55)';
      ctx.fillRect(ex - sideFlip * 1.4 - 1.2, -12.4, 2.8, 1.6);
    } else {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(-5.0, -16.5, 2.8, 3.8);
      ctx.fillRect(2.2, -16.5, 2.8, 3.8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-4.6, -16.2, 1.1, 1.2);
      ctx.fillRect(2.6, -16.2, 1.1, 1.2);
      // 暖腮红
      ctx.fillStyle = 'rgba(235, 114, 134, 0.52)';
      ctx.fillRect(-7.5, -12.4, 2.8, 1.6);
      ctx.fillRect(4.7, -12.4, 2.8, 1.6);
    }
  }

  // 8. 头顶帽子 Hat
  if (avatar.hat) {
    drawHat(ctx, avatar.hat, now, avatar.dir);
  }

  ctx.restore();
}

function drawAura(ctx: CanvasRenderingContext2D, aura: string, now: number): void {
  const pulse = 0.65 + 0.35 * Math.sin(now * 0.005);
  ctx.save();
  if (aura === 'aura_gold') {
    ctx.strokeStyle = `rgba(251, 191, 36, ${0.8 * pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 21, 9.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(251, 191, 36, ${0.2 * pulse})`;
    ctx.fill();
    for (let i = 0; i < 4; i += 1) {
      const a = now * 0.002 + (i * Math.PI) / 2;
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(Math.cos(a) * 20 - 1.5, 11 + Math.sin(a) * 9 - 1.5, 3, 3);
    }
  } else if (aura === 'aura_neon') {
    ctx.strokeStyle = `rgba(192, 132, 252, ${0.88 * pulse})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 19 + pulse * 3, 8.5 + pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(244, 114, 182, ${0.65 * pulse})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 15, 6.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (aura === 'aura_star') {
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.58)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 19.5, 8.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 5; i += 1) {
      const angle = now * 0.0024 + (i * Math.PI * 2) / 5;
      const sx = Math.cos(angle) * 19.5;
      const sy = 11.5 + Math.sin(angle) * 8.5;
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(sx - 2, sy - 2, 4, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx - 0.8, sy - 0.8, 1.6, 1.6);
    }
  } else if (aura === 'aura_sakura') {
    ctx.strokeStyle = 'rgba(249, 168, 212, 0.35)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 18, 7.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 6; i += 1) {
      const a = now * 0.0018 + i * 1.05;
      const px = Math.cos(a) * 18.5;
      const py = 7 + Math.sin(a * 1.3) * 7.5;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(249, 168, 212, 0.92)' : 'rgba(255, 241, 246, 0.9)';
      ctx.fillRect(px - 2, py - 1.5, 4, 3);
    }
  } else if (aura === 'aura_spark') {
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.84 * pulse})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 19, 8.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 3; i += 1) {
      const a = -now * 0.003 + (i * Math.PI * 2) / 3;
      ctx.fillStyle = '#a5f3fc';
      ctx.fillRect(Math.cos(a) * 19 - 1.5, 11.5 + Math.sin(a) * 8.5 - 1.5, 3, 3);
    }
  }
  ctx.restore();
}

function drawOutfit(ctx: CanvasRenderingContext2D, outfit: string | null, isSide: boolean): void {
  if (!outfit) return;
  const hw = isSide ? 7.5 : 9.5;
  if (outfit === 'outfit_apron') {
    // 手工帆布画家围裙 + 颜料斑点与肩带
    ctx.fillStyle = '#faf5ea';
    ctx.fillRect(-6, -5, 12, 12);
    ctx.fillStyle = '#d6c6ad';
    ctx.fillRect(-5, -8.5, 2, 4);
    ctx.fillRect(3, -8.5, 2, 4);
    ctx.fillRect(-6, 1, 12, 1);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-3.5, 2, 2.5, 2.5);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(1.5, 3, 2.5, 2.5);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-0.5, -2, 2, 2);
  } else if (outfit === 'outfit_barista') {
    // 暖棕咖啡师马甲 + 奶油衬衫 + 红领结
    ctx.fillStyle = '#6d3c1e';
    ctx.fillRect(-hw, -7.5, hw * 2, 14.5);
    ctx.fillStyle = '#8b512c';
    ctx.fillRect(-hw + 1, -7.5, 3.5, 14);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(-2.5, -8, 5, 7);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-3.5, -5.5, 7, 2.2);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-0.8, -5.2, 1.6, 1.6);
  } else if (outfit === 'outfit_hoodie') {
    // 复古绿拼布连帽卫衣 + 奶油口袋与抽绳
    ctx.fillStyle = '#2d8a5c';
    ctx.fillRect(-hw, -7.5, hw * 2, 14.5);
    ctx.fillStyle = '#43aa74';
    ctx.fillRect(-hw, -7.5, 4, 14.5);
    ctx.fillStyle = '#ecfdf5';
    ctx.fillRect(-5, 0.5, 10, 4.5);
    ctx.fillRect(-2.5, -6, 1.2, 4.5);
    ctx.fillRect(1.3, -6, 1.2, 4.5);
  } else if (outfit === 'outfit_cyber') {
    // 机能夹克 + 霓虹滚边
    ctx.fillStyle = '#2b285c';
    ctx.fillRect(-hw, -8, hw * 2, 15);
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(-hw, -6, 2.2, 12);
    ctx.fillRect(hw - 2.2, -6, 2.2, 12);
    ctx.fillStyle = '#f472b6';
    ctx.fillRect(-3.5, -3.5, 7, 2.2);
    ctx.fillStyle = '#a5f3fc';
    ctx.fillRect(-2, 1, 4, 1.5);
  } else if (outfit === 'outfit_tuxedo') {
    // 展厅礼服 + 白衬衫 + 金领结
    ctx.fillStyle = '#1b1d2b';
    ctx.fillRect(-hw, -8, hw * 2, 15);
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(-3.2, -8, 6.4, 10.5);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-3.4, -6, 6.8, 2.4);
    ctx.fillStyle = '#e8734a';
    ctx.fillRect(-1, -1.5, 2, 2);
  }
}

function drawHat(ctx: CanvasRenderingContext2D, hat: string, now: number, dir: TownDir): void {
  if (hat === 'hat_sprout') {
    const sway = Math.sin(now * 0.006) * 1.4;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(-1.8, -32.5, 3.6, 7);
    ctx.fillStyle = '#228b3b';
    ctx.fillRect(-1, -31.5, 2, 6);
    // 左叶
    ctx.fillStyle = OUTLINE;
    roundRectPath(ctx, -7.5 + sway, -35, 7, 4.6, 2);
    ctx.fill();
    ctx.fillStyle = '#65c452';
    roundRectPath(ctx, -6.5 + sway, -34, 5, 2.6, 1);
    ctx.fill();
    // 右叶
    ctx.fillStyle = OUTLINE;
    roundRectPath(ctx, 0.5 + sway, -36, 7, 4.6, 2);
    ctx.fill();
    ctx.fillStyle = '#8ee06b';
    roundRectPath(ctx, 1.5 + sway, -35, 5, 2.6, 1);
    ctx.fill();
  } else if (hat === 'hat_beret') {
    // 经典星露谷画家斜戴红贝雷
    ctx.fillStyle = '#c83028';
    roundRectPath(ctx, -11.5, -31.5, 23, 8.2, 4.5);
    ctx.fill();
    ctx.fillStyle = '#ee5d4d';
    roundRectPath(ctx, -9, -30.5, 12, 3, 2);
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, -11.5, -31.5, 23, 8.2, 4.5);
    ctx.stroke();
    ctx.fillStyle = '#7f1d1d';
    ctx.fillRect(-2, -33.5, 4, 2.6);
  } else if (hat === 'hat_cat_ears') {
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.moveTo(side * 9.5, -24);
      ctx.lineTo(side * 6.5, -34.5);
      ctx.lineTo(side * 2, -25);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#fce7f3';
      ctx.beginPath();
      ctx.moveTo(side * 7.5, -25.5);
      ctx.lineTo(side * 6.2, -31.2);
      ctx.lineTo(side * 3.8, -26);
      ctx.closePath();
      ctx.fill();
    }
  } else if (hat === 'hat_visor') {
    if (dir === 'up') {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-9.5, -19.5, 19, 3.2);
    } else {
      ctx.fillStyle = '#0284c7';
      roundRectPath(ctx, -9.5, -19.5, 19, 5.4, 2.2);
      ctx.fill();
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(-7.5, -18.3, 6.5, 2);
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.3;
      roundRectPath(ctx, -9.5, -19.5, 19, 5.4, 2.2);
      ctx.stroke();
    }
  } else if (hat === 'hat_crown') {
    ctx.fillStyle = '#f5b82e';
    ctx.beginPath();
    ctx.moveTo(-8.5, -25);
    ctx.lineTo(-8.5, -34.5);
    ctx.lineTo(-3.2, -29.5);
    ctx.lineTo(0, -35.5);
    ctx.lineTo(3.2, -29.5);
    ctx.lineTo(8.5, -34.5);
    ctx.lineTo(8.5, -25);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(-6.5, -28.5, 13, 2);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-1.6, -28.6, 3.2, 2.6);
  }
}

interface DepthItem {
  baseY: number;
  draw: () => void;
}

export class TownRenderer {
  private readonly sprites = new TownSpriteBank();
  private bgCanvas: HTMLCanvasElement | null = null;
  private bgTheme: 'dark' | 'light' | null = null;
  private bgTileVersion = -1;
  private readonly imageCache = new Map<
    string,
    { img: HTMLImageElement; loaded: boolean; failed: boolean }
  >();

  dispose(): void {
    this.bgCanvas = null;
    this.bgTheme = null;
    this.bgTileVersion = -1;
    this.imageCache.clear();
    this.sprites.dispose();
  }

  render(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
    this.ensureBackground(frame.theme);
    const { camX, camY, viewW, viewH, now, theme } = frame;
    const isNight = theme === 'dark';

    // 1. 视口裁剪绘制离屏静态星露谷地表（60fps 零卡顿）
    if (this.bgCanvas) {
      const sx = Math.max(0, Math.floor(camX));
      const sy = Math.max(0, Math.floor(camY));
      const sw = Math.min(TOWN_W - sx, Math.ceil(viewW + 2));
      const sh = Math.min(TOWN_H - sy, Math.ceil(viewH + 2));
      const dx = sx - camX;
      const dy = sy - camY;
      ctx.fillStyle = isNight ? '#111b31' : '#7eb652';
      ctx.fillRect(0, 0, viewW, viewH);
      if (sw > 0 && sh > 0) {
        ctx.drawImage(this.bgCanvas, sx, sy, sw, sh, dx, dy, sw, sh);
      }
    }

    ctx.save();
    ctx.translate(-camX, -camY);

    // 2. 动态池塘水面与地面互动光圈（始终在实体脚下）
    this.drawPondAnim(ctx, now, isNight);
    this.drawInteractiveGrounds(ctx, frame);

    // 3. 点击寻路目标涟漪
    if (frame.walkTarget && frame.walkTarget.until > now) {
      const t = 1 - (frame.walkTarget.until - now) / 900;
      const r = 8 + Math.max(0, t) * 18;
      ctx.strokeStyle = isNight ? 'rgba(253, 224, 71, 0.78)' : 'rgba(232, 115, 74, 0.85)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(frame.walkTarget.x, frame.walkTarget.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = isNight ? 'rgba(253, 224, 71, 0.22)' : 'rgba(232, 115, 74, 0.20)';
      ctx.beginPath();
      ctx.arc(frame.walkTarget.x, frame.walkTarget.y, r * 0.52, 0, Math.PI * 2);
      ctx.fill();
    }

    const inView = (x: number, y: number, w: number, h: number, margin = 180): boolean =>
      x + w >= camX - margin &&
      x <= camX + viewW + margin &&
      y + h >= camY - margin &&
      y <= camY + viewH + margin;

    // 4. 全场景实体精确 Y-Sorting 纵深遮挡（建筑 / 喷泉 / 树木 / 灌木 / 亭摊 / 路灯 / 街景 / 广告牌 / 角色）
    const items: DepthItem[] = [];

    for (const b of BUILDINGS) {
      if (!inView(b.x - 40, b.y - 140, b.w + 80, b.h + 170)) continue;
      items.push({
        baseY: b.y + b.h,
        draw: () => this.drawBuilding(ctx, b, isNight),
      });
    }

    // 中心广场喷泉纳入 Y-Sorting，角色可走到喷泉后方自然遮挡
    if (inView(FOUNTAIN.x - 30, FOUNTAIN.y - 40, FOUNTAIN.w + 60, FOUNTAIN.h + 60)) {
      items.push({
        baseY: FOUNTAIN.y + FOUNTAIN.h - 14,
        draw: () => this.drawFountain(ctx, now, isNight),
      });
    }

    for (const tree of TREES) {
      if (!inView(tree.x - tree.r * 3, tree.y - tree.r * 5, tree.r * 6, tree.r * 7)) continue;
      items.push({
        baseY: tree.y + tree.r * 0.72,
        draw: () => this.drawTree(ctx, tree, isNight),
      });
    }

    for (const bush of BUSHES) {
      if (!inView(bush.x - bush.r * 2, bush.y - bush.r * 2, bush.r * 4, bush.r * 4)) continue;
      items.push({
        baseY: bush.y + bush.r * 0.45,
        draw: () => this.drawBush(ctx, bush, isNight),
      });
    }

    for (const lamp of STREETLIGHTS) {
      if (!inView(lamp.x - 30, lamp.y - 90, 60, 110)) continue;
      items.push({
        baseY: lamp.y,
        draw: () => this.drawStreetlight(ctx, lamp, isNight),
      });
    }

    for (const prop of STREET_PROPS) {
      if (!inView(prop.x - 70, prop.y - 90, 140, 110)) continue;
      items.push({
        baseY: prop.y + 2,
        draw: () => this.drawStreetProp(ctx, prop, isNight),
      });
    }

    for (const spot of INTERACTIVE_SPOTS) {
      if (spot.kind === 'portal') continue;
      if (!inView(spot.x - 70, spot.y - 130, 140, 160)) continue;
      items.push({
        baseY: spot.y + 8,
        draw: () => this.drawSpotKiosk(ctx, spot, now, isNight),
      });
    }

    for (const slot of frame.slots) {
      if (!inView(slot.x - 20, slot.y - 30, slot.w + 40, slot.h + 50, 80)) continue;
      items.push({
        baseY: slot.y + slot.h + 14,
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

    // 5. 星露谷日景花瓣微尘 / 夜景暖光晕与萤火虫氛围层
    if (isNight) {
      this.drawNightAtmosphere(ctx, frame);
    } else {
      this.drawDayAtmosphere(ctx, camX, camY, viewW, viewH, now);
    }

    // 6. 地标指引标签置于柔和氛围之上，始终清晰可读
    this.drawSpotLabels(ctx, frame);

    // 7. 飘字特效（金币奖励）
    for (const fl of frame.coinFloats) {
      const p = (now - fl.startedAt) / Math.max(1, fl.expiresAt - fl.startedAt);
      if (p < 0 || p > 1) continue;
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = OUTLINE;
      ctx.fillText(fl.text, fl.x + 1, fl.y - p * 42 + 1);
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.text, fl.x, fl.y - p * 42);
      ctx.restore();
    }

    ctx.restore();
  }

  private ensureBackground(theme: 'dark' | 'light'): void {
    const tileVer = this.sprites.getTileVersion();
    if (this.bgCanvas && this.bgTheme === theme && this.bgTileVersion === tileVer) return;
    if (!this.bgCanvas) {
      this.bgCanvas = document.createElement('canvas');
      this.bgCanvas.width = TOWN_W;
      this.bgCanvas.height = TOWN_H;
    }
    this.bgTheme = theme;
    this.bgTileVersion = tileVer;
    const ctx = this.bgCanvas.getContext('2d');
    if (!ctx) return;
    this.bakeStaticMap(ctx, theme === 'dark');
  }

  private fillWithTile(
    ctx: CanvasRenderingContext2D,
    tileKey: TownSpriteKey,
    fallbackColor: string,
    drawShape: () => void,
  ): void {
    const img = this.sprites.getDay(tileKey);
    ctx.save();
    drawShape();
    if (img) {
      const pat = ctx.createPattern(img, 'repeat');
      ctx.fillStyle = pat ?? fallbackColor;
    } else {
      ctx.fillStyle = fallbackColor;
    }
    ctx.fill();
    ctx.restore();
  }

  /** 静态星露谷地表烘焙：无缝像素平铺草地/鹅卵石广场/复古石板人行道/青石街区主路 + 池塘 + 花坛 + 栅栏 */
  private bakeStaticMap(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    // 1. 基底温暖像素草地（无缝平铺）
    this.fillWithTile(ctx, 'tileGrass', '#7eb652', () => {
      ctx.beginPath();
      ctx.rect(0, 0, TOWN_W, TOWN_H);
    });

    // 2. 西南公园草坪（更葱郁的绿意与自然木石镶边）
    this.fillWithTile(ctx, 'tileGrass', '#74ae49', () => {
      roundRectPath(
        ctx,
        GROUND.park.x,
        GROUND.park.y,
        GROUND.park.w,
        GROUND.park.h,
        GROUND.park.radius,
      );
    });
    ctx.save();
    roundRectPath(
      ctx,
      GROUND.park.x,
      GROUND.park.y,
      GROUND.park.w,
      GROUND.park.h,
      GROUND.park.radius,
    );
    ctx.fillStyle = 'rgba(46, 114, 42, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(72, 116, 48, 0.45)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    // 3. 东南游戏街区暖石铺装（与红砖紫顶游戏厅呼应）
    this.fillWithTile(ctx, 'tilePlaza', '#cbbba6', () => {
      roundRectPath(
        ctx,
        GROUND.arcade.x,
        GROUND.arcade.y,
        GROUND.arcade.w,
        GROUND.arcade.h,
        GROUND.arcade.radius,
      );
    });
    ctx.save();
    roundRectPath(
      ctx,
      GROUND.arcade.x,
      GROUND.arcade.y,
      GROUND.arcade.w,
      GROUND.arcade.h,
      GROUND.arcade.radius,
    );
    ctx.fillStyle = 'rgba(116, 92, 134, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(116, 86, 128, 0.44)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    // 4. 北区广场鹅卵石铺装（美术馆 / 潮品店 / 霓虹画室前）
    this.fillWithTile(ctx, 'tilePlaza', '#dfd0b2', () => {
      roundRectPath(
        ctx,
        GROUND.northPlaza.x,
        GROUND.northPlaza.y,
        GROUND.northPlaza.w,
        GROUND.northPlaza.h,
        GROUND.northPlaza.radius,
      );
    });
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
    // 广场前绿化镶边带（星露谷小镇绿植花带）
    ctx.fillStyle = 'rgba(92, 148, 62, 0.42)';
    ctx.fillRect(GROUND.northPlaza.x + 24, 562, GROUND.northPlaza.w - 48, 30);
    ctx.strokeStyle = 'rgba(154, 125, 86, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(GROUND.northPlaza.x + 24, 562, GROUND.northPlaza.w - 48, 30);
    ctx.restore();
    // 暖石路缘框
    ctx.strokeStyle = '#9e8462';
    ctx.lineWidth = 3;
    roundRectPath(
      ctx,
      GROUND.northPlaza.x,
      GROUND.northPlaza.y,
      GROUND.northPlaza.w,
      GROUND.northPlaza.h,
      GROUND.northPlaza.radius,
    );
    ctx.stroke();

    // 5. 商业大道与中轴大道：复古石板人行道 + 青石砖铺主路 + 路缘石
    this.paintRoadsAndSidewalks(ctx);

    // 6. 中心艺术广场（暖米鹅卵石拼花 + 镶嵌陶红砖菱形框）
    this.paintCentralPlaza(ctx);

    // 7. 斑马线（柔和暖白石条）、公园踏步小径、生态池塘、花坛、分区地面铭文、木栅栏绿篱边界
    this.paintCrosswalks(ctx);
    this.paintParkPath(ctx);
    this.paintParkPond(ctx);
    this.paintFlowerBeds(ctx);
    this.paintDistrictLabels(ctx);
    this.paintBoundary(ctx);

    // 8. 夜景模式：在丰富像素地表上叠一层温柔的星露谷深蓝月色幕布（保留全部砖石草叶纹理，拒绝死黑）
    if (isNight) {
      ctx.fillStyle = 'rgba(14, 24, 56, 0.56)';
      ctx.fillRect(0, 0, TOWN_W, TOWN_H);
      // 柔和的暗角压边，烘托温馨小镇夜晚氛围
      const vig = ctx.createRadialGradient(
        TOWN_W / 2,
        TOWN_H / 2,
        TOWN_H * 0.28,
        TOWN_W / 2,
        TOWN_H / 2,
        TOWN_W * 0.62,
      );
      vig.addColorStop(0, 'rgba(14, 22, 48, 0)');
      vig.addColorStop(1, 'rgba(8, 12, 30, 0.28)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, TOWN_W, TOWN_H);
    }
  }

  private paintRoadsAndSidewalks(ctx: CanvasRenderingContext2D): void {
    const { sidewalk: avSw, road: avRd } = AVENUE;
    const { sidewalk: axSw, road: axRd } = AXIS;
    const avenueTop = avSw.y;
    const avenueBottom = avSw.y + avSw.h;

    // 东西人行道（暖砖）
    this.fillWithTile(ctx, 'tileSidewalk', '#d4bfa0', () => {
      ctx.beginPath();
      ctx.rect(avSw.x, avSw.y, avSw.w, avSw.h);
    });
    // 南北人行道（暖砖）
    this.fillWithTile(ctx, 'tileSidewalk', '#d4bfa0', () => {
      ctx.beginPath();
      ctx.rect(axSw.x, axSw.y, axSw.w, avenueTop - axSw.y);
      ctx.rect(axSw.x, avenueBottom, axSw.w, axSw.y + axSw.h - avenueBottom);
    });

    // 人行道外草边柔和暖石镶边
    ctx.strokeStyle = 'rgba(116, 92, 64, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(avSw.x, avSw.y, avSw.w, avSw.h);
    ctx.strokeRect(axSw.x, axSw.y, axSw.w, axSw.h);

    // 东西主路 & 南北主路（暖灰石砖）
    this.fillWithTile(ctx, 'tileRoad', '#7c7e85', () => {
      ctx.beginPath();
      ctx.rect(avRd.x, avRd.y, avRd.w, avRd.h);
    });
    this.fillWithTile(ctx, 'tileRoad', '#7c7e85', () => {
      ctx.beginPath();
      ctx.rect(axRd.x, axRd.y, axRd.w, axRd.h);
    });

    // 东西路缘石（上高光 + 下投影）
    ctx.fillStyle = '#e8dac2';
    ctx.fillRect(avSw.x, avRd.y - 5, avSw.w, 5);
    ctx.fillStyle = 'rgba(47, 28, 22, 0.32)';
    ctx.fillRect(avSw.x, avRd.y, avSw.w, 3);
    ctx.fillStyle = '#e8dac2';
    ctx.fillRect(avSw.x, avRd.y + avRd.h, avSw.w, 4);
    ctx.fillStyle = 'rgba(47, 28, 22, 0.25)';
    ctx.fillRect(avSw.x, avRd.y + avRd.h + 4, avSw.w, 3);

    // 南北路缘石
    ctx.fillStyle = '#e8dac2';
    ctx.fillRect(axRd.x - 4, axSw.y, 4, avenueTop - axSw.y);
    ctx.fillRect(axRd.x + axRd.w, axSw.y, 4, avenueTop - axSw.y);
    ctx.fillRect(axRd.x - 4, avenueBottom, 4, axSw.y + axSw.h - avenueBottom);
    ctx.fillRect(axRd.x + axRd.w, avenueBottom, 4, axSw.y + axSw.h - avenueBottom);

    // 柔和复古奶白道路中线与边线
    ctx.fillStyle = 'rgba(248, 240, 222, 0.42)';
    ctx.fillRect(avRd.x, avRd.y + 7, avRd.w, 2);
    ctx.fillRect(avRd.x, avRd.y + avRd.h - 9, avRd.w, 2);
    ctx.fillRect(axRd.x + 7, axRd.y, 2, axRd.h);
    ctx.fillRect(axRd.x + axRd.w - 9, axRd.y, 2, axRd.h);

    ctx.strokeStyle = 'rgba(255, 246, 220, 0.62)';
    ctx.lineWidth = 3;
    ctx.setLineDash([24, 20]);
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
  }

  private paintCentralPlaza(ctx: CanvasRenderingContext2D): void {
    const area = GROUND.centralPlaza;
    this.fillWithTile(ctx, 'tilePlaza', '#e5d8bc', () => {
      roundRectPath(ctx, area.x, area.y, area.w, area.h, area.radius);
    });

    ctx.save();
    roundRectPath(ctx, area.x, area.y, area.w, area.h, area.radius);
    ctx.clip();

    // 喷泉周围的手工陶土石砖镶嵌菱形拼花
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
    ctx.strokeStyle = 'rgba(182, 116, 72, 0.34)';
    ctx.lineWidth = 8;
    diamond(246, 198);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 248, 232, 0.50)';
    ctx.lineWidth = 2;
    diamond(230, 184);
    ctx.stroke();

    // 菱形四角陶砖镶嵌块
    ctx.fillStyle = 'rgba(176, 108, 64, 0.45)';
    for (const [tx, ty] of [
      [cx, cy - 198],
      [cx + 246, cy],
      [cx, cy + 198],
      [cx - 246, cy],
    ]) {
      ctx.fillRect(tx - 6, ty - 6, 12, 12);
    }
    ctx.restore();

    // 双层暖石广场镶边
    ctx.strokeStyle = '#9a7e5a';
    ctx.lineWidth = 5;
    roundRectPath(ctx, area.x, area.y, area.w, area.h, area.radius);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 248, 234, 0.55)';
    ctx.lineWidth = 2;
    roundRectPath(ctx, area.x + 7, area.y + 7, area.w - 14, area.h - 14, area.radius - 5);
    ctx.stroke();
  }

  private paintCrosswalks(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = 'rgba(248, 240, 224, 0.72)';
    for (let i = 0; i < 6; i += 1) {
      ctx.fillRect(918, 846 + i * 22, 32, 10);
      ctx.fillRect(1650, 846 + i * 22, 32, 10);
      ctx.fillRect(1222 + i * 26, 634, 12, 30);
      ctx.fillRect(1222 + i * 26, 1148, 12, 30);
    }
  }

  private paintParkPath(ctx: CanvasRenderingContext2D): void {
    const path = GROUND.parkPath;
    // 暖沙土小径
    ctx.fillStyle = '#d4bd94';
    roundRectPath(ctx, path.x, path.y, path.w, path.h, path.radius);
    ctx.fill();
    ctx.strokeStyle = '#9e825a';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 温馨手工踏步青石板
    for (let y = path.y + 18; y < path.y + path.h - 20; y += 34) {
      const inset = 8 + ((y / 34) % 3) * 2;
      ctx.fillStyle = '#ede2c8';
      roundRectPath(ctx, path.x + inset, y, path.w - inset * 2, 22, 7);
      ctx.fill();
      ctx.strokeStyle = '#9a8262';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 252, 242, 0.65)';
      ctx.fillRect(path.x + inset + 5, y + 3, path.w - inset * 2 - 10, 3);
    }
  }

  private paintParkPond(ctx: CanvasRenderingContext2D): void {
    const p = PARK_POND;
    // 暖沙土与鹅卵石岸线
    ctx.fillStyle = '#d6c198';
    roundRectPath(ctx, p.x - 12, p.y - 12, p.w + 24, p.h + 24, 48);
    ctx.fill();
    ctx.strokeStyle = '#8b6f4a';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // 池岸石影与清澈星露谷蓝绿水面
    ctx.fillStyle = '#2d7998';
    roundRectPath(ctx, p.x, p.y, p.w, p.h, 36);
    ctx.fill();
    ctx.fillStyle = '#47a3c2';
    roundRectPath(ctx, p.x + 6, p.y + 7, p.w - 12, p.h - 14, 30);
    ctx.fill();
    ctx.fillStyle = 'rgba(182, 240, 252, 0.35)';
    roundRectPath(ctx, p.x + 22, p.y + 18, p.w - 44, p.h * 0.4, 24);
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    roundRectPath(ctx, p.x, p.y, p.w, p.h, 36);
    ctx.stroke();

    // 岸边圆润鹅卵石
    const rnd = mulberry32(7431);
    for (let i = 0; i < 18; i += 1) {
      const side = i % 4;
      let x = p.x;
      let y = p.y;
      if (side === 0) {
        x = p.x + 24 + rnd() * (p.w - 48);
        y = p.y - 7;
      } else if (side === 1) {
        x = p.x + 24 + rnd() * (p.w - 48);
        y = p.y + p.h + 1;
      } else if (side === 2) {
        x = p.x - 7;
        y = p.y + 22 + rnd() * (p.h - 44);
      } else {
        x = p.x + p.w + 1;
        y = p.y + 22 + rnd() * (p.h - 44);
      }
      const rx = 7 + rnd() * 5;
      const ry = 4.5 + rnd() * 3;
      ctx.fillStyle = '#b4a38a';
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#e6dac4';
      ctx.beginPath();
      ctx.ellipse(x - 1.5, y - 1.5, rx * 0.55, ry * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 岸边芦苇与香蒲
    for (let i = 0; i < 10; i += 1) {
      const x = p.x + 26 + rnd() * (p.w - 52);
      const y = p.y + 18 + rnd() * (p.h - 36);
      ctx.strokeStyle = '#38763d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y + 10);
      ctx.lineTo(x + 2, y - 10);
      ctx.stroke();
      ctx.fillStyle = '#8b542b';
      ctx.fillRect(x + 0.5, y - 12, 3.5, 7);
    }
  }

  private paintFlowerBeds(ctx: CanvasRenderingContext2D): void {
    const sprite = this.sprites.getDay('flowerbed');
    for (const bed of FLOWER_BEDS) {
      // 柔和地面投影
      ctx.fillStyle = 'rgba(47, 28, 22, 0.18)';
      roundRectPath(ctx, bed.x + 4, bed.y + 6, bed.w, bed.h, 10);
      ctx.fill();

      if (sprite) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, bed.x - 2, bed.y - 2, bed.w + 4, bed.h + 4);
        ctx.restore();
      } else {
        ctx.fillStyle = '#9a7954';
        roundRectPath(ctx, bed.x, bed.y, bed.w, bed.h, 8);
        ctx.fill();
        ctx.fillStyle = '#5e3c24';
        roundRectPath(ctx, bed.x + 6, bed.y + 6, bed.w - 12, bed.h - 12, 5);
        ctx.fill();
      }
    }
  }

  private paintDistrictLabels(ctx: CanvasRenderingContext2D): void {
    ctx.font = '700 12.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(72, 50, 32, 0.34)';
    for (const label of DISTRICT_LABELS) {
      ctx.fillText(label.text, label.x, label.y);
    }
  }

  private paintBoundary(ctx: CanvasRenderingContext2D): void {
    // 浓郁星露谷绿篱 + 暖橡木围栏边界
    ctx.strokeStyle = 'rgba(56, 108, 44, 0.72)';
    ctx.lineWidth = 14;
    ctx.strokeRect(27, 27, TOWN_W - 54, TOWN_H - 54);
    ctx.strokeStyle = 'rgba(138, 194, 86, 0.55)';
    ctx.lineWidth = 4;
    ctx.strokeRect(27, 27, TOWN_W - 54, TOWN_H - 54);

    // 橡木围栏横杆与立柱
    ctx.strokeStyle = '#7c4c29';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, TOWN_W - 36, TOWN_H - 36);
    ctx.strokeStyle = '#b87a42';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(17, 17, TOWN_W - 34, TOWN_H - 34);

    for (let x = 18; x <= TOWN_W - 18; x += 64) {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(x - 4, 11, 8, 16);
      ctx.fillRect(x - 4, TOWN_H - 27, 8, 16);
      ctx.fillStyle = '#a86b38';
      ctx.fillRect(x - 3, 12, 6, 14);
      ctx.fillRect(x - 3, TOWN_H - 26, 6, 14);
    }
    for (let y = 18; y <= TOWN_H - 18; y += 64) {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(11, y - 4, 16, 8);
      ctx.fillRect(TOWN_W - 27, y - 4, 16, 8);
      ctx.fillStyle = '#a86b38';
      ctx.fillRect(12, y - 3, 14, 6);
      ctx.fillRect(TOWN_W - 26, y - 3, 14, 6);
    }
  }

  /** 绘制 5 座星露谷风主建筑精灵 + 柔和投影 + 清晰木质中文门牌 */
  private drawBuilding(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    isNight: boolean,
  ): void {
    const spec = BUILDING_SPECS[b.id];
    const sprite = spec ? this.sprites.get(spec.spriteKey, isNight) : null;

    if (sprite && spec) {
      const natW = sprite instanceof HTMLImageElement ? sprite.naturalWidth : sprite.width;
      const natH = sprite instanceof HTMLImageElement ? sprite.naturalHeight : sprite.height;
      const drawW = spec.drawW;
      const rawH = Math.round((natH / Math.max(1, natW)) * drawW);
      const drawH = spec.maxH ? Math.min(rawH, spec.maxH) : rawH;
      const drawX = Math.round(b.x + (b.w - drawW) / 2 + spec.offsetX);
      const drawY = Math.round(b.y + b.h + spec.bottomPad - drawH);

      // 右下柔和定向地面投影（模拟左上暖阳）
      ctx.save();
      ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.36)' : 'rgba(47, 28, 22, 0.22)';
      roundRectPath(
        ctx,
        b.x + 12,
        b.y + b.h - Math.min(82, b.h * 0.42),
        b.w + 8,
        Math.min(92, b.h * 0.46),
        16,
      );
      ctx.fill();
      ctx.restore();

      // 精灵主体（底边紧贴碰撞地基 b.y + b.h，屋顶自然向上超出以实现屋后 Y-Sorting 遮挡）
      ctx.drawImage(sprite, drawX, drawY, drawW, drawH);

      // 夜景窗户与门廊暖金内发光（直接叠在建筑精灵上）
      if (isNight) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (const light of spec.nightLights) {
          const lx = drawX + drawW * light.nx;
          const ly = drawY + drawH * light.ny;
          const grad = ctx.createRadialGradient(lx, ly, 4, lx, ly, light.r);
          grad.addColorStop(0, light.color ?? 'rgba(255, 214, 112, 0.52)');
          grad.addColorStop(0.55, 'rgba(251, 176, 64, 0.18)');
          grad.addColorStop(1, 'rgba(251, 176, 64, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(lx, ly, light.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 清晰统一的星露谷木质中文招牌（置于屋顶上方或门楼上方，绝不遮挡建筑立面）
      this.drawWoodenBuildingPlaque(
        ctx,
        b,
        drawX + drawW / 2,
        drawY + spec.plaqueOffsetY,
        isNight,
      );
      return;
    }

    // 精灵加载前的安全极简木屋占位（瞬态零闪烁）
    ctx.fillStyle = isNight ? '#2c2940' : '#d6c3a4';
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.stroke();
    this.drawWoodenBuildingPlaque(ctx, b, b.x + b.w / 2, b.y + 18, isNight);
  }

  /** 星露谷风木质镶金中文店招：清晰可读，不破坏手绘精灵画面 */
  private drawWoodenBuildingPlaque(
    ctx: CanvasRenderingContext2D,
    b: BuildingDef,
    cx: number,
    topY: number,
    isNight: boolean,
  ): void {
    ctx.save();
    ctx.font = 'bold 14.5px system-ui, sans-serif';
    const titleW = ctx.measureText(b.name).width;
    ctx.font = '600 10px system-ui, sans-serif';
    const subW = ctx.measureText(b.subtitle).width;
    const pw = Math.max(146, Math.min(228, Math.max(titleW, subW) + 34));
    const ph = 38;
    const px = Math.round(cx - pw / 2);
    const py = Math.round(topY - ph / 2);

    // 阴影
    ctx.fillStyle = 'rgba(24, 14, 10, 0.34)';
    roundRectPath(ctx, px + 2, py + 3, pw, ph, 7);
    ctx.fill();

    // 深橡木底板
    ctx.fillStyle = isNight ? '#342016' : '#57331d';
    roundRectPath(ctx, px, py, pw, ph, 7);
    ctx.fill();
    // 顶部暖木高光条
    ctx.fillStyle = isNight ? '#4a2e1f' : '#744528';
    roundRectPath(ctx, px + 3, py + 3, pw - 6, ph - 6, 5);
    ctx.fill();
    // 外描边与金边
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    roundRectPath(ctx, px, py, pw, ph, 7);
    ctx.stroke();
    ctx.strokeStyle = isNight ? '#e8b862' : '#d8a24e';
    ctx.lineWidth = 1.2;
    roundRectPath(ctx, px + 2.5, py + 2.5, pw - 5, ph - 5, 5);
    ctx.stroke();

    // 四角小铜钉
    ctx.fillStyle = '#fde68a';
    for (const [nx, ny] of [
      [px + 6, py + 6],
      [px + pw - 8, py + 6],
      [px + 6, py + ph - 8],
      [px + pw - 8, py + ph - 8],
    ]) {
      ctx.fillRect(nx, ny, 2.2, 2.2);
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff9ec';
    ctx.font = 'bold 14.5px system-ui, sans-serif';
    ctx.fillText(truncatedText(ctx, b.name, pw - 22), cx, py + 19);

    ctx.fillStyle = isNight ? '#fde68a' : '#f7d58b';
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillText(truncatedText(ctx, b.subtitle, pw - 22), cx, py + 32.5);
    ctx.restore();
  }

  /** 中心广场石砌雕花喷泉精灵 + 动态晶莹水柱与涟漪 */
  private drawFountain(ctx: CanvasRenderingContext2D, now: number, isNight: boolean): void {
    const f = FOUNTAIN;
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;

    // 柔和石基阴影
    ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.36)' : 'rgba(47, 28, 22, 0.22)';
    ctx.beginPath();
    ctx.ellipse(cx + 5, cy + 28, f.w * 0.54, f.h * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();

    const sprite = this.sprites.get('landmarkFountain', isNight);
    if (sprite) {
      const drawW = 148;
      const drawH = 132;
      ctx.drawImage(sprite, Math.round(cx - drawW / 2), Math.round(f.y + f.h - drawH + 8), drawW, drawH);
    } else {
      ctx.fillStyle = isNight ? '#3d4a5e' : '#cfc1a7';
      ctx.beginPath();
      ctx.ellipse(cx, cy, f.w / 2, f.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 动态水花与像素涟漪（叠在喷泉水面与顶碗上方）
    const water = isNight ? '#bae6fd' : '#ffffff';
    const waterSoft = isNight ? 'rgba(186, 230, 253, 0.55)' : 'rgba(255, 255, 255, 0.80)';
    const jet = isNight ? '#7dd3fc' : '#d8f6ff';

    for (let ring = 0; ring < 2; ring += 1) {
      const t = (now * 0.00055 + ring * 0.5) % 1;
      const rx = 18 + t * 32;
      const ry = 8 + t * 15;
      ctx.fillStyle =
        ring === 0 ? waterSoft : isNight ? 'rgba(125, 211, 252, 0.30)' : 'rgba(255, 255, 255, 0.44)';
      for (let i = 0; i < 22; i += 1) {
        if ((i + ring) % 3 === 0) continue;
        const angle = (i / 22) * Math.PI * 2;
        ctx.fillRect(cx + Math.cos(angle) * rx - 1.5, cy + 2 + Math.sin(angle) * ry - 1, 3, 2);
      }
    }

    // 顶部喷口晶莹小水柱与散落水珠
    const spoutY = f.y + f.h - 116;
    const colH = 22 + Math.sin(now * 0.0055) * 6;
    for (let i = 0; i < colH; i += 3) {
      const wob = Math.sin(now * 0.011 + i * 0.45) * (i / colH) * 2.2;
      ctx.fillStyle = i > colH - 7 ? water : jet;
      ctx.fillRect(cx - 2.5 + wob, spoutY - i, 5, 3);
    }
    const topY = spoutY - colH;
    ctx.fillStyle = water;
    for (let i = 0; i < 7; i += 1) {
      const ph = (now * 0.0012 + i * 0.17) % 1;
      const ang = i * 1.4;
      const px = cx + Math.cos(ang) * (7 + ph * 20);
      const py = topY + ph * ph * 56;
      ctx.fillRect(px - 1, py - 1, 2.5, 2.5);
    }
  }

  /** 4 种星露谷大树精灵（橡树 / 金黄枫树 / 樱花树 / 常青松树） */
  private drawTree(ctx: CanvasRenderingContext2D, tree: TreeDef, isNight: boolean): void {
    const key: TownSpriteKey =
      tree.variant === 'pine'
        ? 'treePine'
        : tree.variant === 'blossom'
          ? 'treeBlossom'
          : tree.variant === 'maple'
            ? 'treeMaple'
            : 'treeOak';

    // 地面斑驳树影
    ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.34)' : 'rgba(47, 28, 22, 0.20)';
    ctx.beginPath();
    ctx.ellipse(tree.x + 5, tree.y + tree.r * 0.72, tree.r * 1.45, tree.r * 0.56, 0, 0, Math.PI * 2);
    ctx.fill();

    const sprite = this.sprites.get(key, isNight);
    if (sprite) {
      const natW = sprite instanceof HTMLImageElement ? sprite.naturalWidth : sprite.width;
      const natH = sprite instanceof HTMLImageElement ? sprite.naturalHeight : sprite.height;
      const mult = tree.variant === 'pine' ? 4.3 : 5.0;
      const drawW = Math.round(tree.r * mult);
      const drawH = Math.round((natH / Math.max(1, natW)) * drawW);
      const drawX = Math.round(tree.x - drawW / 2);
      const drawY = Math.round(tree.y + tree.r * 0.86 - drawH);
      ctx.drawImage(sprite, drawX, drawY, drawW, drawH);
      return;
    }

    // 加载瞬态占位
    ctx.fillStyle = isNight ? '#1f4a34' : '#4e9642';
    ctx.beginPath();
    ctx.arc(tree.x, tree.y - 10, tree.r, 0, Math.PI * 2);
    ctx.fill();
  }

  /** 星露谷开花与绿叶灌木精灵 */
  private drawBush(
    ctx: CanvasRenderingContext2D,
    bush: { x: number; y: number; r: number },
    isNight: boolean,
  ): void {
    const key: TownSpriteKey = (bush.x + bush.y) % 2 === 0 ? 'bushFlowers' : 'bushGreen';
    ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.28)' : 'rgba(47, 28, 22, 0.16)';
    ctx.beginPath();
    ctx.ellipse(bush.x + 2, bush.y + bush.r * 0.45, bush.r * 1.3, bush.r * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    const sprite = this.sprites.get(key, isNight);
    if (sprite) {
      const drawW = Math.round(bush.r * 3.1);
      const drawH = Math.round(drawW * 0.72);
      ctx.drawImage(
        sprite,
        Math.round(bush.x - drawW / 2),
        Math.round(bush.y + bush.r * 0.55 - drawH),
        drawW,
        drawH,
      );
    }
  }

  /** 复古铁艺暖光路灯精灵（支持 Y-Sorting） */
  private drawStreetlight(
    ctx: CanvasRenderingContext2D,
    lamp: { x: number; y: number },
    isNight: boolean,
  ): void {
    ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.30)' : 'rgba(47, 28, 22, 0.18)';
    ctx.beginPath();
    ctx.ellipse(lamp.x + 3, lamp.y + 1, 11, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();

    const sprite = this.sprites.get('propLamp', isNight);
    if (sprite) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, Math.round(lamp.x - 10), Math.round(lamp.y - 60), 20, 62);
      ctx.restore();
      if (isNight) {
        // 灯头亮暖光核心
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(lamp.x - 3.5, lamp.y - 52, 7, 7.5);
      }
      return;
    }

    ctx.fillStyle = '#3b4454';
    ctx.fillRect(lamp.x - 2, lamp.y - 42, 4, 42);
    ctx.fillStyle = '#fde047';
    ctx.fillRect(lamp.x - 5, lamp.y - 50, 10, 8);
  }

  /** 街景小道具（长椅 / 花箱 / 咖啡阳伞桌 / 路牌 / 木箱 / 室外街机等） */
  private drawStreetProp(
    ctx: CanvasRenderingContext2D,
    prop: StreetPropDef,
    isNight: boolean,
  ): void {
    const { x, y } = prop;
    const spriteMap: Partial<Record<StreetPropDef['kind'], { key: TownSpriteKey; w: number; h: number }>> = {
      bench: { key: 'propBench', w: 66, h: 37 },
      planter: { key: 'propPlanter', w: 42, h: 42 },
      cafe: { key: 'propCafeTable', w: 78, h: 80 },
      sign: { key: 'propSignpost', w: 42, h: 56 },
      crates: { key: 'propCrates', w: 50, h: 44 },
      cabinet: { key: 'propArcadeCab', w: 36, h: 60 },
    };

    const mapped = spriteMap[prop.kind];
    if (mapped) {
      ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.30)' : 'rgba(47, 28, 22, 0.18)';
      ctx.beginPath();
      ctx.ellipse(x + 3, y + 2, mapped.w * 0.44, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      const sprite = this.sprites.get(mapped.key, isNight);
      if (sprite) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, Math.round(x - mapped.w / 2), Math.round(y + 4 - mapped.h), mapped.w, mapped.h);
        ctx.restore();
        return;
      }
    }

    // 其余 3 处单个街角物件（消防栓 / 垃圾桶 / 饮品机）使用统一星露谷暖棕描边像素风格
    ctx.fillStyle = 'rgba(47, 28, 22, 0.20)';
    ctx.beginPath();
    ctx.ellipse(x + 2, y + 2, 16, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    if (prop.kind === 'hydrant') {
      ctx.fillStyle = isNight ? '#7c2d2d' : '#d6453a';
      roundRectPath(ctx, x - 7, y - 24, 14, 24, 3);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#9a3b3b' : '#ef6054';
      ctx.fillRect(x - 10, y - 16, 20, 5);
      ctx.strokeRect(x - 10, y - 16, 20, 5);
      ctx.fillRect(x - 5, y - 28, 10, 5);
      ctx.strokeRect(x - 5, y - 28, 10, 5);
    } else if (prop.kind === 'bin') {
      ctx.fillStyle = isNight ? '#284a3d' : '#437c5a';
      roundRectPath(ctx, x - 11, y - 28, 22, 28, 4);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#3a6655' : '#5ea076';
      ctx.fillRect(x - 13, y - 32, 26, 6);
      ctx.strokeRect(x - 13, y - 32, 26, 6);
    } else if (prop.kind === 'vending') {
      ctx.fillStyle = isNight ? '#2d3b54' : '#57708a';
      roundRectPath(ctx, x - 16, y - 50, 32, 50, 4);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#7dd3fc' : '#d6f1ff';
      ctx.fillRect(x - 11, y - 44, 22, 22);
      ctx.strokeRect(x - 11, y - 44, 22, 22);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(x - 11, y - 18, 22, 6);
      ctx.fillStyle = '#2f1c16';
      ctx.fillRect(x - 10, y - 9, 14, 5);
    }
  }

  private drawInteractiveGrounds(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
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
      ctx.fillStyle = hexAlpha(spot.color, isNear ? 0.28 : 0.12 * pulse);
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y + 5, isNear ? 34 : 26, isNear ? 15 : 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = spot.color;
      ctx.globalAlpha = isNear ? 0.95 : 0.50 * pulse;
      ctx.lineWidth = isNear ? 3 : 2;
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y + 5, isNear ? 28 : 21, isNear ? 12 : 9, 0, 0, Math.PI * 2);
      ctx.stroke();

      if (spot.kind === 'portal') {
        // 温暖石砌欢迎地垫
        ctx.globalAlpha = isNear ? 0.85 : 0.55;
        ctx.fillStyle = isNight ? '#3d2a20' : '#d6a468';
        ctx.beginPath();
        ctx.ellipse(spot.x, spot.y + 5, 20, 8.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /** 8 座星露谷风互动亭摊与打工点精灵 + 点歌台音符粒子 / 咖啡摊热气 */
  private drawSpotKiosk(
    ctx: CanvasRenderingContext2D,
    spot: InteractiveSpot,
    now: number,
    isNight: boolean,
  ): void {
    const { x, y } = spot;
    const spec = KIOSK_SPECS[spot.id];

    // 地面投影
    ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.34)' : 'rgba(47, 28, 22, 0.22)';
    ctx.beginPath();
    ctx.ellipse(x + 4, y + 6, (spec?.drawW ?? 72) * 0.48, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    const sprite = spec ? this.sprites.get(spec.spriteKey, isNight) : null;
    if (sprite && spec) {
      const natW = sprite instanceof HTMLImageElement ? sprite.naturalWidth : sprite.width;
      const natH = sprite instanceof HTMLImageElement ? sprite.naturalHeight : sprite.height;
      const drawW = spec.drawW;
      const drawH = Math.round((natH / Math.max(1, natW)) * drawW);
      const drawX = Math.round(x - drawW / 2);
      const drawY = Math.round(y + 10 - drawH);
      ctx.drawImage(sprite, drawX, drawY, drawW, drawH);

      // 点歌台漂浮彩色音符粒子
      if (spot.kind === 'jukebox') {
        const glyphs = ['♪', '♫', '♪'];
        const colors = ['#f472b6', '#fde047', '#38bdf8'];
        ctx.save();
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        for (let i = 0; i < 3; i += 1) {
          const p = (now * 0.00055 + i * 0.33) % 1;
          const nx = x + Math.sin(now * 0.003 + i * 2.1) * 18 + (i - 1) * 12;
          const ny = drawY + 26 - p * 44;
          ctx.globalAlpha = p < 0.2 ? p * 5 : 1 - p;
          ctx.fillStyle = OUTLINE;
          ctx.fillText(glyphs[i], nx + 1, ny + 1);
          ctx.fillStyle = colors[i];
          ctx.fillText(glyphs[i], nx, ny);
        }
        ctx.restore();
      }

      // 像素咖啡摊袅袅热气
      if (spot.id === 'job-pixel_barista') {
        ctx.save();
        for (let i = 0; i < 3; i += 1) {
          const p = (now * 0.00045 + i * 0.33) % 1;
          const sx = x - 14 + i * 11 + Math.sin(now * 0.004 + i) * 4;
          const sy = drawY + drawH * 0.56 - p * 26;
          ctx.globalAlpha = (1 - p) * 0.55;
          ctx.fillStyle = '#fffaf0';
          ctx.beginPath();
          ctx.arc(sx, sy, 2.5 + p * 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      return;
    }

    // 精灵加载前的极简安全占位
    ctx.fillStyle = isNight ? '#3c2e22' : '#c68642';
    roundRectPath(ctx, x - 24, y - 40, 48, 42, 6);
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private drawSpotLabels(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
    const { now, nearby, theme, camX, camY, viewW, viewH } = frame;
    const isNight = theme === 'dark';
    for (const spot of INTERACTIVE_SPOTS) {
      if (
        spot.x < camX - 110 ||
        spot.x > camX + viewW + 110 ||
        spot.y < camY - 140 ||
        spot.y > camY + viewH + 100
      ) {
        continue;
      }
      const isNear = nearby?.type === 'spot' && nearby.spot.id === spot.id;
      const bob = Math.sin(now * 0.004 + spot.x * 0.01) * 2.2;
      const glyph = SPOT_GLYPH[spot.kind];
      ctx.font = 'bold 11.5px system-ui, sans-serif';
      const label = `${glyph} ${spot.label}`;
      const labelW = ctx.measureText(label).width + 18;
      const lift = spot.kind === 'portal' ? 38 : (KIOSK_SPECS[spot.id]?.labelLift ?? 96);
      const labelY = spot.y - lift;

      ctx.fillStyle = isNight ? 'rgba(26, 20, 32, 0.92)' : 'rgba(255, 250, 238, 0.96)';
      roundRectPath(ctx, spot.x - labelW / 2, labelY + bob, labelW, 21, 10);
      ctx.fill();
      ctx.strokeStyle = isNear ? spot.color : isNight ? 'rgba(232, 184, 98, 0.55)' : 'rgba(92, 58, 34, 0.45)';
      ctx.lineWidth = isNear ? 2.2 : 1.3;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#fff8eb' : '#2f1c16';
      ctx.fillText(label, spot.x, labelY + 14.5 + bob);
      ctx.fillStyle = spot.color;
      ctx.fillRect(spot.x - labelW / 2 + 6, labelY + 17.5 + bob, labelW - 12, 2);

      // 传送门上方漂浮星标菱形
      if (spot.kind === 'portal') {
        ctx.save();
        ctx.translate(spot.x, labelY - 12 + bob * 1.4);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = spot.color;
        ctx.fillRect(-4.5, -4.5, 9, 9);
        ctx.strokeStyle = '#fffbeb';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(-4.5, -4.5, 9, 9);
        ctx.restore();
      }
    }
  }

  /** 18 块星露谷复古小镇木质/铁艺/暖光灯箱广告牌（完整保留展示、曝光统计、点击与招租） */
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

    const isMega = slot.tier === 'mega';
    const isLarge = slot.tier === 'large';
    const isPoster = slot.tier === 'poster';
    const framePad = isMega ? 6 : 5;
    const fx = slot.x - framePad;
    const fy = slot.y - framePad;
    const fw = slot.w + framePad * 2;
    const fh = slot.h + framePad * 2;

    // 1. 地面柔和阴影
    ctx.fillStyle = isNight ? 'rgba(6, 10, 24, 0.36)' : 'rgba(47, 28, 22, 0.22)';
    ctx.beginPath();
    ctx.ellipse(slot.x + slot.w / 2 + 4, slot.y + slot.h + 15, slot.w * 0.48, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. 橡木/铁艺立体支架与石质柱脚
    const postW = isMega ? 9 : 7;
    const postColor = isMega || isLarge ? (isNight ? '#3d4759' : '#4a5568') : (isNight ? '#5c3c24' : '#8c5830');
    const postHi = isMega || isLarge ? (isNight ? '#5a677d' : '#718096') : (isNight ? '#7c5234' : '#b87a42');
    for (const px of [slot.x + 14, slot.x + slot.w - 14 - postW]) {
      ctx.fillStyle = postColor;
      ctx.fillRect(px, slot.y + slot.h, postW, 15);
      ctx.fillStyle = postHi;
      ctx.fillRect(px + 1, slot.y + slot.h, 2, 14);
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(px, slot.y + slot.h, postW, 15);
      // 石质基座
      ctx.fillStyle = isNight ? '#5c5955' : '#c7b89e';
      roundRectPath(ctx, px - 4, slot.y + slot.h + 11, postW + 8, 5, 2);
      ctx.fill();
      ctx.stroke();
    }

    // 3. 复古小镇画框外檐（木质/铁艺 + 顶部装饰帽檐）
    const frameWood = isMega
      ? isNight
        ? '#4c3222'
        : '#6e4427'
      : isPoster
        ? isNight
          ? '#523824'
          : '#8a5832'
        : isNight
          ? '#3b2d24'
          : '#784d2c';
    const frameLight = isNight ? '#6e4e38' : '#b37a46';

    ctx.fillStyle = frameWood;
    roundRectPath(ctx, fx, fy, fw, fh, 8);
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.stroke();
    // 顶部暖木斜边高光
    ctx.fillStyle = frameLight;
    ctx.fillRect(fx + 5, fy + 2, fw - 10, 2.2);

    // 顶部小照明射灯（巨屏 3 盏、大道灯箱 2 盏、展板 2 盏）
    const lampCount = isMega ? 3 : isPoster ? 0 : 2;
    if (lampCount > 0) {
      for (let i = 0; i < lampCount; i += 1) {
        const lx = slot.x + ((i + 1) * slot.w) / (lampCount + 1);
        ctx.fillStyle = OUTLINE;
        ctx.fillRect(lx - 1.5, fy - 5, 3, 6);
        ctx.fillStyle = '#3b4454';
        ctx.beginPath();
        ctx.arc(lx, fy - 5, 5.5, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.fillStyle = isNight || order ? '#fef08a' : '#e5d8b8';
        ctx.fillRect(lx - 3.5, fy - 5, 7, 2.5);
      }
    } else if (isPoster) {
      // 公园海报架顶部小瓦檐帽
      ctx.fillStyle = isNight ? '#38543d' : '#5f8d4e';
      roundRectPath(ctx, fx - 4, fy - 7, fw + 8, 9, 4);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 4. 内屏内容展示区（精确对齐 slot.x, slot.y, slot.w, slot.h）
    const accent = order?.accent_color || (isMega ? '#f59e0b' : '#e8734a');
    const bg = order?.bg_color || (isNight ? '#272430' : '#efe3c8');

    ctx.fillStyle = bg;
    roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 5);
    ctx.fill();

    if (order) {
      if (order.image_url) {
        const entry = this.getCachedImage(order.image_url);
        if (entry.loaded && !entry.failed) {
          ctx.save();
          roundRectPath(ctx, slot.x + 2, slot.y + 2, slot.w - 4, slot.h - 4, 4);
          ctx.clip();
          const img = entry.img;
          const innerW = slot.w - 4;
          const innerH = slot.h - 4;
          const sc = Math.max(innerW / img.naturalWidth, innerH / img.naturalHeight);
          const dw = img.naturalWidth * sc;
          const dh = img.naturalHeight * sc;
          ctx.drawImage(
            img,
            slot.x + 2 + (innerW - dw) / 2,
            slot.y + 2 + (innerH - dh) / 2,
            dw,
            dh,
          );
          const grad = ctx.createLinearGradient(0, slot.y + slot.h * 0.42, 0, slot.y + slot.h);
          grad.addColorStop(0, 'rgba(18, 12, 14, 0)');
          grad.addColorStop(1, 'rgba(18, 12, 14, 0.86)');
          ctx.fillStyle = grad;
          ctx.fillRect(slot.x + 2, slot.y + slot.h * 0.42, innerW, slot.h * 0.58 - 2);
          ctx.restore();
        }
      } else {
        ctx.save();
        roundRectPath(ctx, slot.x + 2, slot.y + 2, slot.w - 4, slot.h - 4, 4);
        ctx.clip();
        ctx.strokeStyle = hexAlpha(accent, 0.22);
        ctx.lineWidth = 8;
        for (let i = -slot.h; i < slot.w; i += 26) {
          ctx.beginPath();
          ctx.moveTo(slot.x + i, slot.y + slot.h);
          ctx.lineTo(slot.x + i + slot.h, slot.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 巨屏暖灯珠框
      if (isMega) {
        ctx.fillStyle = isNight ? '#fef08a' : '#fbbf24';
        for (let x = fx + 8; x < fx + fw - 6; x += 20) {
          ctx.fillRect(x, fy + 1.5, 3.5, 2.5);
          ctx.fillRect(x, fy + fh - 4, 3.5, 2.5);
        }
      }

      if (order.badge) {
        ctx.font = 'bold 10px system-ui, sans-serif';
        const bw = Math.min(slot.w - 14, ctx.measureText(order.badge).width + 10);
        ctx.fillStyle = accent;
        roundRectPath(ctx, slot.x + 6, slot.y + 6, bw, 16, 4);
        ctx.fill();
        ctx.fillStyle = '#1b120e';
        ctx.textAlign = 'left';
        ctx.fillText(truncatedText(ctx, order.badge, bw - 8), slot.x + 10, slot.y + 17.5);
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = '#fffdf8';
      ctx.font = isMega ? 'bold 14px system-ui, sans-serif' : 'bold 12px system-ui, sans-serif';
      const titleY = order.subtitle ? slot.y + slot.h - 21 : slot.y + slot.h - 10;
      ctx.fillText(truncatedText(ctx, order.title, slot.w - 16), slot.x + 8, titleY);

      if (order.subtitle) {
        ctx.fillStyle = 'rgba(255, 248, 236, 0.86)';
        ctx.font = '10.5px system-ui, sans-serif';
        ctx.fillText(
          truncatedText(ctx, order.subtitle, slot.w - 16),
          slot.x + 8,
          slot.y + slot.h - 7,
        );
      }
    } else {
      // 空置招租牌：温暖羊皮纸/木质布告风格，与星露谷小镇融为一体
      const ink = isNight ? '#e8dcc8' : '#4a311e';
      const inkMuted = isNight ? 'rgba(232, 220, 200, 0.72)' : 'rgba(92, 64, 42, 0.78)';
      const priceInk = isNight ? '#f2c14e' : '#a85a1c';

      ctx.fillStyle = isNight ? 'rgba(255, 245, 225, 0.05)' : 'rgba(255, 250, 238, 0.52)';
      roundRectPath(ctx, slot.x + 3, slot.y + 3, slot.w - 6, slot.h - 6, 4);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(232, 184, 98, 0.22)' : 'rgba(130, 92, 54, 0.30)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 四角图钉
      ctx.fillStyle = isNight ? '#d8a24e' : '#9c6838';
      for (const [nx, ny] of [
        [slot.x + 7, slot.y + 7],
        [slot.x + slot.w - 10, slot.y + 7],
        [slot.x + 7, slot.y + slot.h - 10],
        [slot.x + slot.w - 10, slot.y + slot.h - 10],
      ]) {
        ctx.fillRect(nx, ny, 3, 3);
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = inkMuted;
      ctx.font = '600 8.5px system-ui, sans-serif';
      ctx.fillText(truncatedText(ctx, '街区广告位 · 招租中', slot.w - 16), slot.x + 8, slot.y + 14);

      ctx.textAlign = 'center';
      ctx.fillStyle = ink;
      ctx.font = isMega ? 'bold 13px system-ui, sans-serif' : 'bold 11.5px system-ui, sans-serif';
      ctx.fillText(
        truncatedText(ctx, slot.name, slot.w - 18),
        slot.x + slot.w / 2,
        slot.y + slot.h / 2 + 2,
      );

      ctx.fillStyle = priceInk;
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.fillText(
        `★ ${slot.price_coins} 币 / ${slot.duration_days}天`,
        slot.x + slot.w / 2,
        slot.y + slot.h / 2 + 17,
      );
    }

    // 5. 内框与靠近交互高亮
    if (isNear) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      roundRectPath(ctx, fx - 1, fy - 1, fw + 2, fh + 2, 9);
      ctx.stroke();
    } else if (order) {
      ctx.strokeStyle = isNight ? accent : 'rgba(255, 248, 232, 0.45)';
      ctx.lineWidth = 1.6;
      roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 5);
      ctx.stroke();
    }
  }

  private drawPondAnim(ctx: CanvasRenderingContext2D, now: number, isNight: boolean): void {
    ctx.fillStyle = isNight ? 'rgba(147, 224, 252, 0.28)' : 'rgba(255, 255, 255, 0.52)';
    for (let i = 0; i < 5; i += 1) {
      const px = PARK_POND.x + 52 + i * 54 + Math.sin(now * 0.002 + i) * 10;
      const py = PARK_POND.y + 42 + (i % 2) * 46;
      ctx.fillRect(px, py, 20, 2.5);
    }
    // 漂浮睡莲与粉色莲花
    for (let i = 0; i < 4; i += 1) {
      const px = PARK_POND.x + 68 + i * 58 + Math.sin(now * 0.0008 + i) * 6;
      const py = PARK_POND.y + 62 + (i % 2) * 44 + Math.cos(now * 0.0006 + i) * 4;
      ctx.fillStyle = isNight ? '#285e47' : '#4a9858';
      ctx.beginPath();
      ctx.ellipse(px, py, 11, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = isNight ? '#f9a8d4' : '#f472b6';
      ctx.fillRect(px - 2.5, py - 4, 5, 3.5);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(px - 1, py - 3, 2, 1.5);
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
    let topY = avatar.y - 35;
    if (avatar.hat) topY -= 7;

    ctx.font = '600 11px system-ui, sans-serif';
    const nameW = ctx.measureText(avatar.nickname).width + 12;
    ctx.fillStyle = avatar.isSelf
      ? 'rgba(218, 96, 56, 0.95)'
      : isNight
        ? 'rgba(22, 18, 34, 0.86)'
        : 'rgba(255, 251, 240, 0.94)';
    roundRectPath(ctx, avatar.x - nameW / 2, topY - 14, nameW, 17, 8);
    ctx.fill();
    ctx.strokeStyle = avatar.isSelf ? 'rgba(255, 248, 232, 0.7)' : 'rgba(47, 28, 22, 0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = avatar.isSelf ? '#ffffff' : isNight ? '#f8f2e4' : '#2f1c16';
    ctx.fillText(avatar.nickname, avatar.x, topY - 2);
    topY -= 18;

    if (avatar.titleLabel) {
      ctx.font = 'bold 10px system-ui, sans-serif';
      const tw = ctx.measureText(avatar.titleLabel).width + 10;
      ctx.fillStyle = isNight ? 'rgba(251, 191, 36, 0.24)' : 'rgba(254, 243, 199, 0.92)';
      roundRectPath(ctx, avatar.x - tw / 2, topY - 13, tw, 15, 7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(217, 154, 38, 0.78)';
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

      ctx.fillStyle = isNight ? '#241e34' : '#fffdf7';
      roundRectPath(ctx, bx, by, bw, bh, 9);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(243, 224, 188, 0.36)' : 'rgba(72, 46, 28, 0.32)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = isNight ? '#fff8eb' : '#2f1c16';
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
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = meta.fg;
      ctx.font = 'bold 11.5px system-ui, sans-serif';
      ctx.fillText(meta.label, avatar.x, ey + 3);
      ctx.restore();
    }
  }

  /** 星露谷日景氛围：轻盈飘落的樱花花瓣与暖阳微光尘埃 */
  private drawDayAtmosphere(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    now: number,
  ): void {
    ctx.save();
    for (let i = 0; i < 16; i += 1) {
      const seedX = (i * 197.3 + now * (0.018 + (i % 4) * 0.005)) % (viewW + 120);
      const seedY = (i * 131.7 + now * (0.012 + (i % 3) * 0.004)) % (viewH + 120);
      const px = camX + seedX - 60 + Math.sin(now * 0.002 + i) * 14;
      const py = camY + seedY - 60 + Math.cos(now * 0.0017 + i) * 8;
      if (i % 3 === 0) {
        // 粉色花瓣
        ctx.fillStyle = 'rgba(252, 206, 224, 0.78)';
        ctx.fillRect(px, py, 4, 2.5);
        ctx.fillStyle = 'rgba(255, 245, 248, 0.85)';
        ctx.fillRect(px + 1, py, 2, 1.2);
      } else {
        // 暖阳微尘
        const alpha = 0.24 + 0.16 * Math.sin(now * 0.003 + i * 1.7);
        ctx.fillStyle = `rgba(255, 248, 205, ${alpha})`;
        ctx.fillRect(px, py, 2.5, 2.5);
      }
    }
    ctx.restore();
  }

  /** 星露谷温馨夜景氛围：路灯暖光晕 + 亭摊暖灯池 + 广告牌微光 + 草地萤火虫 */
  private drawNightAtmosphere(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
    const { camX, camY, viewW, viewH, now, slots } = frame;
    const flicker = 0.92 + 0.08 * Math.sin(now * 0.0048);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // 1. 路灯暖金光晕
    for (const lamp of STREETLIGHTS) {
      if (
        lamp.x < camX - 110 ||
        lamp.x > camX + viewW + 110 ||
        lamp.y < camY - 120 ||
        lamp.y > camY + viewH + 100
      ) {
        continue;
      }
      const ly = lamp.y - 48;
      const grad = ctx.createRadialGradient(lamp.x, ly, 4, lamp.x, ly, 96);
      grad.addColorStop(0, `rgba(255, 228, 128, ${0.42 * flicker})`);
      grad.addColorStop(0.42, `rgba(251, 184, 68, ${0.16 * flicker})`);
      grad.addColorStop(1, 'rgba(251, 184, 68, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lamp.x, ly, 98, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. 互动亭摊与地标暖光池
    for (const spot of INTERACTIVE_SPOTS) {
      if (
        spot.x < camX - 100 ||
        spot.x > camX + viewW + 100 ||
        spot.y < camY - 110 ||
        spot.y > camY + viewH + 90
      ) {
        continue;
      }
      const glowHex = KIOSK_SPECS[spot.id]?.glowColor ?? spot.color;
      const gy = spot.kind === 'portal' ? spot.y : spot.y - 36;
      const grad = ctx.createRadialGradient(spot.x, gy, 3, spot.x, gy, 68);
      grad.addColorStop(0, hexAlpha(glowHex, 0.24 * flicker));
      grad.addColorStop(1, hexAlpha(glowHex, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(spot.x, gy, 68, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. 在投广告牌暖光灯箱漫反射
    for (const slot of slots) {
      if (!slot.order) continue;
      if (
        slot.x + slot.w < camX - 80 ||
        slot.x > camX + viewW + 80 ||
        slot.y + slot.h < camY - 80 ||
        slot.y > camY + viewH + 80
      ) {
        continue;
      }
      const cx = slot.x + slot.w / 2;
      const cy = slot.y + slot.h / 2;
      const r = Math.max(slot.w, slot.h) * 0.72;
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, r);
      grad.addColorStop(0, 'rgba(255, 224, 146, 0.16)');
      grad.addColorStop(1, 'rgba(255, 224, 146, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. 草地与公园萤火虫微光
    for (let i = 0; i < 18; i += 1) {
      const fx = 140 + ((i * 211 + 83) % (TOWN_W - 280)) + Math.sin(now * 0.0014 + i * 1.9) * 28;
      const fy = 120 + ((i * 157 + 49) % (TOWN_H - 240)) + Math.cos(now * 0.0011 + i * 2.3) * 22;
      if (fx < camX - 20 || fx > camX + viewW + 20 || fy < camY - 20 || fy > camY + viewH + 20) {
        continue;
      }
      const blink = 0.25 + 0.75 * Math.max(0, Math.sin(now * 0.0036 + i * 2.7));
      const g = ctx.createRadialGradient(fx, fy, 0.5, fx, fy, 11);
      g.addColorStop(0, `rgba(218, 255, 130, ${0.85 * blink})`);
      g.addColorStop(0.5, `rgba(182, 240, 96, ${0.28 * blink})`);
      g.addColorStop(1, 'rgba(182, 240, 96, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fx, fy, 11, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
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
