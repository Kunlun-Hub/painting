/**
 * 公共展厅：古典暖金殿堂。
 *
 * 26m 宽 × 10m 高 × 48m 深，中间一条柱廊，两侧墙上各挂 6 幅画。
 * 两端各有一道门：入口门通向上一页，尽头门通向下一页。
 */
import {
  beam,
  bench,
  carpetRunner,
  ceilingSlab,
  column,
  doorway,
  floorSlab,
  pedestal,
  planter,
  sculptureOrbits,
  skylight,
  stanchionPair,
  wallLamp,
  wallPanel,
} from '../kit/blocks';
import type { ArtSlot, BlockPlacement, HallBlueprint, LightDef } from '../types';

const W = 26;
const H = 10;
const D = 48;

/** 侧墙画作：z 在柱子之间，左右各 6 幅 */
const SIDE_Z = [-15, -9, -3, 3, 9, 15];
const DOOR_W = 5;
const DOOR_H = 5.6;

function sideSlots(): ArtSlot[] {
  const slots: ArtSlot[] = [];
  for (const z of SIDE_Z) {
    slots.push({ pos: [-12.88, 2.9, z], rotY: 90, maxWidth: 3.0, maxHeight: 2.1 });
  }
  for (const z of SIDE_Z) {
    slots.push({ pos: [12.88, 2.9, z], rotY: -90, maxWidth: 3.0, maxHeight: 2.1 });
  }
  return slots;
}

function blocks(): BlockPlacement[] {
  const list: BlockPlacement[] = [];

  // 地面与地毯
  list.push({ block: floorSlab({ w: W, d: D }), pos: [0, 0, 0] });
  list.push({ block: carpetRunner({ w: 5.5, d: 40 }), pos: [0, 0, 0] });

  // 侧墙：墙板长边沿 Z，正面朝房间内侧
  list.push({ block: wallPanel({ w: D, h: H, wainscot: 1.2 }), pos: [-13, 0, 0], rotY: 90 });
  list.push({ block: wallPanel({ w: D, h: H, wainscot: 1.2 }), pos: [13, 0, 0], rotY: -90 });

  // 前后墙：中间留门洞，两侧各 10.5m 墙板，门洞上方补过梁墙
  const panelW = (W - DOOR_W) / 2;
  const panelX = DOOR_W / 2 + panelW / 2;
  const doorTop = DOOR_H + 0.45;
  for (const z of [-D / 2, D / 2]) {
    const rotY = z < 0 ? 0 : 180;
    list.push({ block: wallPanel({ w: panelW, h: H, wainscot: 1.2 }), pos: [-panelX, 0, z], rotY });
    list.push({ block: wallPanel({ w: panelW, h: H, wainscot: 1.2 }), pos: [panelX, 0, z], rotY });
    list.push({
      block: wallPanel({ w: DOOR_W + 1.6, h: H - doorTop, wainscot: 0 }),
      pos: [0, doorTop, z],
      rotY,
    });
  }

  // 两端门洞
  list.push({ block: doorway({ w: DOOR_W, h: DOOR_H }), pos: [0, 0, -D / 2], rotY: 0 });
  list.push({ block: doorway({ w: DOOR_W, h: DOOR_H }), pos: [0, 0, D / 2], rotY: 180 });

  // 两排立柱
  for (const x of [-7, 7]) {
    for (const z of [-18, -12, -6, 0, 6, 12, 18]) {
      list.push({ block: column({ h: 8, r: 0.55 }), pos: [x, 0, z] });
    }
  }

  // 纵向主梁与横向次梁
  for (const x of [-7, 7]) {
    list.push({ block: beam({ length: 40, h: 0.7, w: 0.6 }), pos: [x, 8, 0] });
  }
  for (const z of [-18, -6, 6, 18]) {
    list.push({ block: beam({ length: 14, h: 0.55, w: 0.5 }), pos: [0, 8.7, z], rotY: 90 });
  }

  // 天花板与天窗
  list.push({ block: ceilingSlab({ w: W, d: D }), pos: [0, H, 0] });
  for (const z of [-16, -8, 0, 8, 16]) {
    list.push({ block: skylight({ w: 7, d: 5, bars: 2 }), pos: [0, H, z] });
  }

  // 中央雕塑
  list.push({ block: pedestal({ w: 1.4, h: 1 }), pos: [0, 0, 0] });
  list.push({ block: sculptureOrbits(), pos: [0, 1, 0] });
  list.push({ block: stanchionPair({ gap: 2.2 }), pos: [0, 0, -1.9] });
  list.push({ block: stanchionPair({ gap: 2.2 }), pos: [0, 0, 1.9] });
  list.push({ block: stanchionPair({ gap: 2.2 }), pos: [-1.9, 0, 0], rotY: 90 });
  list.push({ block: stanchionPair({ gap: 2.2 }), pos: [1.9, 0, 0], rotY: 90 });

  // 长凳
  list.push({ block: bench({ length: 2.4 }), pos: [-3.6, 0, -9], rotY: 90 });
  list.push({ block: bench({ length: 2.4 }), pos: [3.6, 0, 9], rotY: 90 });

  // 入口盆栽
  for (const x of [-10.5, 10.5]) {
    for (const z of [-21, 21]) {
      list.push({ block: planter(), pos: [x, 0, z] });
    }
  }

  // 画作之间的壁灯
  for (const z of SIDE_Z) {
    list.push({ block: wallLamp(), pos: [-12.92, 4.85, z], rotY: 90 });
    list.push({ block: wallLamp(), pos: [12.92, 4.85, z], rotY: -90 });
  }

  return list;
}

function lights(): LightDef[] {
  const list: LightDef[] = [
    {
      type: 'directional',
      pos: [0, 22, 4],
      rot: [-62, 32, 0],
      color: '#ffe4bb',
      intensity: 0.55,
      castShadow: true,
    },
    {
      type: 'spot',
      pos: [0, 7.2, 0.4],
      rot: [-88, 0, 0],
      color: '#ffe1ae',
      intensity: 1.6,
      range: 14,
      innerCone: 20,
      outerCone: 34,
    },
  ];
  for (const z of [-16, -8, 0, 8, 16]) {
    list.push({
      type: 'omni',
      pos: [0, 8.4, z],
      color: '#ffd8a0',
      intensity: 0.32,
      range: 17,
    });
  }
  return list;
}

export function publicHallBlueprint(): HallBlueprint {
  return {
    key: 'public',
    title: '公共展厅',
    subtitle: 'AND888 · 殿堂画廊',
    theme: 'grand',
    size: [W, H, D],
    blocks: blocks(),
    slots: sideSlots(),
    doors: [
      { pos: [0, 0, -D / 2], rotY: 0, width: DOOR_W, height: DOOR_H, kind: 'next' },
      { pos: [0, 0, D / 2], rotY: 180, width: DOOR_W, height: DOOR_H, kind: 'prev' },
    ],
    lights: lights(),
    ambient: '#7a6448',
    ambientIntensity: 0.55,
    fog: { color: '#2a211a', start: 34, end: 78 },
    spawn: { pos: [0, 0, 20], yaw: 180 },
  };
}
