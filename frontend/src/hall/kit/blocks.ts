/**
 * 积木块库（纯数据）。
 *
 * 每个工厂函数返回一块积木：若干几何部件 + 可选碰撞体。
 * 约定：
 *  - 原点在底面中心；
 *  - +Z 是「正面」（墙板、门洞、画框的正面朝 +Z）；
 *  - 尺寸单位是米。
 * 搭殿堂时只需要在蓝图里摆放这些积木。
 */
import type { BlockDef, BlockPart, ColliderDef, MaterialRole, Vec3Tuple } from '../types';

type PartExtra = Partial<Omit<BlockPart, 'shape' | 'size' | 'pos' | 'role'>>;

function box(size: Vec3Tuple, pos: Vec3Tuple, role: MaterialRole, extra: PartExtra = {}): BlockPart {
  return { shape: 'box', size, pos, role, ...extra };
}

function cyl(diameter: number, height: number, pos: Vec3Tuple, role: MaterialRole, extra: PartExtra = {}): BlockPart {
  return { shape: 'cylinder', size: [diameter, height, diameter], pos, role, ...extra };
}

function ball(diameter: number, pos: Vec3Tuple, role: MaterialRole, extra: PartExtra = {}): BlockPart {
  return { shape: 'sphere', size: [diameter, diameter, diameter], pos, role, ...extra };
}

function ring(ringDiameter: number, tubeDiameter: number, pos: Vec3Tuple, role: MaterialRole, extra: PartExtra = {}): BlockPart {
  return { shape: 'torus', size: [ringDiameter, tubeDiameter, ringDiameter], pos, role, ...extra };
}

function boxCollider(size: Vec3Tuple, pos: Vec3Tuple): ColliderDef {
  return { shape: 'box', size, pos };
}

/** 地台：顶面在 y=0 */
export function floorSlab(opts: { w: number; d: number; thickness?: number }): BlockDef {
  const t = opts.thickness ?? 0.4;
  return {
    name: 'floor',
    label: '地台',
    size: [opts.w, t, opts.d],
    parts: [box([opts.w, t, opts.d], [0, -t / 2, 0], 'floor', { castShadow: false })],
    colliders: [boxCollider([opts.w, t, opts.d], [0, -t / 2, 0])],
  };
}

/** 地毯：铺在地面上的一条 */
export function carpetRunner(opts: { w: number; d: number }): BlockDef {
  return {
    name: 'carpet',
    label: '地毯',
    size: [opts.w, 0.02, opts.d],
    parts: [box([opts.w, 0.02, opts.d], [0, 0.011, 0], 'carpet', { castShadow: false })],
  };
}

export interface WallOptions {
  w: number;
  h: number;
  /** 墙厚，默认 0.5 */
  t?: number;
  /** 护墙板高度，0 表示不要 */
  wainscot?: number;
  /** 顶部檐口，默认有 */
  cornice?: boolean;
}

/** 墙板：正面在 z=0，墙体向 -Z 方向延伸 */
export function wallPanel(opts: WallOptions): BlockDef {
  const t = opts.t ?? 0.5;
  const wh = opts.wainscot ?? 1.1;
  const parts: BlockPart[] = [box([opts.w, opts.h, t], [0, opts.h / 2, -t / 2], 'wall')];
  if (wh > 0) {
    parts.push(box([opts.w, wh, 0.06], [0, wh / 2, 0.03], 'wainscot'));
    parts.push(box([opts.w, 0.08, 0.1], [0, wh + 0.04, 0.05], 'trim'));
    parts.push(box([opts.w, 0.16, 0.09], [0, 0.08, 0.045], 'trim'));
  }
  if (opts.cornice !== false) {
    parts.push(box([opts.w, 0.28, 0.22], [0, opts.h - 0.14, 0.11], 'trim'));
    parts.push(box([opts.w, 0.14, 0.34], [0, opts.h - 0.07, 0.17], 'trim'));
  }
  return {
    name: 'wall',
    label: '墙板',
    size: [opts.w, opts.h, t + 0.34],
    parts,
    colliders: [boxCollider([opts.w, opts.h, t + 0.1], [0, opts.h / 2, -t / 2 + 0.05])],
  };
}

/** 立柱：方形柱础 + 圆柱身 + 柱头 */
export function column(opts: { h?: number; r?: number } = {}): BlockDef {
  const h = opts.h ?? 8;
  const r = opts.r ?? 0.55;
  const shaftH = h - 1.3;
  const parts: BlockPart[] = [
    box([r * 2.9, 0.3, r * 2.9], [0, 0.15, 0], 'column'),
    ring(r * 2.3, 0.22, [0, 0.41, 0], 'trim'),
    cyl(r * 2, shaftH, [0, 0.52 + shaftH / 2, 0], 'column'),
    ring(r * 2.1, 0.2, [0, 0.52 + shaftH + 0.1, 0], 'trim'),
    cyl(r * 2.5, 0.28, [0, 0.52 + shaftH + 0.34, 0], 'column'),
    box([r * 2.9, 0.3, r * 2.9], [0, h - 0.15, 0], 'column'),
  ];
  return {
    name: 'column',
    label: '立柱',
    size: [r * 2.9, h, r * 2.9],
    parts,
    colliders: [{ shape: 'cylinder', size: [r * 2.6, h, r * 2.6], pos: [0, h / 2, 0] }],
  };
}

/** 拱门：两根方墩 + 半圆拱 + 顶部横梁 */
export function archGate(opts: { span?: number; h?: number; depth?: number; pier?: number } = {}): BlockDef {
  const span = opts.span ?? 4;
  const h = opts.h ?? 5.2;
  const depth = opts.depth ?? 0.7;
  const pier = opts.pier ?? 0.7;
  const spring = h - span / 2 - pier;
  const rc = span / 2 + pier / 2;
  const segments = 12;
  const segLen = ((Math.PI * rc) / segments) * 1.08;
  const parts: BlockPart[] = [];
  const half = span / 2 + pier / 2;
  for (const side of [-1, 1]) {
    parts.push(box([pier, spring, depth], [side * half, spring / 2, 0], 'column'));
    parts.push(box([pier + 0.16, 0.2, depth + 0.16], [side * half, 0.1, 0], 'accent'));
    parts.push(box([pier + 0.12, 0.16, depth + 0.12], [side * half, spring - 0.08, 0], 'trim'));
  }
  for (let i = 0; i < segments; i++) {
    const theta = ((i + 0.5) / segments) * Math.PI;
    parts.push(
      box(
        [segLen, pier, depth],
        [Math.cos(theta) * rc, spring + Math.sin(theta) * rc, 0],
        'column',
        { rot: [0, 0, (theta * 180) / Math.PI + 90] },
      ),
    );
  }
  const top = span + pier * 2 + 0.5;
  parts.push(box([top, 0.45, depth + 0.12], [0, h + 0.225, 0], 'column'));
  parts.push(box([top + 0.2, 0.12, depth + 0.24], [0, h + 0.51, 0], 'trim'));
  return {
    name: 'arch',
    label: '拱门',
    size: [top + 0.2, h + 0.57, depth + 0.24],
    parts,
    colliders: [
      boxCollider([pier, spring, depth], [-half, spring / 2, 0]),
      boxCollider([pier, spring, depth], [half, spring / 2, 0]),
      boxCollider([top, 0.45, depth], [0, h + 0.225, 0]),
    ],
  };
}

/** 门洞：门扇向 +Z（室内）敞开，门洞里是发光门廊 */
export function doorway(opts: { w?: number; h?: number; depth?: number } = {}): BlockDef {
  const w = opts.w ?? 3;
  const h = opts.h ?? 4.4;
  const depth = opts.depth ?? 0.6;
  const leafLen = w / 2 - 0.03;
  const leafH = h - 0.08;
  // 门扇绕门轴转开：左扇 -100°，右扇 -80°，都朝向 +Z
  const leftDir: [number, number] = [Math.cos((-100 * Math.PI) / 180), -Math.sin((-100 * Math.PI) / 180)];
  const rightDir: [number, number] = [Math.cos((-80 * Math.PI) / 180), -Math.sin((-80 * Math.PI) / 180)];
  const parts: BlockPart[] = [
    box([0.4, h + 0.45, depth], [-(w / 2 + 0.2), (h + 0.45) / 2, -depth / 2], 'column'),
    box([0.4, h + 0.45, depth], [w / 2 + 0.2, (h + 0.45) / 2, -depth / 2], 'column'),
    box([w + 0.8, 0.45, depth], [0, h + 0.225, -depth / 2], 'column'),
    box([w + 1.1, 0.14, depth + 0.2], [0, h + 0.52, -depth / 2 + 0.05], 'trim'),
    box([w + 0.8, 0.06, depth + 0.3], [0, 0.03, -depth / 2], 'accent'),
    box([w, h, 0.06], [0, h / 2, -depth / 2], 'dark', { castShadow: false }),
    box(
      [leafLen, leafH, 0.1],
      [-w / 2 + (leftDir[0] * leafLen) / 2, leafH / 2 + 0.04, 0.05 + (leftDir[1] * leafLen) / 2],
      'wainscot',
      { rot: [0, -100, 0] },
    ),
    box(
      [leafLen, leafH, 0.1],
      [w / 2 + (rightDir[0] * leafLen) / 2, leafH / 2 + 0.04, 0.05 + (rightDir[1] * leafLen) / 2],
      'wainscot',
      { rot: [0, -80, 0] },
    ),
  ];
  return {
    name: 'doorway',
    label: '门洞',
    size: [w + 1.1, h + 0.6, depth + 0.3],
    parts,
    colliders: [boxCollider([w + 0.8, h + 0.45, depth], [0, (h + 0.45) / 2, -depth / 2 + 0.05])],
  };
}

/** 天花板：底面在 y=0（摆放时放到层高处） */
export function ceilingSlab(opts: { w: number; d: number }): BlockDef {
  return {
    name: 'ceiling',
    label: '天花板',
    size: [opts.w, 0.4, opts.d],
    parts: [box([opts.w, 0.4, opts.d], [0, 0.2, 0], 'ceiling', { castShadow: false })],
  };
}

/** 天窗：发光面板 + 窗棂，底面在 y=0 */
export function skylight(opts: { w: number; d: number; bars?: number }): BlockDef {
  const bars = opts.bars ?? 2;
  const parts: BlockPart[] = [
    box([opts.w, 0.06, opts.d], [0, -0.03, 0], 'sky', { castShadow: false }),
    box([opts.w + 0.24, 0.16, 0.12], [0, -0.08, opts.d / 2], 'trim', { castShadow: false }),
    box([opts.w + 0.24, 0.16, 0.12], [0, -0.08, -opts.d / 2], 'trim', { castShadow: false }),
    box([0.12, 0.16, opts.d], [opts.w / 2, -0.08, 0], 'trim', { castShadow: false }),
    box([0.12, 0.16, opts.d], [-opts.w / 2, -0.08, 0], 'trim', { castShadow: false }),
  ];
  for (let i = 1; i <= bars; i++) {
    const x = -opts.w / 2 + (opts.w * i) / (bars + 1);
    parts.push(box([0.08, 0.12, opts.d], [x, -0.06, 0], 'trim', { castShadow: false }));
  }
  return {
    name: 'skylight',
    label: '天窗',
    size: [opts.w + 0.24, 0.16, opts.d + 0.24],
    parts,
  };
}

/** 横梁：沿 Z 方向延伸，底面在 y=0 */
export function beam(opts: { length: number; h?: number; w?: number }): BlockDef {
  const h = opts.h ?? 0.7;
  const w = opts.w ?? 0.6;
  return {
    name: 'beam',
    label: '横梁',
    size: [w, h, opts.length],
    parts: [box([w, h, opts.length], [0, h / 2, 0], 'column')],
  };
}

/** 展台 */
export function pedestal(opts: { w?: number; h?: number } = {}): BlockDef {
  const w = opts.w ?? 1.4;
  const h = opts.h ?? 1;
  return {
    name: 'pedestal',
    label: '展台',
    size: [w + 0.24, h, w + 0.24],
    parts: [
      box([w + 0.24, 0.14, w + 0.24], [0, 0.07, 0], 'accent'),
      box([w, h - 0.28, w], [0, h / 2, 0], 'column'),
      box([w + 0.16, 0.14, w + 0.16], [0, h - 0.07, 0], 'accent'),
    ],
    colliders: [boxCollider([w + 0.24, h, w + 0.24], [0, h / 2, 0])],
  };
}

/** 抽象雕塑「星轨」：金属球体 + 倾斜圆环，放在展台上（底面 y=0） */
export function sculptureOrbits(): BlockDef {
  return {
    name: 'sculpture-orbits',
    label: '雕塑·星轨',
    size: [1.9, 2.1, 1.9],
    parts: [
      ball(0.95, [0, 0.85, 0], 'metal'),
      ring(1.7, 0.09, [0, 0.85, 0], 'metal', { rot: [62, 0, 18] }),
      ring(1.25, 0.07, [0, 0.85, 0], 'accent', { rot: [-48, 30, -24] }),
      ball(0.3, [0.72, 1.5, 0.12], 'accent'),
      ball(0.2, [-0.55, 0.42, 0.6], 'metal'),
      cyl(0.5, 0.16, [0, 0.08, 0], 'accent'),
    ],
  };
}

/** 抽象雕塑「叠石」：几块错落的石块 */
export function sculptureStack(): BlockDef {
  return {
    name: 'sculpture-stack',
    label: '雕塑·叠石',
    size: [1.2, 2, 1.2],
    parts: [
      box([0.9, 0.5, 0.7], [0, 0.25, 0], 'column', { rot: [0, 12, 0] }),
      box([0.7, 0.55, 0.6], [0.05, 0.78, -0.03], 'accent', { rot: [0, -20, 0] }),
      box([0.55, 0.45, 0.5], [-0.04, 1.28, 0.02], 'column', { rot: [0, 34, 0] }),
      ball(0.5, [0.02, 1.78, 0], 'metal'),
    ],
  };
}

/** 长凳 */
export function bench(opts: { length?: number } = {}): BlockDef {
  const length = opts.length ?? 2.4;
  const parts: BlockPart[] = [
    box([length, 0.1, 0.6], [0, 0.45, 0], 'wainscot'),
    box([length - 0.12, 0.08, 0.5], [0, 0.54, 0], 'carpet'),
    box([0.12, 0.4, 0.5], [-(length / 2 - 0.25), 0.2, 0], 'dark'),
    box([0.12, 0.4, 0.5], [length / 2 - 0.25, 0.2, 0], 'dark'),
  ];
  return {
    name: 'bench',
    label: '长凳',
    size: [length, 0.58, 0.6],
    parts,
    colliders: [boxCollider([length, 0.58, 0.6], [0, 0.29, 0])],
  };
}

/** 围栏：两根铜柱 + 一条绒绳，沿 X 方向 */
export function stanchionPair(opts: { gap?: number } = {}): BlockDef {
  const gap = opts.gap ?? 2;
  const parts: BlockPart[] = [];
  for (const side of [-1, 1]) {
    const x = (side * gap) / 2;
    parts.push(cyl(0.34, 0.05, [x, 0.025, 0], 'metal'));
    parts.push(cyl(0.06, 0.92, [x, 0.51, 0], 'metal'));
    parts.push(ball(0.13, [x, 1.01, 0], 'metal'));
  }
  parts.push(box([gap, 0.05, 0.05], [0, 0.86, 0], 'carpet'));
  return {
    name: 'stanchion',
    label: '围栏',
    size: [gap + 0.34, 1.08, 0.34],
    parts,
    colliders: [boxCollider([gap + 0.2, 1.0, 0.2], [0, 0.5, 0])],
  };
}

/** 盆栽 */
export function planter(): BlockDef {
  return {
    name: 'planter',
    label: '盆栽',
    size: [1.2, 2.1, 1.2],
    parts: [
      cyl(0.72, 0.62, [0, 0.31, 0], 'accent'),
      cyl(0.62, 0.04, [0, 0.63, 0], 'dark'),
      ball(0.85, [0, 1.08, 0], 'plant'),
      ball(0.58, [0.3, 1.5, 0.1], 'plant'),
      ball(0.52, [-0.26, 1.56, -0.14], 'plant'),
      ball(0.46, [0.02, 1.9, 0.02], 'plant'),
    ],
    colliders: [{ shape: 'cylinder', size: [0.72, 1.0, 0.72], pos: [0, 0.5, 0] }],
  };
}

/** 壁灯：贴在墙面上，向 +Z 伸出 */
export function wallLamp(): BlockDef {
  return {
    name: 'wall-lamp',
    label: '壁灯',
    size: [0.34, 0.5, 0.5],
    parts: [
      box([0.14, 0.3, 0.04], [0, 0.15, 0.02], 'metal'),
      box([0.05, 0.05, 0.3], [0, 0.12, 0.17], 'metal'),
      ball(0.3, [0, 0.14, 0.36], 'light', { castShadow: false }),
    ],
  };
}

/** 空画框（样板间用）：背面贴墙，正面朝 +Z */
export function emptyFrame(opts: { w?: number; h?: number } = {}): BlockDef {
  const w = opts.w ?? 2.4;
  const h = opts.h ?? 1.5;
  return {
    name: 'frame',
    label: '画框',
    size: [w + 0.24, h + 0.24, 0.1],
    parts: [
      box([w + 0.24, 0.12, 0.1], [0, 0.06, 0.05], 'trim'),
      box([w + 0.24, 0.12, 0.1], [0, h + 0.18, 0.05], 'trim'),
      box([0.12, h, 0.1], [-(w / 2 + 0.06), 0.12 + h / 2, 0.05], 'trim'),
      box([0.12, h, 0.1], [w / 2 + 0.06, 0.12 + h / 2, 0.05], 'trim'),
      box([w, h, 0.02], [0, 0.12 + h / 2, 0.03], 'accent'),
    ],
  };
}

/** 铭牌底板：背面贴墙 */
export function plaqueBoard(opts: { w?: number; h?: number } = {}): BlockDef {
  const w = opts.w ?? 1.2;
  const h = opts.h ?? 0.5;
  return {
    name: 'plaque',
    label: '铭牌',
    size: [w + 0.06, h + 0.06, 0.05],
    parts: [
      box([w + 0.06, h + 0.06, 0.03], [0, h / 2, 0.015], 'trim'),
      box([w, h, 0.03], [0, h / 2, 0.035], 'dark'),
    ],
  };
}

/** 样板间里展示的积木清单 */
export const KIT_CATALOG: Array<{ block: BlockDef; note: string }> = [
  { block: floorSlab({ w: 4, d: 4 }), note: '地台（可指定宽深）' },
  { block: carpetRunner({ w: 3, d: 2 }), note: '地毯' },
  { block: wallPanel({ w: 4, h: 3.2, wainscot: 1.1 }), note: '墙板（带护墙板与檐口）' },
  { block: column({ h: 4, r: 0.4 }), note: '立柱' },
  { block: archGate({ span: 2.6, h: 3.4, pier: 0.5, depth: 0.6 }), note: '拱门' },
  { block: doorway({ w: 2.2, h: 3 }), note: '门洞' },
  { block: ceilingSlab({ w: 4, d: 3 }), note: '天花板' },
  { block: skylight({ w: 3, d: 2 }), note: '天窗' },
  { block: beam({ length: 4, h: 0.5, w: 0.45 }), note: '横梁' },
  { block: pedestal({ w: 1.2, h: 0.9 }), note: '展台' },
  { block: sculptureOrbits(), note: '雕塑·星轨' },
  { block: sculptureStack(), note: '雕塑·叠石' },
  { block: bench({ length: 2.2 }), note: '长凳' },
  { block: stanchionPair({ gap: 2 }), note: '围栏' },
  { block: planter(), note: '盆栽' },
  { block: wallLamp(), note: '壁灯' },
  { block: emptyFrame({ w: 2, h: 1.25 }), note: '画框' },
  { block: plaqueBoard({ w: 1.2, h: 0.5 }), note: '铭牌' },
];
