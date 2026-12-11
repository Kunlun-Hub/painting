/**
 * 个人展厅：一间暖光展室。
 *
 * 16m 宽 × 5.6m 高 × 22m 深，两侧各 4 幅、尽头墙 2 幅，共 10 个画位。
 * 入口门在 +Z 一端，玩家穿过门即返回公共展厅。
 */
import {
  bench,
  carpetRunner,
  ceilingSlab,
  column,
  doorway,
  floorSlab,
  pedestal,
  planter,
  sculptureStack,
  skylight,
  stanchionPair,
  wallLamp,
  wallPanel,
} from '../kit/blocks';
import type { ArtSlot, BlockPlacement, HallBlueprint, LightDef } from '../types';

const W = 16;
const H = 5.6;
const D = 22;
const DOOR_W = 3.6;
const DOOR_H = 3.8;

const SIDE_Z = [-6.6, -2.2, 2.2, 6.6];

function slots(): ArtSlot[] {
  const list: ArtSlot[] = [];
  for (const z of SIDE_Z) {
    list.push({ pos: [-7.88, 2.55, z], rotY: 90, maxWidth: 2.5, maxHeight: 1.85 });
  }
  for (const z of SIDE_Z) {
    list.push({ pos: [7.88, 2.55, z], rotY: -90, maxWidth: 2.5, maxHeight: 1.85 });
  }
  // 尽头墙两幅
  list.push({ pos: [-3.1, 2.4, -10.92], rotY: 0, maxWidth: 2.4, maxHeight: 1.75 });
  list.push({ pos: [3.1, 2.4, -10.92], rotY: 0, maxWidth: 2.4, maxHeight: 1.75 });
  return list;
}

function blocks(): BlockPlacement[] {
  const list: BlockPlacement[] = [];

  list.push({ block: floorSlab({ w: W, d: D }), pos: [0, 0, 0] });
  list.push({ block: carpetRunner({ w: 4.2, d: 18 }), pos: [0, 0, 0] });

  // 侧墙
  list.push({ block: wallPanel({ w: D, h: H, wainscot: 1.0 }), pos: [-8, 0, 0], rotY: 90 });
  list.push({ block: wallPanel({ w: D, h: H, wainscot: 1.0 }), pos: [8, 0, 0], rotY: -90 });

  // 尽头实墙
  list.push({ block: wallPanel({ w: W, h: H, wainscot: 1.0 }), pos: [0, 0, -D / 2], rotY: 0 });

  // 入口墙：中间门洞 + 两侧墙板 + 过梁
  const panelW = (W - DOOR_W) / 2;
  const panelX = DOOR_W / 2 + panelW / 2;
  const doorTop = DOOR_H + 0.45;
  for (const x of [-panelX, panelX]) {
    list.push({ block: wallPanel({ w: panelW, h: H, wainscot: 1.0 }), pos: [x, 0, D / 2], rotY: 180 });
  }
  list.push({
    block: wallPanel({ w: DOOR_W + 1.4, h: H - doorTop, wainscot: 0 }),
    pos: [0, doorTop, D / 2],
    rotY: 180,
  });
  list.push({ block: doorway({ w: DOOR_W, h: DOOR_H }), pos: [0, 0, D / 2], rotY: 180 });

  // 四角立柱
  for (const x of [-7.2, 7.2]) {
    for (const z of [-9.4, 9.4]) {
      list.push({ block: column({ h: H, r: 0.32 }), pos: [x, 0, z] });
    }
  }

  // 天花板与天窗
  list.push({ block: ceilingSlab({ w: W, d: D }), pos: [0, H, 0] });
  for (const z of [-6, 0, 6]) {
    list.push({ block: skylight({ w: 4, d: 3, bars: 2 }), pos: [0, H, z] });
  }

  // 中央雕塑
  list.push({ block: pedestal({ w: 1.1, h: 0.9 }), pos: [0, 0, -3.2] });
  list.push({ block: sculptureStack(), pos: [0, 0.9, -3.2] });
  list.push({ block: stanchionPair({ gap: 1.8 }), pos: [0, 0, -4.8] });

  // 长凳与盆栽
  list.push({ block: bench({ length: 2.0 }), pos: [5.4, 0, 5.6], rotY: 90 });
  for (const x of [-6.2, 6.2]) {
    list.push({ block: planter(), pos: [x, 0, 8.6] });
  }

  // 画作之间的壁灯
  for (const z of SIDE_Z) {
    list.push({ block: wallLamp(), pos: [-7.92, 4.15, z], rotY: 90 });
    list.push({ block: wallLamp(), pos: [7.92, 4.15, z], rotY: -90 });
  }

  return list;
}

function lights(): LightDef[] {
  const list: LightDef[] = [
    {
      type: 'spot',
      pos: [0, 4.8, -3.2],
      rot: [-88, 0, 0],
      color: '#ffe0b0',
      intensity: 1.4,
      range: 10,
      innerCone: 24,
      outerCone: 40,
    },
  ];
  for (const z of [-6, 0, 6]) {
    list.push({
      type: 'omni',
      pos: [0, 4.4, z],
      color: '#ffd6a0',
      intensity: 0.58,
      range: 13,
    });
  }
  return list;
}

export function personalHallBlueprint(): HallBlueprint {
  return {
    key: 'personal',
    title: '我的展厅',
    subtitle: 'AND888 · 私人画室',
    theme: 'studio',
    size: [W, H, D],
    blocks: blocks(),
    slots: slots(),
    doors: [{ pos: [0, 0, D / 2], rotY: 180, width: DOOR_W, height: DOOR_H, kind: 'prev' }],
    lights: lights(),
    ambient: '#6d5a45',
    ambientIntensity: 0.8,
    fog: { color: '#221c18', start: 16, end: 42 },
    spawn: { pos: [0, 0, 7.6], yaw: 180 },
  };
}
