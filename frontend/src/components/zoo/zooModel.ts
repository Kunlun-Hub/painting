// 抽象动物园的纯数据模型与几何逻辑，与 Vue 组件解耦，便于单测。

export interface ZooItem {
  id: number;
  title: string;
  author: string;
  like_count: number;
  dislike_count: number;
  blessed_until: number | null;
  follower_until: number | null;
  image_url: string;
}

export type CreatureState = 'walk' | 'flying' | 'stunned';

export interface Creature {
  id: number;
  title: string;
  author: string;
  imageUrl: string;
  likeCount: number;
  /** 是否王者（赞最多） */
  isKing: boolean;
  /** 是否乌云倒霉蛋（踩最多） */
  isCursed: boolean;
  dislikeCount: number;

  /** 是否处于「王的祝福」保护中 */
  blessed: boolean;
  /** 祝福到期时间（毫秒）；0 表示没有 */
  blessedUntil: number;

  /** 是否是「王的跟班」 */
  isFollower: boolean;
  /** 跟班到期时间（毫秒）；0 表示不是 */
  followerUntil: number;
  /** 贴贴后的 40 秒金光是否生效 */
  followerGlow: boolean;
  /** 金光结束时间（毫秒） */
  glowUntil: number;
  /** 金光结束后先离开王身边，避免原地无缝续光 */
  cuddleCooldown: number;
  /** 金光期间锁定的追击目标 id */
  followTargetId: number | null;

  w: number;
  h: number;
  /** 当前坐标（板内像素，左上角） */
  x: number;
  y: number;
  /** 巡逻速度（px/s） */
  vx: number;
  /** 朝向：1 向右，-1 向左 */
  dir: 1 | -1;

  /** 果冻挤压相位 */
  phase: number;
  bobPhase: number;
  bobSpeed: number;

  state: CreatureState;

  // ---- 飞行（抛物线飞向随机落点）----
  /** 飞行起点 */
  flyFromX: number;
  flyFromY: number;
  /** 飞行终点（随机落点） */
  flyToX: number;
  flyToY: number;
  /** 飞行总时长（秒） */
  flyDuration: number;
  /** 已飞行时间 */
  flyElapsed: number;
  /** 飞行最高点额外抬升（px） */
  flyArc: number;
  /** 旋转 */
  spin: number;
  spinV: number;

  /** 眩晕剩余秒数 */
  stunLeft: number;
  /** 眩晕总时长（用于进度） */
  stunTotal: number;
  /** 落地回弹的压扁量 */
  landSquash: number;
  /** 被踢冷却（避免连续踢同一只） */
  kickCooldown: number;
  /** 王者当前锁定的目标 id（避免每帧换目标导致来回横跳） */
  targetId: number | null;

  // ---- 踢击动作（王者踢出瞬间的拉伸）----
  /** 踢击动作剩余秒数（0 表示没有在踢） */
  kickAnimLeft: number;
  /** 踢击方向：1 向右，-1 向左 */
  kickAnimDir: number;
}

/** 王者速度：全场最慢 */
export const KING_SPEED = 14;
/** 跟班速度：比王者稍快，能追上王贴贴 */
export const FOLLOWER_SPEED = 18;
/** 贴贴后的金光持续 40 秒 */
export const FOLLOWER_GLOW_MS = 40_000;

/**
 * 王者粒子：预先算好每个光点的方向、距离、延迟、大小。
 *
 * 关键：位移不能用 % —— translate 的百分比相对「元素自身尺寸」，
 * 粒子只有几 px，56% 就是 2px，几乎不动。
 * 也不宜用固定 px —— 生物尺寸在不同屏幕上差别很大。
 *
 * 解法：用 CSS 自定义属性 --r（粒子散射半径，由生物尺寸决定），
 * 粒子位移用 calc() 结合三角函数算出的方向系数。
 */
export function buildParticleList(
  count = 56,
  size: { min: number; max: number } = { min: 4, max: 8 },
): Array<{ id: number; style: Record<string, string> }> {
  const list: Array<{ id: number; style: Record<string, string> }> = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (360 / count) * i + (Math.random() - 0.5) * 14;
    const rad = (angle * Math.PI) / 180;
    const len = 0.65 + Math.random() * 0.45;
    const cx = Math.cos(rad) * len;
    const cy = Math.sin(rad) * len;

    list.push({
      id: i,
      style: {
        '--cx': cx.toFixed(3),
        '--cy': cy.toFixed(3),
        '--delay': `${(Math.random() * 2.4).toFixed(2)}s`,
        '--duration': `${(2.4 + Math.random() * 1.6).toFixed(2)}s`,
        '--size': `${(size.min + Math.random() * (size.max - size.min)).toFixed(1)}px`,
        '--peak': `${(0.78 + Math.random() * 0.22).toFixed(2)}`,
      },
    });
  }
  return list;
}

/** 乌云下的雨滴：位置 / 延迟 / 时长随机，避免整齐划一 */
export function buildRainDrops(count = 9): Array<{ id: number; style: Record<string, string> }> {
  const drops: Array<{ id: number; style: Record<string, string> }> = [];
  for (let i = 0; i < count; i += 1) {
    drops.push({
      id: i,
      style: {
        left: `${(6 + Math.random() * 88).toFixed(1)}%`,
        '--delay': `${(Math.random() * 0.9).toFixed(2)}s`,
        '--duration': `${(0.6 + Math.random() * 0.5).toFixed(2)}s`,
        '--length': `${(9 + Math.random() * 7).toFixed(0)}px`,
      },
    });
  }
  return drops;
}

/** 生物显示尺寸：手机更小，避免挤在一起看不清 */
export function targetSize(boardH: number, viewportWidth = window.innerWidth): number {
  if (viewportWidth <= 760) {
    return Math.max(48, Math.min(88, boardH * 0.26));
  }
  return Math.max(80, Math.min(170, boardH * 0.34));
}

/**
 * 读图片里「不透明像素」的包围盒（归一化到 0~1）。
 * 涂鸦图的画布四周是透明的，王冠要贴着真正画出来的内容放。
 */
export interface ContentBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
}

export function imageContentBounds(img: HTMLImageElement): ContentBounds | null {
  try {
    const sampleW = Math.min(128, img.naturalWidth);
    if (!sampleW) return null;
    const sampleH = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * sampleW));
    const canvas = document.createElement('canvas');
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let minX = sampleW;
    let minY = sampleH;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < sampleH; y += 1) {
      for (let x = 0; x < sampleW; x += 1) {
        if (data[(y * sampleW + x) * 4 + 3] > 24) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0 || maxY < 0) return null;
    return {
      left: minX / sampleW,
      right: (maxX + 1) / sampleW,
      top: minY / sampleH,
      bottom: (maxY + 1) / sampleH,
      centerX: (minX + maxX + 1) / 2 / sampleW,
      centerY: (minY + maxY + 1) / 2 / sampleH,
    };
  } catch {
    // 跨域图片会污染 canvas，拿不到像素就退回默认位置
    return null;
  }
}

/** 圣盾按涂鸦实际内容包围盒定直径，紧贴边缘 */
export function applyShieldGeometry(
  shield: HTMLElement,
  img: HTMLImageElement | null,
  w: number,
  h: number,
): void {
  const bounds = img ? imageContentBounds(img) : null;
  let d = Math.max(w, h) * 1.06;
  let cx = w / 2;
  let cy = h / 2;
  if (bounds) {
    const contentW = (bounds.right - bounds.left) * w;
    const contentH = (bounds.bottom - bounds.top) * h;
    d = Math.max(contentW, contentH) * 1.06;
    cx = bounds.centerX * w;
    cy = bounds.centerY * h;
  }
  shield.style.width = `${d.toFixed(1)}px`;
  shield.style.height = `${d.toFixed(1)}px`;
  shield.style.left = `${cx.toFixed(1)}px`;
  shield.style.top = `${cy.toFixed(1)}px`;
}

/** 王者 / 乌云倒霉蛋的评选；两者不共存 */
export function pickRoles(list: ZooItem[]): { kingId: number | null; cursedId: number | null } {
  let cursed: ZooItem | null = null;
  for (const item of list) {
    const d = item.dislike_count ?? 0;
    if (d > 0 && (!cursed || d > (cursed.dislike_count ?? 0))) cursed = item;
  }

  let best: ZooItem | null = null;
  for (const item of list) {
    if (cursed && item.id === cursed.id) continue;
    if (!best || item.like_count > best.like_count) best = item;
  }

  return {
    kingId: best ? best.id : null,
    cursedId: cursed ? cursed.id : null,
  };
}

/** 两矩形是否重叠（留一点宽容度） */
export function overlap(a: Creature, b: Creature): boolean {
  const pad = 6;
  return (
    a.x < b.x + b.w - pad &&
    a.x + a.w > b.x + pad &&
    a.y < b.y + b.h - pad &&
    a.y + a.h > b.y + pad
  );
}

/** 把 target 踢飞：固定时长内沿抛物线飞到随机落点 */
export function kick(target: Creature, kicker: Creature, boardW: number, boardH: number): void {
  const dx = target.x + target.w / 2 - (kicker.x + kicker.w / 2);
  const dirSign = dx >= 0 ? 1 : -1;

  const maxX = Math.max(0, boardW - target.w);
  const maxY = Math.max(0, boardH - target.h - 12);

  const forward = Math.random() < 0.6;
  let landX: number;
  if (forward) {
    const travel = boardW * (0.3 + Math.random() * 0.45);
    landX = target.x + dirSign * travel;
  } else {
    landX = Math.random() * maxX;
  }
  landX = Math.max(2, Math.min(maxX, landX));

  let landY = 8 + Math.random() * (maxY - 8);
  if (Math.abs(landX - kicker.x) < kicker.w && Math.abs(landY - kicker.y) < kicker.h) {
    landY = Math.min(maxY, kicker.y + kicker.h + 30);
  }

  const distance = Math.hypot(landX - target.x, landY - target.y);

  target.flyFromX = target.x;
  target.flyFromY = target.y;
  target.flyToX = landX;
  target.flyToY = landY;
  target.flyDuration = Math.max(0.65, Math.min(1.35, 0.6 + distance / 1200));
  target.flyElapsed = 0;
  target.flyArc = Math.max(40, distance * (0.18 + Math.random() * 0.17));
  target.spin = 0;
  const turns = 1 + Math.random() * 2;
  target.spinV = ((Math.random() > 0.5 ? 1 : -1) * turns * Math.PI * 2) / target.flyDuration;
  target.state = 'flying';
  target.kickCooldown = 3;

  kicker.kickAnimLeft = 0.26;
  kicker.kickAnimDir = dirSign;
}

/** 朝目标移动（2D，用于追王 / 追踢目标） */
export function moveToward(c: Creature, target: Creature, speed: number, dt: number): void {
  const targetX = target.x + target.w / 2 - c.w / 2;
  const targetY = target.y + target.h / 2 - c.h / 2;
  const dx = targetX - c.x;
  const dy = targetY - c.y;
  const dist = Math.hypot(dx, dy) || 1;
  c.dir = dx >= 0 ? 1 : -1;
  const step = Math.min(dist, speed * dt);
  c.x += (dx / dist) * step;
  c.y += (dy / dist) * step;
}

/** 远离目标移动（金光结束后先离开王，避免原地无缝续光） */
export function moveAway(c: Creature, target: Creature, speed: number, dt: number): void {
  const dx = c.x + c.w / 2 - (target.x + target.w / 2);
  const dy = c.y + c.h / 2 - (target.y + target.h / 2);
  const dist = Math.hypot(dx, dy) || 1;
  c.dir = dx >= 0 ? 1 : -1;
  const step = speed * dt;
  c.x += (dx / dist) * step;
  c.y += (dy / dist) * step;
}