// 创作素材上传：本地图片贴入画布
// 落盘 uploads/assets/{uuid}.{ext}，通过鉴权接口读取；不接受 SVG（XSS 风险）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { UPLOADS_DIR } from '../config.js';
import { Errors } from '../lib/errors.js';
import { assertCsrf } from '../lib/csrf.js';
import { SHARP_INPUT_OPTIONS } from '../lib/images.js';
import { consume } from '../lib/rateLimit.js';
import { sendCachedFile } from '../lib/sendFile.js';
import { requireActive } from '../lib/session.js';
import { hours, now } from '../lib/time.js';

const ASSET_MAX_BYTES = 8 * 1024 * 1024; // 8MB
const ASSET_MAX_EDGE = 3200; // 超长边缩到这个尺寸

const MAGIC: Array<{ kind: string; test: (b: Buffer) => boolean }> = [
  { kind: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { kind: 'jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: 'gif', test: (b) => b.subarray(0, 6).toString('ascii') === 'GIF87a' || b.subarray(0, 6).toString('ascii') === 'GIF89a' },
  {
    kind: 'webp',
    test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

function detectKind(buffer: Buffer): string | null {
  for (const item of MAGIC) {
    if (item.test(buffer)) return item.kind;
  }
  return null;
}

function decodeBase64(input: string): Buffer {
  const comma = input.indexOf(',');
  const raw = input.startsWith('data:') ? input.slice(comma + 1) : input;
  try {
    return Buffer.from(raw, 'base64');
  } catch {
    throw Errors.badRequest('图片数据不合法', 'INVALID_IMAGE');
  }
}

export async function registerAssetRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 上传素材 ----------
  app.post('/api/assets', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    if (!consume(`asset:upload:${user.id}`, 30, hours(1))) {
      throw Errors.tooMany('上传素材过于频繁，请稍后再试');
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const input = typeof body.image_base64 === 'string' ? body.image_base64 : '';
    if (!input) throw Errors.badRequest('缺少图片数据', 'INVALID_IMAGE');

    const buffer = decodeBase64(input);
    if (buffer.length === 0) throw Errors.badRequest('图片为空', 'INVALID_IMAGE');
    if (buffer.length > ASSET_MAX_BYTES) {
      throw Errors.badRequest('图片超过 8MB 上限', 'IMAGE_TOO_LARGE');
    }

    const kind = detectKind(buffer);
    if (!kind) throw Errors.badRequest('只接受 PNG / JPEG / GIF / WebP', 'INVALID_IMAGE');

    // 用 sharp 重新编码：既统一格式，也顺带校验真实图像头。
    // 用 WebP 而不是 PNG：照片类素材体积能小一个数量级，同时保留透明通道。
    let output: Buffer;
    try {
      output = await sharp(buffer, SHARP_INPUT_OPTIONS)
        .rotate() // 依 EXIF 自动转正
        .resize({ width: ASSET_MAX_EDGE, height: ASSET_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90, alphaQuality: 95 })
        .toBuffer();
    } catch {
      throw Errors.badRequest('图片无法解析', 'INVALID_IMAGE');
    }

    const dir = path.join(UPLOADS_DIR, 'assets');
    fs.mkdirSync(dir, { recursive: true });

    const id = crypto.randomUUID();
    const file = path.join(dir, `${id}.webp`);
    await fs.promises.writeFile(file, output);

    const meta = await sharp(output).metadata();

    return reply.status(201).send({
      ok: true,
      asset: {
        id,
        // 前端通过鉴权接口读取，不暴露真实磁盘路径
        url: `/api/assets/${id}`,
        width: meta.width ?? 0,
        height: meta.height ?? 0,
        bytes: output.length,
      },
      uploaded_by: user.id,
      at: now(),
    });
  });

  // ---------- 读取素材（鉴权） ----------
  app.get('/api/assets/:id', async (request, reply) => {
    requireActive(request);
    const raw = String((request.params as Record<string, unknown>).id ?? '');
    // 只接受 uuid，杜绝路径穿越
    if (!/^[0-9a-f-]{36}$/i.test(raw)) throw Errors.notFound('素材不存在');

    // 新素材是 WebP；兼容切换前已落盘的 PNG
    const base = path.join(UPLOADS_DIR, 'assets', raw);
    const webpFile = `${base}.webp`;
    const pngFile = `${base}.png`;
    const file = fs.existsSync(webpFile) ? webpFile : pngFile;
    if (!fs.existsSync(file)) throw Errors.notFound('素材不存在');

    return sendCachedFile(request, reply, file, {
      contentType: file.endsWith('.webp') ? 'image/webp' : 'image/png',
      cacheControl: 'private, max-age=86400, immutable',
    });
  });
}
