/**
 * 文字贴图：展厅标题牌、画作铭牌。
 * 用 2D canvas 画好，再交给 PlayCanvas 当贴图用。
 */
import * as pc from 'playcanvas';

const TITLE_FONT = '"Songti SC", "SimSun", "Noto Serif SC", Georgia, serif';
const BODY_FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

export interface LabelLine {
  text: string;
  /** 字号（canvas 像素） */
  size: number;
  color: string;
  font?: string;
  weight?: number;
  /** 与上一行的间距（canvas 像素） */
  gap?: number;
  /** 最大宽度占比 0–1，超出时自动缩小字号 */
  maxWidth?: number;
}

export interface LabelStyle {
  width?: number;
  height?: number;
  background?: string;
  /** 可选深色底板外框，直接烘焙进纹理以省去独立底板网格 */
  outerFrame?: string;
  outerFrameWidth?: number;
  border?: string;
  borderWidth?: number;
  radius?: number;
  padding?: number;
  anisotropy?: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, r);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}

export function createCanvasTexture(
  device: pc.GraphicsDevice,
  canvas: HTMLCanvasElement,
  name: string,
  anisotropy = 4,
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
    anisotropy,
  });
  texture.setSource(canvas);
  return texture;
}

/** 把若干行文字排进一块牌子，返回贴图 */
export function createLabelTexture(
  device: pc.GraphicsDevice,
  lines: LabelLine[],
  style: LabelStyle = {},
  name = 'label',
): pc.Texture {
  const width = style.width ?? 1024;
  const height = style.height ?? 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');

  const outerPad = style.outerFrame ? (style.outerFrameWidth ?? 12) : 0;
  if (style.outerFrame) {
    ctx.fillStyle = style.outerFrame;
    ctx.fillRect(0, 0, width, height);
  }

  const innerX = outerPad;
  const innerY = outerPad;
  const innerW = width - outerPad * 2;
  const innerH = height - outerPad * 2;

  const padding = (style.padding ?? 28) + outerPad;
  if (style.background) {
    ctx.fillStyle = style.background;
    drawRoundedRect(ctx, innerX, innerY, innerW, innerH, style.radius ?? 10);
    ctx.fill();
  }
  if (style.border) {
    const bw = style.borderWidth ?? 4;
    ctx.strokeStyle = style.border;
    ctx.lineWidth = bw;
    drawRoundedRect(
      ctx,
      innerX + bw / 2,
      innerY + bw / 2,
      innerW - bw,
      innerH - bw,
      (style.radius ?? 10) - bw / 2,
    );
    ctx.stroke();
  }

  const totalGap = lines.reduce((sum, line, i) => sum + (i === 0 ? 0 : (line.gap ?? 0)), 0);
  const totalHeight = lines.reduce((sum, line) => sum + line.size * 1.15, 0) + totalGap;
  let y = Math.max(padding, (height - totalHeight) / 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const line of lines) {
    let size = line.size;
    const maxWidth = width - padding * 2;
    ctx.font = `${line.weight ?? 600} ${size}px ${line.font ?? BODY_FONT}`;
    while (size > 12 && ctx.measureText(line.text).width > maxWidth) {
      size -= 2;
      ctx.font = `${line.weight ?? 600} ${size}px ${line.font ?? BODY_FONT}`;
    }
    y += line.gap ?? 0;
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, width / 2, y);
    y += size * 1.15;
  }

  return createCanvasTexture(device, canvas, name, style.anisotropy ?? 4);
}

/** 展厅标题牌 */
export function createHallTitleTexture(
  device: pc.GraphicsDevice,
  title: string,
  subtitle: string,
  anisotropy = 4,
): pc.Texture {
  return createLabelTexture(
    device,
    [
      { text: title, size: 78, color: '#f3e6c8', font: TITLE_FONT, weight: 700 },
      { text: subtitle, size: 32, color: '#c9b48a', gap: 18, weight: 400 },
    ],
    {
      width: 1280,
      height: 320,
      background: 'rgba(24, 20, 18, 0.92)',
      border: '#a8854a',
      borderWidth: 6,
      radius: 14,
      padding: 40,
      anisotropy,
    },
    'hall-title',
  );
}

/** 画作铭牌：序号、标题、作者（深色底板边框直接绘制进纹理，省去独立底板网格） */
export function createPlaqueTexture(
  device: pc.GraphicsDevice,
  index: number,
  title: string,
  author: string,
  status?: 'draft' | 'published' | 'removed',
  anisotropy = 4,
): pc.Texture {
  const serial = `${String(index + 1).padStart(2, '0')}${status === 'draft' ? ' · 草稿' : ''}`;
  return createLabelTexture(
    device,
    [
      { text: serial, size: 26, color: '#b39662', weight: 500, font: BODY_FONT },
      { text: title, size: 44, color: '#f2e8d6', font: TITLE_FONT, weight: 700, gap: 6 },
      { text: author, size: 26, color: '#9d9187', weight: 400, gap: 6 },
    ],
    {
      width: 768,
      height: 256,
      outerFrame: '#191716',
      outerFrameWidth: 10,
      background: '#161311',
      border: '#7c6438',
      borderWidth: 3,
      radius: 8,
      padding: 20,
      anisotropy,
    },
    'plaque',
  );
}

/** 门楣上的「下一页 / 上一页」提示 */
export function createDoorTexture(
  device: pc.GraphicsDevice,
  label: string,
  sub: string,
  anisotropy = 4,
): pc.Texture {
  return createLabelTexture(
    device,
    [
      { text: label, size: 60, color: '#f4e7c7', font: TITLE_FONT, weight: 700 },
      { text: sub, size: 26, color: '#c2ac82', gap: 10, weight: 400 },
    ],
    {
      width: 768,
      height: 256,
      background: 'rgba(20, 18, 16, 0.9)',
      border: '#8d6f3d',
      borderWidth: 4,
      radius: 10,
      padding: 28,
      anisotropy,
    },
    'door-sign',
  );
}
