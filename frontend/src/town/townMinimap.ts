// 街区迷你地图：复用 townMap 的真实地形/道路/地标坐标，绘制静态底图 + 实时玩家与视野框
import {
  AVENUE,
  AXIS,
  BUILDINGS,
  FOUNTAIN,
  GROUND,
  INTERACTIVE_SPOTS,
  PARK_POND,
  TELEPORT_LANDMARKS,
  TOWN_H,
  TOWN_W,
  TREES,
  type BuildingDef,
} from './townMap';
import type { TownDir } from './townSocket';

export interface MinimapFrame {
  theme: 'dark' | 'light';
  now: number;
  player: { x: number; y: number; dir: TownDir };
  remotePlayers: readonly { id: string; x: number; y: number }[];
  camX: number;
  camY: number;
  viewW: number;
  viewH: number;
}

export const MINIMAP_PADDING = 4;
const MAP_PADDING = MINIMAP_PADDING;
const BUILDING_COLORS: Record<BuildingDef['kind'], string> = {
  museum: '#e8734a',
  shop: '#f59e0b',
  studio: '#38bdf8',
  arcade: '#c084fc',
  park: '#34d399',
};

const LANDMARK_LABEL_OFFSET: Record<string, { x: number; y: number }> = {
  plaza: { x: 0, y: -11 },
  market: { x: -16, y: 12 },
  fishing: { x: 16, y: 12 },
  museum: { x: 0, y: 16 },
  studio: { x: 0, y: 16 },
  shop: { x: 0, y: -10 },
  arcade: { x: 0, y: -10 },
  park: { x: -12, y: -12 },
};

/** 小屏迷你地图用两字/三字简称，避免标签互相压住 */
const LANDMARK_SHORT_NAME: Record<string, string> = {
  plaza: '广场',
  market: '集市',
  fishing: '钓台',
  museum: '美术馆',
  studio: '画室',
  shop: '潮品',
  arcade: '街机',
  park: '公园',
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hexAlpha(hex: string, alpha: number): string {
  const raw = hex.replace('#', '');
  const r = Number.parseInt(raw.slice(0, 2), 16) || 0;
  const g = Number.parseInt(raw.slice(2, 4), 16) || 0;
  const b = Number.parseInt(raw.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function roundedRect(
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

interface MapTransform {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}

function makeTransform(width: number, height: number): MapTransform {
  return {
    scaleX: (width - MAP_PADDING * 2) / TOWN_W,
    scaleY: (height - MAP_PADDING * 2) / TOWN_H,
    offsetX: MAP_PADDING,
    offsetY: MAP_PADDING,
  };
}

/**
 * 离屏缓存静态底图（按主题/尺寸），动态层只画视野框、居民与自己的箭头。
 * 因此小地图可以随主循环实时更新，而不会重复绘制整张地图。
 */
export class TownMinimapRenderer {
  private base: HTMLCanvasElement | null = null;
  private baseKey = '';

  dispose(): void {
    this.base = null;
    this.baseKey = '';
  }

  render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    frame: MinimapFrame,
  ): void {
    if (width < 8 || height < 8) return;
    this.ensureBase(width, height, dpr, frame.theme);
    const t = makeTransform(width, height);
    const isNight = frame.theme === 'dark';

    ctx.clearRect(0, 0, width, height);
    if (this.base) {
      ctx.drawImage(this.base, 0, 0, width, height);
    }

    const px = (wx: number): number => t.offsetX + wx * t.scaleX;
    const py = (wy: number): number => t.offsetY + wy * t.scaleY;

    // 当前视野范围
    const viewX = clamp(frame.camX, 0, TOWN_W);
    const viewY = clamp(frame.camY, 0, TOWN_H);
    const viewR = clamp(frame.camX + frame.viewW, 0, TOWN_W);
    const viewB = clamp(frame.camY + frame.viewH, 0, TOWN_H);
    if (viewR > viewX && viewB > viewY) {
      const vw = Math.max(1, (viewR - viewX) * t.scaleX);
      const vh = Math.max(1, (viewB - viewY) * t.scaleY);
      const vx = px(viewX);
      const vy = py(viewY);
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)';
      ctx.fillRect(vx, vy, vw, vh);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.68)' : 'rgba(30,41,59,0.58)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(vx + 0.5, vy + 0.5, Math.max(1, vw - 1), Math.max(1, vh - 1));
      ctx.setLineDash([]);

      // 视野框四角加实线角标，小图上也能一眼看出当前看到哪一片
      const tick = 4;
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.9)' : 'rgba(15,23,42,0.78)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(vx, vy + tick);
      ctx.lineTo(vx, vy);
      ctx.lineTo(vx + tick, vy);
      ctx.moveTo(vx + vw - tick, vy);
      ctx.lineTo(vx + vw, vy);
      ctx.lineTo(vx + vw, vy + tick);
      ctx.moveTo(vx + vw, vy + vh - tick);
      ctx.lineTo(vx + vw, vy + vh);
      ctx.lineTo(vx + vw - tick, vy + vh);
      ctx.moveTo(vx + tick, vy + vh);
      ctx.lineTo(vx, vy + vh);
      ctx.lineTo(vx, vy + vh - tick);
      ctx.stroke();
    }

    // 功能设施小点
    for (const spot of INTERACTIVE_SPOTS) {
      if (spot.kind === 'portal' || spot.kind === 'job') continue;
      ctx.fillStyle = spot.color;
      ctx.beginPath();
      ctx.arc(px(spot.x), py(spot.y), 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(7,10,16,0.85)' : 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // 其他居民
    for (const player of frame.remotePlayers) {
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(px(player.x), py(player.y), 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isNight ? 'rgba(7,10,16,0.9)' : 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // 主要地标：彩色菱形 + 名称，颜色与传送按钮一致
    const compactLabels = width < 176;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const landmark of TELEPORT_LANDMARKS) {
      const lx = px(landmark.x);
      const ly = py(landmark.y);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = landmark.color;
      ctx.fillRect(-3.4, -3.4, 6.8, 6.8);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.96)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-3.4, -3.4, 6.8, 6.8);
      ctx.restore();

      const defaultOffset = LANDMARK_LABEL_OFFSET[landmark.id] ?? { x: 0, y: -10 };
      const offset =
        compactLabels && landmark.id === 'plaza'
          ? { x: -15, y: 12 }
          : defaultOffset;
      const label = compactLabels
        ? LANDMARK_SHORT_NAME[landmark.id] ?? landmark.name
        : landmark.name;
      ctx.font = compactLabels ? '700 9px system-ui, sans-serif' : '700 8.5px system-ui, sans-serif';
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = isNight ? 'rgba(7, 10, 16, 0.92)' : 'rgba(255, 255, 255, 0.94)';
      ctx.strokeText(label, lx + offset.x, ly + offset.y);
      ctx.fillStyle = isNight ? '#f3efe7' : '#241f19';
      ctx.fillText(label, lx + offset.x, ly + offset.y);
    }

    // 自己：脉冲圈 + 朝向箭头
    const selfX = px(frame.player.x);
    const selfY = py(frame.player.y);
    const pulse = 0.7 + 0.3 * Math.sin(frame.now * 0.006);
    ctx.beginPath();
    ctx.arc(selfX, selfY, 5.4 + pulse * 1.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(232, 115, 74, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    const angle =
      frame.player.dir === 'up'
        ? 0
        : frame.player.dir === 'right'
          ? Math.PI / 2
          : frame.player.dir === 'down'
            ? Math.PI
            : -Math.PI / 2;
    ctx.save();
    ctx.translate(selfX, selfY);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -6.4);
    ctx.lineTo(4.3, 4.2);
    ctx.lineTo(0, 2.1);
    ctx.lineTo(-4.3, 4.2);
    ctx.closePath();
    ctx.fillStyle = '#fb923c';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();
  }

  private ensureBase(
    width: number,
    height: number,
    dpr: number,
    theme: 'dark' | 'light',
  ): void {
    const key = `${Math.round(width)}x${Math.round(height)}@${dpr}:${theme}`;
    if (this.base && this.baseKey === key) return;
    if (!this.base) this.base = document.createElement('canvas');
    this.base.width = Math.max(1, Math.round(width * dpr));
    this.base.height = Math.max(1, Math.round(height * dpr));
    this.baseKey = key;
    const ctx = this.base.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.paintBase(ctx, width, height, theme === 'dark');
  }

  private paintBase(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    isNight: boolean,
  ): void {
    const t = makeTransform(width, height);
    const x = (wx: number): number => t.offsetX + wx * t.scaleX;
    const y = (wy: number): number => t.offsetY + wy * t.scaleY;
    const w = (ww: number): number => ww * t.scaleX;
    const h = (wh: number): number => wh * t.scaleY;

    // 地图外框底色
    ctx.fillStyle = isNight ? '#0e1628' : '#e4edd4';
    ctx.fillRect(0, 0, width, height);

    // 草坪基底
    ctx.fillStyle = isNight ? '#1b3129' : '#8dc262';
    roundedRect(ctx, x(0), y(0), w(TOWN_W), h(TOWN_H), 3);
    ctx.fill();

    // 分区
    ctx.fillStyle = isNight ? '#162d26' : '#79b355';
    roundedRect(ctx, x(GROUND.park.x), y(GROUND.park.y), w(GROUND.park.w), h(GROUND.park.h), 3);
    ctx.fill();
    ctx.fillStyle = isNight ? '#231f3a' : '#cbbca8';
    roundedRect(
      ctx,
      x(GROUND.arcade.x),
      y(GROUND.arcade.y),
      w(GROUND.arcade.w),
      h(GROUND.arcade.h),
      3,
    );
    ctx.fill();
    ctx.fillStyle = isNight ? '#252b3f' : '#e2d4b7';
    roundedRect(
      ctx,
      x(GROUND.northPlaza.x),
      y(GROUND.northPlaza.y),
      w(GROUND.northPlaza.w),
      h(GROUND.northPlaza.h),
      2,
    );
    ctx.fill();

    // 人行道与道路
    ctx.fillStyle = isNight ? '#373e52' : '#d6bf9b';
    ctx.fillRect(x(AVENUE.sidewalk.x), y(AVENUE.sidewalk.y), w(AVENUE.sidewalk.w), h(AVENUE.sidewalk.h));
    ctx.fillStyle = isNight ? '#242b3d' : '#7d7f86';
    ctx.fillRect(x(AVENUE.road.x), y(AVENUE.road.y), w(AVENUE.road.w), h(AVENUE.road.h));

    const avenueTop = AVENUE.sidewalk.y;
    const avenueBottom = AVENUE.sidewalk.y + AVENUE.sidewalk.h;
    ctx.fillStyle = isNight ? '#373e52' : '#d6bf9b';
    ctx.fillRect(
      x(AXIS.sidewalk.x),
      y(AXIS.sidewalk.y),
      w(AXIS.sidewalk.w),
      h(avenueTop - AXIS.sidewalk.y),
    );
    ctx.fillRect(
      x(AXIS.sidewalk.x),
      y(avenueBottom),
      w(AXIS.sidewalk.w),
      h(AXIS.sidewalk.y + AXIS.sidewalk.h - avenueBottom),
    );
    ctx.fillStyle = isNight ? '#242b3d' : '#7d7f86';
    ctx.fillRect(x(AXIS.road.x), y(AXIS.road.y), w(AXIS.road.w), h(AXIS.road.h));

    // 中心广场
    ctx.fillStyle = isNight ? '#2b3147' : '#e7d9bc';
    roundedRect(
      ctx,
      x(GROUND.centralPlaza.x),
      y(GROUND.centralPlaza.y),
      w(GROUND.centralPlaza.w),
      h(GROUND.centralPlaza.h),
      5,
    );
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(232,115,74,0.46)' : 'rgba(180,155,115,0.58)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 公园小径
    ctx.fillStyle = isNight ? '#405148' : '#d8cfb8';
    roundedRect(
      ctx,
      x(GROUND.parkPath.x),
      y(GROUND.parkPath.y),
      w(GROUND.parkPath.w),
      h(GROUND.parkPath.h),
      2,
    );
    ctx.fill();

    // 道路中线
    ctx.strokeStyle = isNight ? 'rgba(251,191,36,0.42)' : 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x(120), y(908));
    ctx.lineTo(x(950), y(908));
    ctx.moveTo(x(1650), y(908));
    ctx.lineTo(x(2480), y(908));
    ctx.moveTo(x(1300), y(420));
    ctx.lineTo(x(1300), y(660));
    ctx.moveTo(x(1300), y(1170));
    ctx.lineTo(x(1300), y(1660));
    ctx.stroke();
    ctx.setLineDash([]);

    // 公园水池
    ctx.fillStyle = isNight ? '#143d4d' : '#63b4d1';
    roundedRect(
      ctx,
      x(PARK_POND.x),
      y(PARK_POND.y),
      w(PARK_POND.w),
      h(PARK_POND.h),
      4,
    );
    ctx.fill();
    // 中心喷泉
    ctx.fillStyle = isNight ? '#315a7a' : '#67b7e1';
    roundedRect(ctx, x(FOUNTAIN.x), y(FOUNTAIN.y), w(FOUNTAIN.w), h(FOUNTAIN.h), 3);
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(125,211,252,0.45)' : 'rgba(255,255,255,0.8)';
    ctx.stroke();

    // 建筑与地标
    for (const building of BUILDINGS) {
      const color = BUILDING_COLORS[building.kind];
      ctx.fillStyle = isNight ? hexAlpha(color, 0.34) : hexAlpha(color, 0.52);
      roundedRect(
        ctx,
        x(building.x),
        y(building.y),
        w(building.w),
        h(building.h),
        2,
      );
      ctx.fill();
      ctx.strokeStyle = isNight ? hexAlpha(color, 0.78) : color;
      ctx.lineWidth = 1;
      ctx.stroke();
      // 屋顶亮带，让建筑有体积感
      ctx.fillStyle = isNight ? hexAlpha(color, 0.52) : hexAlpha(color, 0.78);
      ctx.fillRect(x(building.x), y(building.y), w(building.w), Math.max(1.5, h(building.h) * 0.32));
    }

    // 树木小点（按树种区分：橡树/松树绿、枫树金橙、樱花柔粉）
    for (const tree of TREES) {
      if (tree.variant === 'maple') {
        ctx.fillStyle = isNight ? 'rgba(217, 132, 62, 0.56)' : 'rgba(212, 120, 40, 0.78)';
      } else if (tree.variant === 'blossom') {
        ctx.fillStyle = isNight ? 'rgba(218, 126, 162, 0.56)' : 'rgba(232, 138, 172, 0.80)';
      } else if (tree.variant === 'pine') {
        ctx.fillStyle = isNight ? 'rgba(54, 124, 92, 0.54)' : 'rgba(38, 96, 56, 0.72)';
      } else {
        ctx.fillStyle = isNight ? 'rgba(74, 155, 119, 0.50)' : 'rgba(58, 124, 54, 0.68)';
      }
      ctx.beginPath();
      ctx.arc(x(tree.x), y(tree.y), Math.max(1.4, w(tree.r) * 0.58), 0, Math.PI * 2);
      ctx.fill();
    }

    // 地图描边
    ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.18)' : 'rgba(35,45,35,0.28)';
    ctx.lineWidth = 1;
    roundedRect(ctx, x(0) + 0.5, y(0) + 0.5, w(TOWN_W) - 1, h(TOWN_H) - 1, 3);
    ctx.stroke();

    // 指北针
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 8px system-ui, sans-serif';
    ctx.fillStyle = isNight ? 'rgba(243,239,231,0.72)' : 'rgba(36,31,25,0.62)';
    ctx.fillText('N', width - 12, 12);
    ctx.beginPath();
    ctx.moveTo(width - 12, 4);
    ctx.lineTo(width - 15, 9);
    ctx.lineTo(width - 9, 9);
    ctx.closePath();
    ctx.fill();
  }
}
