/**
 * 展厅地面上的两个玩法光圈：紫色「涂鸦大战」、黄色「站到最后」。
 * 地面辉光 + 发光环 + 合批后的旋转刻度圈 + 悬浮门牌，靠近后按 E 打开房间面板。
 *
 * 优化：
 * - 每个光圈的 16 个刻度盒用 mergeMeshes 合批为 1 个 Mesh（两个光圈总计 40 DC → 10 DC）；
 * - 光圈圆环与刻度根据画质档位降低细分；门牌材质使用 Unlit。
 */
import * as pc from 'playcanvas';
import type { HallBlueprint } from '../types';
import { mergeMeshes, quadMesh, shapeMesh, transformRawMesh, type RawMesh } from '../kit/meshgen';
import { meshEntity, meshFromRaw } from '../engine/geometry';
import { createLabelTexture } from './labels';
import { hexColor, type MaterialLibrary } from './materials';
import { HALL_QUALITY_PROFILES, type MeshDetail } from './quality';

export type HallRingKind = 'graffiti' | 'lts';

export interface HallRingSpot {
  kind: HallRingKind;
  x: number;
  z: number;
}

export interface RingRig {
  update(dt: number, camera: pc.Entity): void;
  destroy(): void;
}

interface RingTheme {
  base: string;
  glow: string;
  border: string;
  title: string;
  subtitle: string;
}

const THEME: Record<HallRingKind, RingTheme> = {
  graffiti: {
    base: '#2c1640',
    glow: '#a56bff',
    border: '#c9adff',
    title: '涂鸦大战',
    subtitle: '占满地板',
  },
  lts: {
    base: '#3a2a0e',
    glow: '#ffc14d',
    border: '#f0d79a',
    title: '站到最后',
    subtitle: '蜂窝生存',
  },
};

const RING_RADIUS = 1.65;

/** 光圈位置按展厅尺寸挑选，避开柱子、长凳与中央雕塑 */
export function hallRingSpots(blueprint: HallBlueprint): HallRingSpot[] {
  if (blueprint.key === 'personal') {
    return [
      { kind: 'graffiti', x: -3.8, z: -6.2 },
      { kind: 'lts', x: 3.8, z: -6.2 },
    ];
  }
  return [
    { kind: 'graffiti', x: -4.6, z: 14 },
    { kind: 'lts', x: 4.6, z: 14 },
  ];
}

function canvasTexture(
  device: pc.GraphicsDevice,
  canvas: HTMLCanvasElement,
  name: string,
): pc.Texture {
  const texture = new pc.Texture(device, {
    name,
    width: canvas.width,
    height: canvas.height,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
  });
  texture.setSource(canvas);
  return texture;
}

function rgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** 径向渐变贴图：中心亮、边缘平滑过渡到透明，放在加色混合的地面贴片上 */
function createGlowTexture(device: pc.GraphicsDevice, color: string, name: string): pc.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建光圈贴图');
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 127);
  gradient.addColorStop(0, rgba(color, 0.13));
  gradient.addColorStop(0.35, rgba(color, 0.11));
  gradient.addColorStop(0.6, rgba(color, 0.065));
  gradient.addColorStop(0.8, rgba(color, 0.03));
  gradient.addColorStop(0.92, rgba(color, 0.008));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  return canvasTexture(device, canvas, name);
}

/** 加色混合的自发光材质：贴图的 alpha 通道同时作为透明度 */
function additiveMaterial(name: string, texture: pc.Texture, intensity: number): pc.StandardMaterial {
  const material = new pc.StandardMaterial();
  material.name = name;
  material.useLighting = false;
  material.useSkybox = false;
  material.diffuse = new pc.Color(0, 0, 0);
  material.emissive = new pc.Color(1, 1, 1);
  material.emissiveMap = texture;
  material.emissiveIntensity = intensity;
  material.opacityMap = texture;
  material.opacityMapChannel = 'a';
  material.blendType = pc.BLEND_ADDITIVE;
  material.depthWrite = false;
  material.cull = pc.CULLFACE_NONE;
  material.update();
  return material;
}

/** 将 16 个旋转刻度盒合批成单个 RawMesh（16 DC → 1 DC） */
function buildMergedTicksMesh(): RawMesh {
  const tickCount = 16;
  const radius = RING_RADIUS - 0.32;
  const parts: RawMesh[] = [];
  for (let i = 0; i < tickCount; i++) {
    const angle = (i / tickCount) * Math.PI * 2;
    const length = i % 4 === 0 ? 0.34 : 0.18;
    const raw = shapeMesh('box', [length, 0.035, 0.06], 1);
    transformRawMesh(
      raw,
      [Math.cos(angle) * radius, 0, Math.sin(angle) * radius],
      [0, (-angle * 180) / Math.PI, 0],
    );
    parts.push(raw);
  }
  return mergeMeshes(parts);
}

export function createGameRings(
  app: pc.Application,
  lib: MaterialLibrary,
  blueprint: HallBlueprint,
): RingRig[] {
  const device = app.graphicsDevice;
  const rigs: RingRig[] = [];
  const detail: MeshDetail = HALL_QUALITY_PROFILES[lib.getQuality()].meshDetail;
  const sharedTicksMesh = meshFromRaw(device, buildMergedTicksMesh());
  sharedTicksMesh.incRefCount();
  lib.own({
    destroy(): void {
      sharedTicksMesh.decRefCount();
      sharedTicksMesh.destroy();
    },
  });

  for (const spot of hallRingSpots(blueprint)) {
    const theme = THEME[spot.kind];
    const root = new pc.Entity(`game-ring-${spot.kind}`);
    root.setPosition(spot.x, 0, spot.z);
    app.root.addChild(root);

    // 地面辉光
    const glowTexture = lib.own(createGlowTexture(device, theme.glow, `ring-glow-${spot.kind}`));
    const glowMaterial = lib.own(additiveMaterial(`ring-glow-${spot.kind}`, glowTexture, 1));
    const glowQuad = meshEntity(
      'ring-glow',
      meshFromRaw(device, quadMesh(5.4, 5.4)),
      glowMaterial,
      { castShadows: false, receiveShadows: false },
    );
    glowQuad.setLocalEulerAngles(-90, 0, 0);
    glowQuad.setLocalPosition(0, 0.045, 0);
    root.addChild(glowQuad);

    // 主环
    const ringMaterial = lib.solid(theme.base, {
      emissive: theme.glow,
      emissiveIntensity: 2.4,
      gloss: 0.5,
      unlit: true,
    });
    const ring = meshEntity(
      'ring-torus',
      meshFromRaw(device, shapeMesh('torus', [RING_RADIUS * 2, 0.12, RING_RADIUS * 2], 1, detail)),
      ringMaterial,
      { castShadows: false, receiveShadows: false },
    );
    ring.setLocalPosition(0, 0.07, 0);
    root.addChild(ring);

    // 外圈细环
    const thinMaterial = lib.solid(theme.base, {
      emissive: theme.glow,
      emissiveIntensity: 1.1,
      gloss: 0.4,
      unlit: true,
    });
    const outer = meshEntity(
      'ring-outer',
      meshFromRaw(
        device,
        shapeMesh('torus', [RING_RADIUS * 2 + 0.7, 0.04, RING_RADIUS * 2 + 0.7], 1, detail),
      ),
      thinMaterial,
      { castShadows: false, receiveShadows: false },
    );
    outer.setLocalPosition(0, 0.035, 0);
    root.addChild(outer);

    // 旋转的刻度圈（合批为 1 个 Draw Call）
    const ticks = meshEntity('ring-ticks', sharedTicksMesh, thinMaterial, {
      castShadows: false,
      receiveShadows: false,
    });
    ticks.setLocalPosition(0, 0.05, 0);
    root.addChild(ticks);

    const light = new pc.Entity('ring-light');
    light.addComponent('light', {
      type: 'omni',
      color: hexColor(theme.glow),
      intensity: 0.5,
      range: 6.5,
    });
    light.setLocalPosition(0, 1.2, 0);
    root.addChild(light);

    const labelTexture = createLabelTexture(
      device,
      [
        { text: theme.title, size: 58, color: '#f6ecdc', weight: 700 },
        { text: '按 E 进入', size: 26, color: theme.border, weight: 500, gap: 8 },
      ],
      {
        width: 640,
        height: 220,
        background: 'rgba(12, 10, 16, 0.82)',
        border: theme.glow,
        borderWidth: 4,
        radius: 14,
        padding: 20,
        anisotropy: lib.getAnisotropy(),
      },
      `ring-label-${spot.kind}`,
    );
    lib.own(labelTexture);
    const labelMaterial = lib.textured(labelTexture, {
      unlit: true,
      emissiveIntensity: 0.95,
    });
    const label = meshEntity(
      'ring-label',
      meshFromRaw(device, quadMesh(2.4, 0.825)),
      labelMaterial,
      { castShadows: false, receiveShadows: false },
    );
    label.setLocalPosition(0, 2.75, 0);
    root.addChild(label);

    let time = Math.random() * 10;
    rigs.push({
      update(dt, camera): void {
        time += dt;
        const pulse = 1 + Math.sin(time * 1.6) * 0.03;
        glowQuad.setLocalScale(pulse, pulse, 1);
        ticks.setLocalEulerAngles(0, time * 14, 0);
        label.setLocalPosition(0, 2.75 + Math.sin(time * 1.3) * 0.05, 0);
        label.setRotation(camera.getRotation());
      },
      destroy(): void {
        root.destroy();
      },
    });
  }

  return rigs;
}
