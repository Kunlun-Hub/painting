/**
 * 其他访客的小人与昵称牌。
 * 服务端 10Hz 广播位置，这里在本地做插值，避免一卡一卡地跳。
 *
 * 优化：
 * - 昵称牌复用场景级共享 quad Mesh（incRefCount 管理）并禁用光照（useLighting = false）；
 * - 低档使用 minimal 远程角色（≤3 DC），中/高档使用 simple（≤6 DC）；
 * - 暴露 hasActiveMotion() 供展厅暂停门帘时判断是否需要保持刷新。
 */
import * as pc from 'playcanvas';
import { quadMesh } from '../kit/meshgen';
import { createAvatar, type Avatar, type AvatarDetail } from './avatar';
import { meshEntity, meshFromRaw } from './geometry';
import { createLabelTexture } from './labels';
import type { MaterialLibrary } from './materials';
import type { HallQuality } from './quality';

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
  coatColor: string;
  tag: pc.Entity;
  tagMaterial: pc.StandardMaterial;
  tagTexture: pc.Texture;
  target: pc.Vec3;
  targetYaw: number;
  renderedYaw: number;
  airborne: boolean;
  hidden: boolean;
  moving: boolean;
}

export interface RemotePlayers {
  /** 用服务端的最新名单全量覆盖 */
  apply(states: RemotePlayerState[]): void;
  setQuality(quality: HallQuality): void;
  /** 当前是否有远程访客在活跃移动或插值 */
  hasActiveMotion(): boolean;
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

function avatarDetailFor(quality: HallQuality): AvatarDetail {
  return quality === 'low' ? 'minimal' : 'simple';
}

function createTag(
  app: pc.Application,
  sharedTagMesh: pc.Mesh,
  nickname: string,
  anisotropy: number,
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
      anisotropy,
    },
    'visitor-tag',
  );

  const material = new pc.StandardMaterial();
  material.name = 'visitor-tag';
  material.useLighting = false;
  material.useSkybox = false;
  material.diffuse = new pc.Color(0, 0, 0);
  material.emissive = new pc.Color(1, 1, 1);
  material.emissiveMap = texture;
  material.emissiveIntensity = 0.95;
  material.opacityMap = texture;
  material.opacityMapChannel = 'a';
  material.blendType = pc.BLEND_NORMAL;
  material.depthWrite = false;
  material.cull = pc.CULLFACE_NONE;
  material.update();

  const entity = meshEntity('visitor-tag', sharedTagMesh, material, {
    castShadows: false,
    receiveShadows: false,
  });
  app.root.addChild(entity);
  return { entity, material, texture };
}

export function createRemotePlayers(app: pc.Application, lib: MaterialLibrary): RemotePlayers {
  const entries = new Map<string, RemoteEntry>();
  let quality: HallQuality = lib.getQuality();
  let activeMotion = false;

  // 所有远程访客共享同一份昵称牌 quad Mesh
  const sharedTagMesh = meshFromRaw(app.graphicsDevice, quadMesh(1.32, 0.3));
  sharedTagMesh.incRefCount();
  lib.own({
    destroy(): void {
      sharedTagMesh.decRefCount();
      sharedTagMesh.destroy();
    },
  });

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

    const coatColor = state.coatColor ?? coatFor(state.id);
    const avatar = createAvatar(app, lib, {
      coatColor,
      detail: avatarDetailFor(quality),
    });
    root.addChild(avatar.root);

    const tag = createTag(app, sharedTagMesh, state.nickname, lib.getAnisotropy());
    const entry: RemoteEntry = {
      id: state.id,
      root,
      avatar,
      coatColor,
      tag: tag.entity,
      tagMaterial: tag.material,
      tagTexture: tag.texture,
      target: new pc.Vec3(state.x, state.y, state.z),
      targetYaw: state.yaw,
      renderedYaw: state.yaw,
      airborne: state.airborne === true,
      hidden: false,
      moving: state.moving === true,
    };
    entries.set(state.id, entry);
  };

  const setQuality = (next: HallQuality): void => {
    const prevDetail = avatarDetailFor(quality);
    const nextDetail = avatarDetailFor(next);
    quality = next;
    const anisotropy = lib.getAnisotropy();
    for (const entry of entries.values()) {
      entry.tagTexture.anisotropy = anisotropy;
      if (prevDetail !== nextDetail) {
        entry.avatar.destroy();
        entry.avatar = createAvatar(app, lib, {
          coatColor: entry.coatColor,
          detail: nextDetail,
        });
        entry.root.addChild(entry.avatar.root);
      }
    }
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
      entry.moving = state.moving === true;
    }
    for (const id of [...entries.keys()]) {
      if (!seen.has(id)) remove(id);
    }
  };

  const clear = (): void => {
    for (const id of [...entries.keys()]) remove(id);
    activeMotion = false;
  };

  const update = (dt: number, camera: pc.Entity): void => {
    const k = 1 - Math.exp(-dt * 14);
    const ky = 1 - Math.exp(-dt * 10);
    const cameraRotation = camera.getRotation();
    const cameraPos = camera.getPosition();
    let anyMoving = false;

    for (const entry of entries.values()) {
      const position = entry.root.getPosition();
      const dx = entry.target.x - position.x;
      const dy = entry.target.y - position.y;
      const dz = entry.target.z - position.z;
      const distance = Math.hypot(dx, dy, dz);
      let speed = 0;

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
      if (enabled && (entry.moving || distance > 0.05)) {
        anyMoving = true;
      }

      entry.avatar.update(dt, {
        speed: enabled ? speed : 0,
        airborne: enabled && entry.airborne,
      });

      const curPos = entry.root.getPosition();
      const distanceToCamera = cameraPos.distance(curPos);
      entry.tag.enabled = enabled && distanceToCamera > 3.2 && distanceToCamera < 30;
      if (entry.tag.enabled) {
        entry.tag.setPosition(curPos.x, curPos.y + 1.55, curPos.z);
        entry.tag.setRotation(cameraRotation);
      }
    }
    activeMotion = anyMoving;
  };

  return {
    apply,
    setQuality,
    hasActiveMotion: () => activeMotion,
    clear,
    update,
    destroy(): void {
      clear();
    },
  };
}
