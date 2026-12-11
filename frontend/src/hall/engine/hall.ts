/**
 * 按蓝图把殿堂搭出来：静态几何按材质角色合并成少量网格，
 * 碰撞体与灯光各自建实体。
 */
import * as pc from 'playcanvas';
import { buildSceneGeometry } from '../kit/meshgen';
import type { BlockPart, HallBlueprint, LightDef } from '../types';
import { meshEntity, meshFromRaw } from './geometry';
import { hexColor, type MaterialLibrary } from './materials';

/** 不投射阴影的角色（否则天花板会把整座殿堂罩在阴影里） */
const NO_SHADOW_ROLES = new Set(['floor', 'carpet', 'ceiling', 'sky', 'light']);

export interface BuiltHall {
  root: pc.Entity;
}

function addLight(root: pc.Entity, def: LightDef): void {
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
  }
  root.addChild(entity);
}

export function buildHall(app: pc.Application, lib: MaterialLibrary, blueprint: HallBlueprint): BuiltHall {
  const device = app.graphicsDevice;
  const root = new pc.Entity(`hall-${blueprint.key}`);
  const tileOf = (part: BlockPart): number => part.tile ?? lib.tileOf(part.role, blueprint.theme);
  const { groups, colliders } = buildSceneGeometry(blueprint.blocks, tileOf);

  for (const { role, mesh } of groups) {
    const pcMesh = meshFromRaw(device, mesh);
    const entity = meshEntity(`hall-${role}`, pcMesh, lib.role(role, blueprint.theme), {
      castShadows: !NO_SHADOW_ROLES.has(role),
    });
    root.addChild(entity);
  }

  for (const { def, pos, rot } of colliders) {
    const entity = new pc.Entity('collider');
    entity.setPosition(pos[0], pos[1], pos[2]);
    entity.setEulerAngles(rot[0], rot[1], rot[2]);
    if (def.shape === 'box') {
      entity.addComponent('collision', {
        type: 'box',
        halfExtents: new pc.Vec3(def.size[0] / 2, def.size[1] / 2, def.size[2] / 2),
      });
    } else {
      entity.addComponent('collision', {
        type: 'cylinder',
        radius: def.size[0] / 2,
        height: def.size[1],
      });
    }
    entity.addComponent('rigidbody', { type: pc.BODYTYPE_STATIC, friction: 0.4 });
    root.addChild(entity);
  }

  for (const light of blueprint.lights) addLight(root, light);

  app.root.addChild(root);
  return { root };
}
