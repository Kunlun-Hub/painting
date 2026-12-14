/**
 * 玩家：胶囊物理体 + 官方第三人称控制器 + 方块小人。
 */
import * as pc from 'playcanvas';
import { ThirdPersonController } from 'playcanvas/scripts/esm/third-person-controller.mjs';
import type { HallBlueprint, Vec3Tuple } from '../types';
import { createAvatar } from './avatar';
import { createBlobShadow } from './blobShadow';
import type { MaterialLibrary } from './materials';

/** 胶囊总高（米），与小人模型高度大致匹配 */
const CAPSULE_HEIGHT = 2.1;
const CAPSULE_RADIUS = 0.35;
const CONTROLLER_SCHEMA = {
  attributes: {
    camera: { type: 'entity' },
    characterModel: { type: 'entity' },
    lookSens: { type: 'number' },
    invertLookY: { type: 'boolean' },
    speedGround: { type: 'number' },
    speedAir: { type: 'number' },
    sprintMult: { type: 'number' },
    velocityDampingGround: { type: 'number' },
    velocityDampingAir: { type: 'number' },
    jumpForce: { type: 'number' },
    initialPitch: { type: 'number' },
    pitchMin: { type: 'number' },
    pitchMax: { type: 'number' },
    cameraDistance: { type: 'number' },
    cameraDistanceMin: { type: 'number' },
    cameraDistanceMax: { type: 'number' },
    zoomSpeed: { type: 'number' },
    cameraHeight: { type: 'number' },
    cameraMinHeightAboveCharacter: { type: 'number' },
    cameraCollisionPadding: { type: 'number' },
    cameraPositionDamping: { type: 'number' },
    cameraLookAtDamping: { type: 'number' },
    modelTurnSmoothing: { type: 'number' },
    walkSpeedThreshold: { type: 'number' },
    jogSpeedThreshold: { type: 'number' },
  },
} as const;

const INITIAL_PITCH = 24;

/** 控制器内部的平滑状态，翻页传送时要把相机吸附回角色身后 */
interface ControllerInternals {
  _yaw: number;
  _pitch: number;
  _camInitialized: boolean;
  _modelYaw: number;
}

export interface PlayerRig {
  entity: pc.Entity;
  camera: pc.Entity;
  model: pc.Entity;
  controller: ThirdPersonController;
  /** 传送到脚底坐标，并让角色朝向 yaw（0 = +Z） */
  teleport(pos: Vec3Tuple, yaw: number): void;
  update(dt: number): void;
  destroy(): void;
}

export function createPlayer(app: pc.Application, lib: MaterialLibrary, blueprint: HallBlueprint): PlayerRig {
  const spawn = blueprint.spawn;
  const cameraYaw = spawn.yaw + 180;

  // 引擎单独使用（不经 Editor）时，属性 schema 要手动注册，脚本属性才会被赋值
  app.scripts.addSchema(
    'thirdPersonController',
    CONTROLLER_SCHEMA as unknown as NonNullable<Parameters<typeof app.scripts.addSchema>[1]>,
  );

  const camera = new pc.Entity('player-camera');
  camera.addComponent('camera', {
    fov: 62,
    nearClip: 0.1,
    farClip: 160,
    toneMapping: pc.TONEMAP_ACES,
    gammaCorrection: pc.GAMMA_SRGB,
    clearColor: new pc.Color(0.04, 0.033, 0.03),
  });
  camera.setEulerAngles(0, cameraYaw, 0);
  app.root.addChild(camera);

  const player = new pc.Entity('player');
  player.setPosition(spawn.pos[0], spawn.pos[1] + CAPSULE_HEIGHT / 2, spawn.pos[2]);

  const avatar = createAvatar(app, lib);
  player.addChild(avatar.root);

  player.addComponent('collision', {
    type: 'capsule',
    radius: CAPSULE_RADIUS,
    height: CAPSULE_HEIGHT,
  });
  player.addComponent('rigidbody', {
    type: pc.BODYTYPE_DYNAMIC,
    mass: 100,
    linearDamping: 0,
    angularDamping: 0,
    linearFactor: pc.Vec3.ONE,
    angularFactor: pc.Vec3.ZERO,
    friction: 0.45,
    restitution: 0,
  });
  app.root.addChild(player);

  const blob = createBlobShadow(app);

  player.addComponent('script');
  const scriptComponent = player.script;
  if (!scriptComponent) throw new Error('无法创建脚本组件');
  const controller = scriptComponent.create(ThirdPersonController, {
    attributes: {
      camera,
      characterModel: avatar.root,
      lookSens: 0.12,
      // 官方脚本默认把鼠标下移当作抬头（俯仰角符号与常见 FPS 相反），这里反转
      invertLookY: true,
      speedGround: 36,
      speedAir: 6,
      sprintMult: 1.4,
      velocityDampingGround: 0.99,
      velocityDampingAir: 0.9993,
      jumpForce: 420,
      initialPitch: INITIAL_PITCH,
      pitchMin: -8,
      pitchMax: 68,
      cameraDistance: 4.6,
      cameraDistanceMin: 2.2,
      cameraDistanceMax: 8,
      zoomSpeed: 0.008,
      cameraHeight: 1.35,
      cameraMinHeightAboveCharacter: 0.35,
      cameraCollisionPadding: 0.3,
      cameraPositionDamping: 0.0004,
      cameraLookAtDamping: 0.00001,
      modelTurnSmoothing: 0.000004,
      walkSpeedThreshold: 0.6,
      jogSpeedThreshold: 3.2,
    },
  }) as ThirdPersonController;

  const teleport = (pos: Vec3Tuple, yaw: number): void => {
    const target = new pc.Vec3(pos[0], pos[1] + CAPSULE_HEIGHT / 2, pos[2]);
    if (player.rigidbody) {
      player.rigidbody.teleport(target, pc.Vec3.ZERO);
      player.rigidbody.linearVelocity = pc.Vec3.ZERO;
      player.rigidbody.angularVelocity = pc.Vec3.ZERO;
    } else {
      player.setPosition(target);
    }
    // 相机平滑状态归零，避免翻页后镜头从旧位置飞过来
    const internals = controller as unknown as ControllerInternals;
    internals._yaw = yaw + 180;
    internals._pitch = INITIAL_PITCH;
    internals._camInitialized = false;
    // 站定不动时控制器不会更新模型朝向，传送后这里直接摆正，远程访客看到的方向才正确
    internals._modelYaw = yaw;
    avatar.root.setLocalEulerAngles(0, yaw, 0);
  };

  return {
    entity: player,
    camera,
    model: avatar.root,
    controller,
    teleport,
    update(dt: number): void {
      avatar.update(dt);
      blob.update(player.getPosition());
    },
    destroy(): void {
      blob.destroy();
      avatar.destroy();
      camera.destroy();
      player.destroy();
    },
  };
}
