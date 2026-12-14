/**
 * 按蓝图把殿堂搭出来：静态几何按材质角色合并成少量网格，
 * 碰撞体注册到纯 TS PhysicsWorld，灯光按蓝图创建。
 */
import * as pc from 'playcanvas';
import { buildSceneGeometry } from '../kit/meshgen';
import type { BlockPart, HallBlueprint, LightDef } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import { hexColor, type MaterialLibrary } from './materials';
import type { PhysicsWorld } from './physics';
import { HALL_QUALITY_PROFILES } from './quality';

/** 不投射阴影的角色（否则天花板会把整座殿堂罩在阴影里） */
const NO_SHADOW_ROLES = new Set(['floor', 'carpet', 'ceiling', 'sky', 'light']);

export interface BuiltHall {
  root: pc.Entity;
  /** 展厅主方向光（用于静态阴影单帧烘焙及低档唯一主光） */
  mainLight: pc.LightComponent;
  /** 是否属于蓝图自带的方向光（私人展厅无原生方向光时由补建的轻量方向光在低档接管） */
  hasNativeDirectional: boolean;
}

function addLight(root: pc.Entity, def: LightDef): pc.LightComponent {
  const entity = new pc.Entity(`light-${def.type}`);
  entity.setPosition(def.pos[0], def.pos[1], def.pos[2]);
  if (def.rot) entity.setEulerAngles(def.rot[0], def.rot[1], def.rot[2]);
  const light = entity.addComponent('light', {
    type: def.type,
    color: hexColor(def.color),
    intensity: def.intensity,
    range: def.range ?? 30,
    castShadows: def.castShadow ?? false,
  }) as pc.LightComponent;
  if (def.type === 'spot') {
    light.innerConeAngle = def.innerCone ?? 22;
    light.outerConeAngle = def.outerCone ?? 38;
  }
  if (def.type === 'directional' && def.castShadow) {
    light.shadowResolution = 2048;
    light.shadowDistance = 70;
    light.shadowBias = 0.25;
    light.normalOffsetBias = 0.06;
    light.shadowType = pc.SHADOW_PCF3;
    // 静态阴影单帧烘焙：建厅及画框布局变化时各烘 1 帧，平时 0 阴影开销
    light.shadowUpdateMode = pc.SHADOWUPDATE_THISFRAME;
  }
  root.addChild(entity);
  return light;
}

export function buildHall(
  app: pc.Application,
  lib: MaterialLibrary,
  blueprint: HallBlueprint,
  physics: PhysicsWorld,
): BuiltHall {
  const device = app.graphicsDevice;
  const root = new pc.Entity(`hall-${blueprint.key}`);
  const detail = HALL_QUALITY_PROFILES[lib.getQuality()].meshDetail;
  const tileOf = (part: BlockPart): number => part.tile ?? lib.tileOf(part.role, blueprint.theme);
  const { groups, colliders } = buildSceneGeometry(blueprint.blocks, tileOf, detail);

  for (const { role, mesh } of groups) {
    const pcMesh = meshFromRaw(device, mesh);
    const entity = meshEntity(`hall-${role}`, pcMesh, lib.role(role, blueprint.theme), {
      castShadows: !NO_SHADOW_ROLES.has(role),
    });
    root.addChild(entity);
  }

  for (const { def, pos, rot } of colliders) {
    if (def.shape === 'box') {
      physics.addBoxFromTransform(pos, def.size, rot[1]);
    } else {
      physics.addCylinderFromTransform(pos, def.size[0] / 2, def.size[1]);
    }
  }

  // 展厅水平边界限位（兜底，避免极端情况穿出外墙）
  const [w, , d] = blueprint.size;
  physics.setBounds({
    minX: -w / 2,
    maxX: w / 2,
    minZ: -d / 2,
    maxZ: d / 2,
  });

  let directionalLight: pc.LightComponent | null = null;
  for (const lightDef of blueprint.lights) {
    const comp = addLight(root, lightDef);
    if (lightDef.type === 'directional' && !directionalLight) {
      directionalLight = comp;
    }
  }

  const hasNativeDirectional = directionalLight !== null;
  if (!directionalLight) {
    // 私人展厅等没有原生方向光的蓝图：挂一盏轻量无阴影方向光，低档关闭全部点/聚光时作为唯一主光
    const fallback = new pc.Entity('light-directional-fallback');
    fallback.setEulerAngles(-58, 28, 0);
    directionalLight = fallback.addComponent('light', {
      type: 'directional',
      color: hexColor('#ffe6be'),
      intensity: 0.72,
      castShadows: false,
      enabled: false,
    }) as pc.LightComponent;
    root.addChild(fallback);
  }

  app.root.addChild(root);
  return { root, mainLight: directionalLight, hasNativeDirectional };
}
