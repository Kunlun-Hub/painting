/**
 * 其他访客的小人与昵称牌。
 * 服务端 10Hz 广播位置，这里在本地做插值，避免一卡一卡地跳。
 */
import * as pc from 'playcanvas';
import { quadMesh } from '../kit/meshgen';
import { createAvatar, type Avatar } from './avatar';
import { meshEntity, meshFromRaw } from './geometry';
import { createLabelTexture } from './labels';
import type { MaterialLibrary } from './materials';

export interface RemotePlayerState {
  id: string;
  nickname: string;
  x: number;
  y: number;
  z: number;
  /** 弧度，0 = +Z */
  yaw: number;
  moving?: boolean;
  airborne?: boolean;
  /** 隐身道具生效时其他客户端不显示 */
  hidden?: boolean;
  /** 小游戏里用玩家代表色给外套上色 */
  coatColor?: string;
}

interface RemoteEntry {
  id: string;
  root: pc.Entity;
  avatar: Avatar;
  tag: pc.Entity;
  tagMaterial: pc.StandardMaterial;
  tagTexture: pc.Texture;
  target: pc.Vec3;
  targetYaw: number;
  renderedYaw: number;
  airborne: boolean;
  hidden: boolean;
}

export interface RemotePlayers {
  /** 用服务端的最新名单全量覆盖 */
  apply(states: RemotePlayerState[]): void;
  clear(): void;
  update(dt: number, camera: pc.Entity): void;
  destroy(): void;
}

/** 外套色板，按 id 稳定分配，同名玩家每局颜色一致 */
const COATS = [
  '#2f6b63',
  '#3f4b8c',
  '#8a3d3d',
  '#6b4a8c',
  '#2f7a4f',
  '#8c6a2f',
  '#4a6b8c',
  '#7a3f6b',
];

function coatFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return COATS[Math.abs(hash) % COATS.length];
}

function wrapAngle(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function createTag(
  app: pc.Application,
  nickname: string,
): { entity: pc.Entity; material: pc.StandardMaterial; texture: pc.Texture } {
  const device = app.graphicsDevice;
  const texture = createLabelTexture(
    device,
    [{ text: nickname, size: 52, color: '#f6ead2', weight: 600 }],
    {
      width: 640,
      height: 144,
      background: 'rgba(20, 16, 13, 0.88)',
      border: '#a8854a',
      borderWidth: 3,
      radius: 12,
      padding: 18,
    },
    'visitor-tag',
  );

  const material = new pc.StandardMaterial();
  material.name = 'visitor-tag';
  material.diffuse = new pc.Color(1, 1, 1);
  material.diffuseMap = texture;
  material.emissive = new pc.Color(1, 1, 1);
  material.emissiveMap = texture;
  material.emissiveIntensity = 0.9;
  material.opacityMap = texture;
  material.useMetalness = false;
  material.gloss = 0;
  material.blendType = pc.BLEND_NORMAL;
  material.depthWrite = false;
  material.cull = pc.CULLFACE_NONE;
  material.update();

  const entity = meshEntity(
    'visitor-tag',
    meshFromRaw(device, quadMesh(1.32, 0.3)),
    material,
    { castShadows: false, receiveShadows: false },
  );
  app.root.addChild(entity);
  return { entity, material, texture };
}

export function createRemotePlayers(app: pc.Application, lib: MaterialLibrary): RemotePlayers {
  const entries = new Map<string, RemoteEntry>();

  const remove = (id: string): void => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    entry.avatar.destroy();
    entry.root.destroy();
    entry.tag.destroy();
    entry.tagMaterial.destroy();
    entry.tagTexture.destroy();
  };

  const add = (state: RemotePlayerState): void => {
    const root = new pc.Entity(`visitor-${state.id}`);
    root.setPosition(state.x, state.y, state.z);
    root.setEulerAngles(0, (state.yaw * 180) / Math.PI, 0);
    app.root.addChild(root);

    const avatar = createAvatar(app, lib, {
      coatColor: state.coatColor ?? coatFor(state.id),
      detail: 'simple',
    });
    root.addChild(avatar.root);

    const tag = createTag(app, state.nickname);
    const entry: RemoteEntry = {
      id: state.id,
      root,
      avatar,
      tag: tag.entity,
      tagMaterial: tag.material,
      tagTexture: tag.texture,
      target: new pc.Vec3(state.x, state.y, state.z),
      targetYaw: state.yaw,
      renderedYaw: state.yaw,
      airborne: state.airborne === true,
      hidden: false,
    };
    entries.set(state.id, entry);
  };

  const apply = (states: RemotePlayerState[]): void => {
    const seen = new Set<string>();
    for (const state of states) {
      seen.add(state.id);
      let entry = entries.get(state.id);
      if (!entry) {
        add(state);
        entry = entries.get(state.id);
        if (!entry) continue;
      }
      entry.target.set(state.x, state.y, state.z);
      entry.targetYaw = wrapAngle(state.yaw);
      entry.airborne = state.airborne === true;
      entry.hidden = state.hidden === true;
    }
    for (const id of [...entries.keys()]) {
      if (!seen.has(id)) remove(id);
    }
  };

  const clear = (): void => {
    for (const id of [...entries.keys()]) remove(id);
  };

  const update = (dt: number, camera: pc.Entity): void => {
    const k = 1 - Math.exp(-dt * 14);
    const ky = 1 - Math.exp(-dt * 10);
    const cameraRotation = camera.getRotation();
    const cameraPos = camera.getPosition();

    for (const entry of entries.values()) {
      const position = entry.root.getPosition();
      const dx = entry.target.x - position.x;
      const dy = entry.target.y - position.y;
      const dz = entry.target.z - position.z;
      const distance = Math.hypot(dx, dy, dz);
      let speed = 0;

      // 传送/远距离校正直接吸附，避免小人在半空横穿展厅
      if (distance > 8) {
        entry.root.setPosition(entry.target);
        entry.renderedYaw = entry.targetYaw;
      } else {
        const nx = position.x + dx * k;
        const ny = position.y + dy * k;
        const nz = position.z + dz * k;
        speed = Math.min(6, Math.hypot(nx - position.x, nz - position.z) / Math.max(dt, 1e-4));
        entry.root.setPosition(nx, ny, nz);

        const yawDelta = wrapAngle(entry.targetYaw - entry.renderedYaw);
        entry.renderedYaw = wrapAngle(entry.renderedYaw + yawDelta * ky);
      }
      entry.root.setEulerAngles(0, (entry.renderedYaw * 180) / Math.PI, 0);

      const enabled = !entry.hidden;
      entry.root.enabled = enabled;
      // 用插值产生的位移驱动步态，角色停下时腿也会自然停住
      entry.avatar.update(dt, {
        speed: enabled ? speed : 0,
        airborne: enabled && entry.airborne,
      });

      const distanceToCamera = cameraPos.distance(entry.root.getPosition());
      // 贴得太近时收起昵称牌，避免挡住视线
      entry.tag.enabled = enabled && distanceToCamera > 3.2 && distanceToCamera < 30;
      if (entry.tag.enabled) {
        entry.tag.setPosition(position.x, position.y + 1.55, position.z);
        entry.tag.setRotation(cameraRotation);
      }
    }
  };

  return {
    apply,
    clear,
    update,
    destroy(): void {
      clear();
    },
  };
}
