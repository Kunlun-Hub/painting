// 2D 像素艺术街区 Canvas 渲染器：离屏静态地图缓存 + 视口裁剪 + Y 轴深度排序 + 日/夜主题联动
import type { TownBillboardSlot } from '@/api/client';
import {
  BUILDINGS,
  FOUNTAIN,
  INTERACTIVE_SPOTS,
  PARK_POND,
  STREETLIGHTS,
  TOWN_H,
  TOWN_W,
  TREES,
  type BuildingDef,
  type InteractiveTarget,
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

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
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

export class TownRenderer {
  private bgCanvas: HTMLCanvasElement | null = null;
  private bgTheme: 'dark' | 'light' | null = null;
  private readonly imageCache = new Map<
    string,
    { img: HTMLImageElement; loaded: boolean; failed: boolean }
  >();

  dispose(): void {
    this.bgCanvas = null;
    this.bgTheme = null;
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

    // 2. 动态中心喷泉水花 & 公园水波
    this.drawFountainAnim(ctx, now, isNight);
    this.drawPondAnim(ctx, now, isNight);

    // 3. 点击寻路目标涟漪
    if (frame.walkTarget && frame.walkTarget.until > now) {
      const t = 1 - (frame.walkTarget.until - now) / 900;
      const r = 8 + Math.max(0, t) * 18;
      ctx.strokeStyle = isNight ? 'rgba(56, 189, 248, 0.7)' : 'rgba(232, 115, 74, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(frame.walkTarget.x, frame.walkTarget.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 4. 互动功能点（地标/亭子/打工点）
    this.drawInteractiveSpots(ctx, frame);

    // 5. 18 块路边广告牌（视口裁剪 + 自动曝光回调）
    this.drawBillboards(ctx, frame, isNight);

    // 6. 角色按 Y 轴深度排序绘制
    const sorted = [...frame.avatars].sort((a, b) => a.y - b.y);
    for (const avatar of sorted) {
      if (
        avatar.x < camX - 90 ||
        avatar.x > camX + viewW + 90 ||
        avatar.y < camY - 120 ||
        avatar.y > camY + viewH + 80
      ) {
        continue;
      }
      this.drawAvatarWithOverlays(ctx, avatar, frame, isNight);
    }

    // 7. 夜景路灯光晕（轻量径向渐变，无 CSS blur）
    if (isNight) {
      this.drawNightLights(ctx, camX, camY, viewW, viewH, now);
    }

    // 8. 飘字特效（金币奖励）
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

  private bakeStaticMap(ctx: CanvasRenderingContext2D, isNight: boolean): void {
    // 基底草坪/街区地表
    ctx.fillStyle = isNight ? '#111822' : '#cbe0be';
    ctx.fillRect(0, 0, TOWN_W, TOWN_H);

    // 细腻像素草坪网格纹理
    ctx.fillStyle = isNight ? 'rgba(255,255,255,0.018)' : 'rgba(65,105,55,0.05)';
    for (let x = 0; x < TOWN_W; x += 40) {
      for (let y = 0; y < TOWN_H; y += 40) {
        if (((x + y) / 40) % 2 === 0) ctx.fillRect(x, y, 40, 40);
      }
    }

    // 公园区域（西南）更翠绿的草坪
    ctx.fillStyle = isNight ? '#10221e' : '#b7d9a7';
    roundRectPath(ctx, 110, 1050, 900, 680, 28);
    ctx.fill();

    // 街机霓虹街区（东南）深色地砖
    ctx.fillStyle = isNight ? '#181427' : '#d8d2e2';
    roundRectPath(ctx, 1610, 1050, 880, 680, 24);
    ctx.fill();

    // 美术馆 & 霓虹画室北区广场地砖
    ctx.fillStyle = isNight ? '#171b28' : '#e4ded2';
    roundRectPath(ctx, 160, 100, 2280, 520, 24);
    ctx.fill();

    // 主干道人行道与沥青路：东西向商业大道 (y=830..985)
    ctx.fillStyle = isNight ? '#242938' : '#d5cfc4';
    ctx.fillRect(90, 808, TOWN_W - 180, 200);
    ctx.fillStyle = isNight ? '#1b1f2c' : '#5f6572';
    ctx.fillRect(90, 834, TOWN_W - 180, 148);

    // 南北向中轴大道 (x=1205..1395)
    ctx.fillStyle = isNight ? '#242938' : '#d5cfc4';
    ctx.fillRect(1182, 370, 236, 1340);
    ctx.fillStyle = isNight ? '#1b1f2c' : '#5f6572';
    ctx.fillRect(1210, 390, 180, 1300);

    // 道路虚线
    ctx.strokeStyle = isNight ? 'rgba(251, 191, 36, 0.35)' : 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 18]);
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

    // 中心艺术广场（马赛克石砖）
    ctx.fillStyle = isNight ? '#212536' : '#ece5d7';
    roundRectPath(ctx, 960, 675, 680, 470, 32);
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(232, 115, 74, 0.35)' : 'rgba(180, 155, 115, 0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // 广场石砖纹理
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.04)' : 'rgba(120,100,75,0.08)';
    ctx.lineWidth = 1;
    for (let x = 1000; x < 1640; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 685);
      ctx.lineTo(x, 1135);
      ctx.stroke();
    }
    for (let y = 715; y < 1140; y += 40) {
      ctx.beginPath();
      ctx.moveTo(970, y);
      ctx.lineTo(1630, y);
      ctx.stroke();
    }

    // 斑马线（四个广场入口）
    ctx.fillStyle = isNight ? 'rgba(243,239,231,0.32)' : 'rgba(255,255,255,0.75)';
    for (let i = 0; i < 6; i += 1) {
      ctx.fillRect(920, 845 + i * 22, 32, 11);
      ctx.fillRect(1648, 845 + i * 22, 32, 11);
      ctx.fillRect(1224 + i * 26, 636, 13, 30);
      ctx.fillRect(1224 + i * 26, 1150, 13, 30);
    }

    // 公园碎石小径
    ctx.fillStyle = isNight ? '#263631' : '#e6decb';
    roundRectPath(ctx, 488, 1020, 64, 440, 14);
    ctx.fill();

    // 中心喷泉底座
    ctx.fillStyle = isNight ? '#31374d' : '#d1cabd';
    roundRectPath(ctx, FOUNTAIN.x, FOUNTAIN.y, FOUNTAIN.w, FOUNTAIN.h, 24);
    ctx.fill();
    ctx.fillStyle = isNight ? '#1b4d70' : '#67b7e1';
    roundRectPath(ctx, FOUNTAIN.x + 12, FOUNTAIN.y + 12, FOUNTAIN.w - 24, FOUNTAIN.h - 24, 18);
    ctx.fill();

    // 公园池塘基底
    ctx.fillStyle = isNight ? '#143d4d' : '#63b4d1';
    roundRectPath(ctx, PARK_POND.x, PARK_POND.y, PARK_POND.w, PARK_POND.h, 36);
    ctx.fill();
    ctx.strokeStyle = isNight ? '#235e6b' : '#94cfa0';
    ctx.lineWidth = 4;
    ctx.stroke();

    // 绘制五大建筑
    for (const b of BUILDINGS) {
      this.drawBuilding(ctx, b, isNight);
    }

    // 树木
    for (const tree of TREES) {
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.ellipse(tree.x + 4, tree.y + tree.r * 0.72, tree.r * 0.9, tree.r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNight ? '#3f2e25' : '#785038';
      ctx.fillRect(tree.x - 4, tree.y + 4, 8, tree.r * 0.7);

      ctx.fillStyle = isNight ? '#1b4d3e' : '#4a9b61';
      ctx.beginPath();
      ctx.arc(tree.x, tree.y, tree.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isNight ? '#276749' : '#6cc07c';
      ctx.beginPath();
      ctx.arc(tree.x - tree.r * 0.25, tree.y - tree.r * 0.22, tree.r * 0.58, 0, Math.PI * 2);
      ctx.fill();
    }

    // 街灯灯柱
    for (const lamp of STREETLIGHTS) {
      ctx.fillStyle = isNight ? '#475569' : '#64748b';
      ctx.fillRect(lamp.x - 2.5, lamp.y - 22, 5, 24);
      ctx.fillStyle = isNight ? '#fde047' : '#fef3c7';
      ctx.beginPath();
      ctx.arc(lamp.x, lamp.y - 23, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 区域地标水印文字
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = isNight ? 'rgba(243,239,231,0.22)' : 'rgba(36,31,25,0.24)';
    ctx.fillText('CENTRAL PLAZA · 中心艺术广场', 1300, 792);
    ctx.fillText('COMMERCIAL AVENUE · 西商业大道', 560, 913);
    ctx.fillText('COMMERCIAL AVENUE · 东商业大道', 2040, 913);
    ctx.fillText('ARCADE DISTRICT · 霓虹游戏街区', 1960, 1200);
    ctx.fillText('ZOO PARK · 抽象动物园公园', 520, 1230);

    // 世界边界围栏
    ctx.strokeStyle = isNight ? 'rgba(243,239,231,0.12)' : 'rgba(36,31,25,0.16)';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, TOWN_W - 40, TOWN_H - 40);
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, b: BuildingDef, isNight: boolean): void {
    // 建筑投影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    roundRectPath(ctx, b.x + 10, b.y + 14, b.w, b.h, 14);
    ctx.fill();

    // 墙体
    ctx.fillStyle = isNight ? b.wallColorNight : b.wallColorDay;
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.fill();

    // 屋顶
    ctx.fillStyle = isNight ? b.roofColorNight : b.roofColorDay;
    roundRectPath(ctx, b.x, b.y, b.w, b.h * 0.56, 12);
    ctx.fill();

    // 顶部霓虹装饰条 / 檐线
    ctx.fillStyle = b.accent;
    ctx.fillRect(b.x + 12, b.y + b.h * 0.56 - 4, b.w - 24, 5);

    // 像素窗户
    const winCols = Math.max(3, Math.floor((b.w - 60) / 56));
    const startX = b.x + 34;
    for (let i = 0; i < winCols; i += 1) {
      const wx = startX + i * 56;
      if (Math.abs(wx + 16 - b.doorX) < 38) continue;
      ctx.fillStyle = isNight ? 'rgba(253, 224, 71, 0.65)' : '#94c5e8';
      ctx.fillRect(wx, b.y + b.h * 0.64, 30, 26);
      ctx.strokeStyle = isNight ? '#0f172a' : '#64748b';
      ctx.lineWidth = 2;
      ctx.strokeRect(wx, b.y + b.h * 0.64, 30, 26);
    }

    // 大门
    ctx.fillStyle = isNight ? '#0f172a' : '#4a3d33';
    roundRectPath(ctx, b.doorX - 24, b.y + b.h - 46, 48, 46, 6);
    ctx.fill();
    ctx.fillStyle = b.accent;
    ctx.fillRect(b.doorX - 26, b.y + b.h - 52, 52, 7);

    // 建筑招牌
    const signW = Math.min(b.w - 36, 210);
    const signX = b.x + (b.w - signW) / 2;
    const signY = b.y + 24;
    ctx.fillStyle = isNight ? '#12101a' : '#26211c';
    roundRectPath(ctx, signX, signY, signW, 48, 8);
    ctx.fill();
    ctx.strokeStyle = b.accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText(b.name, b.x + b.w / 2, signY + 23);
    ctx.fillStyle = b.accent;
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(b.subtitle, b.x + b.w / 2, signY + 40);

    // 建筑边框
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.12)' : 'rgba(36,31,25,0.18)';
    ctx.lineWidth = 2;
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.stroke();
  }

  private drawFountainAnim(ctx: CanvasRenderingContext2D, now: number, isNight: boolean): void {
    const cx = FOUNTAIN.x + FOUNTAIN.w / 2;
    const cy = FOUNTAIN.y + FOUNTAIN.h / 2;
    const t = (now % 2000) / 2000;
    ctx.strokeStyle = isNight ? 'rgba(125, 211, 252, 0.55)' : 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 14 + t * 34, 10 + t * 24, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 中心喷嘴
    ctx.fillStyle = isNight ? '#e0f2fe' : '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 7 + Math.sin(now * 0.01) * 2, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawPondAnim(ctx: CanvasRenderingContext2D, now: number, isNight: boolean): void {
    ctx.fillStyle = isNight ? 'rgba(125, 211, 252, 0.25)' : 'rgba(255, 255, 255, 0.45)';
    for (let i = 0; i < 4; i += 1) {
      const px = PARK_POND.x + 55 + i * 64 + Math.sin(now * 0.002 + i) * 10;
      const py = PARK_POND.y + 44 + (i % 2) * 44;
      ctx.fillRect(px, py, 22, 3);
    }
  }

  private drawInteractiveSpots(ctx: CanvasRenderingContext2D, frame: TownRenderFrame): void {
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

      // 地面互动光圈
      ctx.save();
      ctx.strokeStyle = spot.color;
      ctx.globalAlpha = isNear ? 0.95 : 0.45 * pulse;
      ctx.lineWidth = isNear ? 3 : 2;
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y + 4, isNear ? 28 : 22, isNear ? 13 : 10, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 亭子 / 站台像素小道具
      if (spot.kind !== 'portal') {
        ctx.fillStyle = isNight ? '#1e2235' : '#fffdf8';
        roundRectPath(ctx, spot.x - 18, spot.y - 26, 36, 26, 6);
        ctx.fill();
        ctx.strokeStyle = spot.color;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = spot.color;
        ctx.fillRect(spot.x - 16, spot.y - 24, 32, 6);
      }

      // 名称标签
      const bob = Math.sin(now * 0.004 + spot.x * 0.01) * 2.5;
      ctx.font = 'bold 11.5px system-ui, sans-serif';
      const labelW = ctx.measureText(spot.label).width + 16;
      ctx.fillStyle = isNight ? 'rgba(13, 12, 20, 0.88)' : 'rgba(255, 252, 245, 0.94)';
      roundRectPath(ctx, spot.x - labelW / 2, spot.y - 50 + bob, labelW, 21, 10);
      ctx.fill();
      ctx.strokeStyle = isNear ? spot.color : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = isNear ? 2 : 1;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#f8fafc' : '#1e1b18';
      ctx.fillText(spot.label, spot.x, spot.y - 35.5 + bob);
    }
  }

  private drawBillboards(
    ctx: CanvasRenderingContext2D,
    frame: TownRenderFrame,
    isNight: boolean,
  ): void {
    const { slots, camX, camY, viewW, viewH, nearby, now, onVisibleActiveBillboard } = frame;

    for (const slot of slots) {
      // 视口裁剪
      if (
        slot.x + slot.w < camX - 40 ||
        slot.x > camX + viewW + 40 ||
        slot.y + slot.h < camY - 40 ||
        slot.y > camY + viewH + 40
      ) {
        continue;
      }

      const isNear = nearby?.type === 'billboard' && nearby.slot.id === slot.id;
      const order = slot.order;
      if (order && onVisibleActiveBillboard) {
        onVisibleActiveBillboard(slot.id);
      }

      // 广告牌立柱底座
      ctx.fillStyle = isNight ? '#334155' : '#64748b';
      ctx.fillRect(slot.x + 14, slot.y + slot.h - 2, 7, 14);
      ctx.fillRect(slot.x + slot.w - 21, slot.y + slot.h - 2, 7, 14);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(slot.x + 8, slot.y + slot.h + 9, slot.w - 16, 5);

      // 外框
      const accent = order?.accent_color || (slot.tier === 'mega' ? '#fbbf24' : '#e8734a');
      const bg = order?.bg_color || (isNight ? '#151828' : '#23202d');

      ctx.fillStyle = bg;
      roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 7);
      ctx.fill();

      // 画面内容：图片或招租板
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
            // 底部暗角保障标题可读
            const grad = ctx.createLinearGradient(0, slot.y + slot.h * 0.45, 0, slot.y + slot.h);
            grad.addColorStop(0, 'rgba(10, 10, 18, 0)');
            grad.addColorStop(1, 'rgba(10, 10, 18, 0.86)');
            ctx.fillStyle = grad;
            ctx.fillRect(slot.x + 3, slot.y + slot.h * 0.45, innerW, slot.h * 0.55 - 3);
            ctx.restore();
          }
        }

        // 左上角徽章
        if (order.badge) {
          ctx.font = 'bold 10px system-ui, sans-serif';
          const bw = Math.min(slot.w - 14, ctx.measureText(order.badge).width + 10);
          ctx.fillStyle = accent;
          roundRectPath(ctx, slot.x + 6, slot.y + 6, bw, 16, 4);
          ctx.fill();
          ctx.fillStyle = '#0b0a0d';
          ctx.textAlign = 'left';
          ctx.fillText(truncateText(ctx, order.badge, bw - 8), slot.x + 10, slot.y + 17.5);
        }

        // 标题与副标题
        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffffff';
        ctx.font = slot.tier === 'mega' ? 'bold 14px system-ui, sans-serif' : 'bold 12px system-ui, sans-serif';
        const titleY = order.subtitle ? slot.y + slot.h - 21 : slot.y + slot.h - 10;
        ctx.fillText(truncateText(ctx, order.title, slot.w - 16), slot.x + 8, titleY);

        if (order.subtitle) {
          ctx.fillStyle = 'rgba(243, 239, 231, 0.82)';
          ctx.font = '10.5px system-ui, sans-serif';
          ctx.fillText(
            truncateText(ctx, order.subtitle, slot.w - 16),
            slot.x + 8,
            slot.y + slot.h - 7,
          );
        }
      } else {
        // 空置招租状态
        const blink = 0.65 + 0.35 * Math.sin(now * 0.004 + slot.sort_order);
        ctx.strokeStyle = `rgba(232, 115, 74, ${0.45 * blink})`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(slot.x + 6, slot.y + 6, slot.w - 12, slot.h - 12);
        ctx.setLineDash([]);

        ctx.textAlign = 'center';
        ctx.fillStyle = '#f8fafc';
        ctx.font = slot.tier === 'mega' ? 'bold 14px system-ui, sans-serif' : 'bold 11.5px system-ui, sans-serif';
        ctx.fillText(
          truncateText(ctx, slot.name, slot.w - 16),
          slot.x + slot.w / 2,
          slot.y + slot.h / 2 - 4,
        );
        ctx.fillStyle = '#fbbf24';
        ctx.font = '600 10.5px system-ui, sans-serif';
        ctx.fillText(
          `招租 · ${slot.price_coins} 币`,
          slot.x + slot.w / 2,
          slot.y + slot.h / 2 + 14,
        );
      }

      // 边框高亮（夜景或靠近时）
      ctx.strokeStyle = isNear ? '#fde047' : isNight ? accent : 'rgba(255,255,255,0.28)';
      ctx.lineWidth = isNear ? 3 : slot.tier === 'mega' ? 2.5 : 1.8;
      roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, 7);
      ctx.stroke();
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
      ? 'rgba(232, 115, 74, 0.92)'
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
      const text = truncateText(ctx, chat.text, 190);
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
      const grad = ctx.createRadialGradient(lamp.x, lamp.y - 22, 4, lamp.x, lamp.y - 22, 74);
      grad.addColorStop(0, `rgba(253, 224, 71, ${0.22 * flicker})`);
      grad.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lamp.x, lamp.y - 22, 74, 0, Math.PI * 2);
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
