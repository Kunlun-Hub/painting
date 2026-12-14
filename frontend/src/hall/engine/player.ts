/**
 * 玩家：纯 TS 轻量物理体 + 第三人称轨道相机 + 圆角积木小人。
 *
 * 完全不依赖 Ammo.js 与 PlayCanvas rigidbody/ThirdPersonController 脚本，
 * 保留与原控制器一致的移动速度、跳跃手感、鼠标环视（invertLookY=true）、
 * 滚轮平滑缩放、相机阻尼与解析法相机防穿墙检测。
 */
import * as pc from 'playcanvas';
import type { HallBlueprint, Vec3Tuple } from '../types';
import { createAvatar } from './avatar';
import { createBlobShadow } from './blobShadow';
import type { MaterialLibrary } from './materials';
import {
  createCharacterBody,
  dampFactor,
  type CharacterBody,
  type PhysicsWorld,
} from './physics';

/** 胶囊总高（米），与小人模型高度与服务端 y 偏移（1.05）一致 */
export const CAPSULE_HEIGHT = 2.1;
export const CAPSULE_RADIUS = 0.35;

const INITIAL_PITCH = 24;
const PITCH_MIN = -8;
const PITCH_MAX = 68;
const CAMERA_DISTANCE_DEFAULT = 4.6;
const CAMERA_DISTANCE_MIN = 2.2;
const CAMERA_DISTANCE_MAX = 8;
const CAMERA_MIN_DISTANCE = 0.4;
const CAMERA_HEIGHT = 1.35;
const CAMERA_MIN_HEIGHT_ABOVE_CHAR = 0.35;
const CAMERA_COLLISION_PADDING = 0.3;
const CAMERA_COLLISION_DAMPING = 0.99;
const CAMERA_POSITION_DAMPING = 0.0004;
const CAMERA_LOOKAT_DAMPING = 0.00001;
const ZOOM_SPEED = 0.008;
const ZOOM_DAMPING = 0.997;
const LOOK_SENS = 0.12;
const MODEL_TURN_SMOOTHING = 0.000004;
const WALK_SPEED_THRESHOLD = 0.6;

function lerpAngle(from: number, to: number, alpha: number): number {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return from + delta * alpha;
}

export interface PlayerMotion {
  speed: number;
  airborne: boolean;
  velY: number;
}

export interface PlayerRig {
  entity: pc.Entity;
  camera: pc.Entity;
  model: pc.Entity;
  body: CharacterBody;
  /** 传送到脚底坐标，并让角色朝向 yaw（度，0 = +Z） */
  teleport(pos: Vec3Tuple, yaw: number): void;
  setFrozen(frozen: boolean): void;
  getMotion(): PlayerMotion;
  update(dt: number): void;
  destroy(): void;
}

export function createPlayer(
  app: pc.Application,
  lib: MaterialLibrary,
  blueprint: HallBlueprint,
  physics: PhysicsWorld,
): PlayerRig {
  const canvas = app.graphicsDevice.canvas;
  const spawn = blueprint.spawn;
  const initialCameraYaw = spawn.yaw + 180;

  const camera = new pc.Entity('player-camera');
  camera.addComponent('camera', {
    fov: 62,
    nearClip: 0.1,
    farClip: 160,
    toneMapping: pc.TONEMAP_ACES,
    gammaCorrection: pc.GAMMA_SRGB,
    clearColor: new pc.Color(0.04, 0.033, 0.03),
  });
  camera.setEulerAngles(0, initialCameraYaw, 0);
  app.root.addChild(camera);

  const player = new pc.Entity('player');
  const body = createCharacterBody([spawn.pos[0], spawn.pos[1] + CAPSULE_HEIGHT / 2, spawn.pos[2]], {
    radius: CAPSULE_RADIUS,
    height: CAPSULE_HEIGHT,
  });
  player.setPosition(body.pos.x, body.pos.y, body.pos.z);

  const avatar = createAvatar(app, lib, { detail: 'full' });
  player.addChild(avatar.root);
  app.root.addChild(player);

  const blob = createBlobShadow(app);

  // ---------- 相机与模型平滑状态 ----------
  let yaw = initialCameraYaw;
  let pitch = INITIAL_PITCH;
  let modelYaw = spawn.yaw;
  let cameraDistance = CAMERA_DISTANCE_DEFAULT;
  let targetCameraDistance = CAMERA_DISTANCE_DEFAULT;
  let clampedDistance = CAMERA_DISTANCE_DEFAULT;
  let camInitialized = false;
  const camPos = new pc.Vec3();
  const camLookAt = new pc.Vec3();
  avatar.root.setLocalEulerAngles(0, modelYaw, 0);

  // ---------- 输入监听（键盘 / 指针锁鼠标 / 滚轮） ----------
  const keys = new Set<string>();
  let mouseDeltaX = 0;
  let mouseDeltaY = 0;
  let jumpQueued = false;

  const isTyping = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return (
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable
    );
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isTyping(event.target)) return;
    if (document.pointerLockElement !== canvas) return;
    keys.add(event.code);
    if (event.code === 'Space') {
      jumpQueued = true;
      event.preventDefault();
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    keys.delete(event.code);
  };

  const onMouseMove = (event: MouseEvent): void => {
    if (document.pointerLockElement !== canvas) return;
    // 过滤浏览器偶尔发出的极大跳变 movement
    if (Math.abs(event.movementX) > 300 || Math.abs(event.movementY) > 300) return;
    mouseDeltaX += event.movementX;
    mouseDeltaY += event.movementY;
  };

  const onWheel = (event: WheelEvent): void => {
    if (document.pointerLockElement !== canvas) return;
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    targetCameraDistance = pc.math.clamp(
      targetCameraDistance + delta * ZOOM_SPEED,
      CAMERA_DISTANCE_MIN,
      CAMERA_DISTANCE_MAX,
    );
  };

  const clearInputs = (): void => {
    keys.clear();
    mouseDeltaX = 0;
    mouseDeltaY = 0;
    jumpQueued = false;
  };

  const onPointerLockChange = (): void => {
    if (document.pointerLockElement !== canvas) {
      clearInputs();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInputs);
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // 复用临时向量，避免每帧 GC
  const tmpQ = new pc.Quat();
  const forward = new pc.Vec3();
  const right = new pc.Vec3();
  const back = new pc.Vec3();
  const pivot = new pc.Vec3();
  const finalPos = new pc.Vec3();

  const teleport = (pos: Vec3Tuple, targetYaw: number): void => {
    physics.teleportBody(body, pos);
    player.setPosition(body.pos.x, body.pos.y, body.pos.z);
    yaw = targetYaw + 180;
    pitch = INITIAL_PITCH;
    camInitialized = false;
    modelYaw = targetYaw;
    avatar.root.setLocalEulerAngles(0, modelYaw, 0);
    blob.update(player.getPosition());
  };

  const setFrozen = (frozen: boolean): void => {
    physics.setBodyFrozen(body, frozen);
    if (frozen) jumpQueued = false;
  };

  const getMotion = (): PlayerMotion => {
    const speed = Math.hypot(body.vel.x, body.vel.z);
    const airborne = !body.grounded && (body.vel.y < -0.8 || body.vel.y > 0.6);
    return { speed, airborne, velY: body.vel.y };
  };

  const update = (dt: number): void => {
    const locked = document.pointerLockElement === canvas;

    // 1. 视角旋转（invertLookY = true：鼠标下移低头/上移抬头，与原手感一致）
    if (locked && (mouseDeltaX !== 0 || mouseDeltaY !== 0)) {
      yaw -= mouseDeltaX * LOOK_SENS;
      pitch += mouseDeltaY * LOOK_SENS;
      pitch = pc.math.clamp(pitch, PITCH_MIN, PITCH_MAX);
      mouseDeltaX = 0;
      mouseDeltaY = 0;
    }

    // 2. 键盘输入转世界水平方向
    let moveForward = 0;
    let moveRight = 0;
    let sprint = false;
    let wantJump = false;

    if (locked && !body.frozen) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveForward += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveForward -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveRight += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveRight -= 1;
      sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
      wantJump = jumpQueued || keys.has('Space');
    }
    jumpQueued = false;

    tmpQ.setFromEulerAngles(0, yaw, 0);
    tmpQ.transformVector(pc.Vec3.FORWARD, forward);
    tmpQ.transformVector(pc.Vec3.RIGHT, right);

    let worldMoveX = forward.x * moveForward + right.x * moveRight;
    let worldMoveZ = forward.z * moveForward + right.z * moveRight;
    const moveLen = Math.hypot(worldMoveX, worldMoveZ);
    if (moveLen > 1e-4) {
      worldMoveX /= moveLen;
      worldMoveZ /= moveLen;
    }

    // 3. 纯 TS 物理步进
    physics.stepCharacter(
      body,
      { moveX: worldMoveX, moveZ: worldMoveZ, sprint, jump: wantJump },
      dt,
    );
    player.setPosition(body.pos.x, body.pos.y, body.pos.z);

    // 4. 模型朝向平滑转向速度方向
    const horizSpeed = Math.hypot(body.vel.x, body.vel.z);
    if (horizSpeed > WALK_SPEED_THRESHOLD * 0.5) {
      const targetYaw = Math.atan2(body.vel.x, body.vel.z) * pc.math.RAD_TO_DEG;
      const a = dampFactor(MODEL_TURN_SMOOTHING, dt);
      modelYaw = lerpAngle(modelYaw, targetYaw, a);
    }
    avatar.root.setLocalEulerAngles(0, modelYaw, 0);

    // 5. 轨道相机与解析法防穿墙检测
    pivot.set(body.pos.x, body.pos.y + CAMERA_HEIGHT, body.pos.z);

    const zoomA = dampFactor(ZOOM_DAMPING, dt);
    cameraDistance = pc.math.lerp(cameraDistance, targetCameraDistance, zoomA);

    tmpQ.setFromEulerAngles(-pitch, yaw, 0);
    tmpQ.transformVector(pc.Vec3.BACK, back);

    const probe = {
      x: pivot.x + back.x * cameraDistance,
      y: pivot.y + back.y * cameraDistance,
      z: pivot.z + back.z * cameraDistance,
    };
    const hit = physics.raycast(pivot, probe);
    let targetClamped = cameraDistance;
    if (hit) {
      const safeDist = Math.max(hit.distance - CAMERA_COLLISION_PADDING, CAMERA_MIN_DISTANCE);
      targetClamped = Math.min(targetClamped, safeDist);
    }
    const collA = dampFactor(CAMERA_COLLISION_DAMPING, dt);
    clampedDistance = pc.math.lerp(clampedDistance, targetClamped, collA);

    finalPos.set(
      pivot.x + back.x * clampedDistance,
      pivot.y + back.y * clampedDistance,
      pivot.z + back.z * clampedDistance,
    );
    const minY = body.pos.y + CAMERA_MIN_HEIGHT_ABOVE_CHAR;
    if (finalPos.y < minY) finalPos.y = minY;

    if (!camInitialized) {
      camPos.copy(finalPos);
      camLookAt.copy(pivot);
      camInitialized = true;
    } else {
      const posA = dampFactor(CAMERA_POSITION_DAMPING, dt);
      camPos.lerp(camPos, finalPos, posA);
      const lookA = dampFactor(CAMERA_LOOKAT_DAMPING, dt);
      camLookAt.lerp(camLookAt, pivot, lookA);
    }

    camera.setPosition(camPos);
    camera.lookAt(camLookAt);

    // 6. 驱动小人步态与脚下软阴影
    const motion = getMotion();
    avatar.update(dt, motion);
    blob.update(player.getPosition());
  };

  return {
    entity: player,
    camera,
    model: avatar.root,
    body,
    teleport,
    setFrozen,
    getMotion,
    update,
    destroy(): void {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearInputs);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      canvas.removeEventListener('wheel', onWheel);
      blob.destroy();
      avatar.destroy();
      camera.destroy();
      player.destroy();
    },
  };
}
