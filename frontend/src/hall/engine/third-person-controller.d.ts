declare module 'playcanvas/scripts/esm/third-person-controller.mjs' {
  import type { Entity, Script } from 'playcanvas';

  /** PlayCanvas 官方第三人称控制器（scripts/esm 里的脚本类） */
  export class ThirdPersonController extends Script {
    static scriptName: string;
    camera: Entity;
    characterModel?: Entity | null;
    lookSens: number;
    invertLookY: boolean;
    speedGround: number;
    speedAir: number;
    sprintMult: number;
    velocityDampingGround: number;
    velocityDampingAir: number;
    jumpForce: number;
    initialPitch: number;
    pitchMin: number;
    pitchMax: number;
    cameraDistance: number;
    cameraDistanceMin: number;
    cameraDistanceMax: number;
    zoomSpeed: number;
    zoomDamping: number;
    cameraHeight: number;
    cameraMinHeightAboveCharacter: number;
    cameraMinDistance: number;
    cameraCollisionPadding: number;
    cameraCollisionDamping: number;
    cameraPositionDamping: number;
    cameraLookAtDamping: number;
    modelTurnSmoothing: number;
    modelYawOffset: number;
    walkSpeedThreshold: number;
    jogSpeedThreshold: number;
  }
}
