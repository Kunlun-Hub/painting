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
  border?: string;
  borderWidth?: number;
  radius?: number;
  padding?: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

export function createCanvasTexture(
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
    anisotropy: 8,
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

  const padding = style.padding ?? 28;
  if (style.background) {
    ctx.fillStyle = style.background;
    drawRoundedRect(ctx, 0, 0, width, height, style.radius ?? 10);
    ctx.fill();
  }
  if (style.border) {
    ctx.strokeStyle = style.border;
    ctx.lineWidth = style.borderWidth ?? 4;
    drawRoundedRect(
      ctx,
      (style.borderWidth ?? 4) / 2,
      (style.borderWidth ?? 4) / 2,
      width - (style.borderWidth ?? 4),
      height - (style.borderWidth ?? 4),
      (style.radius ?? 10) - (style.borderWidth ?? 4) / 2,
    );
    ctx.stroke();
  }

  const totalGap = lines.reduce((sum, line, i) => sum + (i === 0 ? 0 : (line.gap ?? 0)), 0);
  // 先按「行高 ≈ 字号 × 1.15」估算总高，再整体垂直居中
  const totalHeight = lines.reduce((sum, line) => sum + line.size * 1.15, 0) + totalGap;
  let y = Math.max(padding, (height - totalHeight) / 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const line of lines) {
    let size = line.size;
    const maxWidth = width - padding * 2;
    ctx.font = `${line.weight ?? 600} ${size}px ${line.font ?? BODY_FONT}`;
    // 太长就缩字号，避免溢出版面
    while (size > 12 && ctx.measureText(line.text).width > maxWidth) {
      size -= 2;
      ctx.font = `${line.weight ?? 600} ${size}px ${line.font ?? BODY_FONT}`;
    }
    y += line.gap ?? 0;
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, width / 2, y);
    y += size * 1.15;
  }

  return createCanvasTexture(device, canvas, name);
}

/** 展厅标题牌 */
export function createHallTitleTexture(
  device: pc.GraphicsDevice,
  title: string,
  subtitle: string,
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
    },
    'hall-title',
  );
}

/** 画作铭牌：序号、标题、作者 */
export function createPlaqueTexture(
  device: pc.GraphicsDevice,
  index: number,
  title: string,
  author: string,
  status?: 'draft' | 'published' | 'removed',
): pc.Texture {
  const serial = `${String(index + 1).padStart(2, '0')}${status === 'draft' ? ' · 草稿' : ''}`;
  return createLabelTexture(
    device,
    [
      { text: serial, size: 26, color: '#b39662', weight: 500, font: BODY_FONT },
      { text: title, size: 46, color: '#f2e8d6', font: TITLE_FONT, weight: 700, gap: 6 },
      { text: author, size: 27, color: '#9d9187', weight: 400, gap: 6 },
    ],
    {
      width: 768,
      height: 256,
      background: 'rgba(22, 19, 17, 0.94)',
      border: '#7c6438',
      borderWidth: 3,
      radius: 8,
      padding: 26,
    },
    'plaque',
  );
}

/** 门楣上的「下一页 / 上一页」提示 */
export function createDoorTexture(device: pc.GraphicsDevice, label: string, sub: string): pc.Texture {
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
    },
    'door-sign',
  );
}
