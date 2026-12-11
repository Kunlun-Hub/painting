/**
 * 角色脚下的软阴影贴片。
 * 大厅只有一盏方向光投影，室内大多处在墙体阴影里，角色缺少接地感；
 * 用一张跟随角色的径向渐变贴地片补上接触阴影，跳跃时随高度变淡、变大。
 */
import * as pc from 'playcanvas';
import { quadMesh } from '../kit/meshgen';
import { meshEntity, meshFromRaw } from './geometry';

/** 贴片略高于地毯（地毯顶面 0.021），避免与地面共面闪烁 */
const GROUND_Y = 0.026;
const BASE_OPACITY = 0.55;
/** 脚下贴片的直径为角色肩宽的 2 倍左右 */
const DIAMETER = 1.5;

export interface BlobShadow {
  update(position: pc.Vec3): void;
  destroy(): void;
}

export function createBlobShadow(app: pc.Application): BlobShadow {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  ctx.clearRect(0, 0, 128, 128);
  const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
  gradient.addColorStop(0.45, 'rgba(0, 0, 0, 0.82)');
  gradient.addColorStop(0.75, 'rgba(0, 0, 0, 0.4)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(64, 64, 62, 0, Math.PI * 2);
  ctx.fill();

  const texture = new pc.Texture(app.graphicsDevice, {
    name: 'player-blob',
    width: 128,
    height: 128,
    format: pc.PIXELFORMAT_RGBA8,
    mipmaps: true,
    minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
    magFilter: pc.FILTER_LINEAR,
    addressU: pc.ADDRESS_CLAMP_TO_EDGE,
    addressV: pc.ADDRESS_CLAMP_TO_EDGE,
  });
  texture.setSource(canvas);

  const material = new pc.StandardMaterial();
  material.name = 'player-blob';
  material.diffuse = new pc.Color(0, 0, 0);
  material.specular = new pc.Color(0, 0, 0);
  material.emissive = new pc.Color(0, 0, 0);
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = 0;
  material.opacityMap = texture;
  material.opacity = BASE_OPACITY;
  material.blendType = pc.BLEND_NORMAL;
  material.depthWrite = false;
  material.cull = pc.CULLFACE_NONE;
  material.update();

  const entity = meshEntity(
    'player-blob',
    meshFromRaw(app.graphicsDevice, quadMesh(DIAMETER, DIAMETER)),
    material,
    { castShadows: false, receiveShadows: false },
  );
  // 贴片法线朝 +Z，转到贴地朝上
  entity.setEulerAngles(-90, 0, 0);
  entity.setPosition(0, GROUND_Y, 0);
  app.root.addChild(entity);

  return {
    update(position: pc.Vec3): void {
      const height = Math.max(0, position.y - 1.05);
      entity.setPosition(position.x, GROUND_Y, position.z);
      // 局部 XY 旋转后对应世界 XZ；Z 是贴片法线方向，保持 1。
      // 跳跃时贴片略微放大，保持脚下的接触感
      const scale = 1 + height * 0.25;
      entity.setLocalScale(scale, scale, 1);
    },
    destroy(): void {
      entity.destroy();
      material.destroy();
      texture.destroy();
    },
  };
}
