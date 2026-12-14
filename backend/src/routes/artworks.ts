// 作品路由：创作、发布、图片鉴权输出
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { getDb } from '../db.js';
import { UPLOADS_DIR, IMAGE_MAX_BYTES, CANVAS_JSON_MAX_BYTES } from '../config.js';
import { ApiError, Errors } from '../lib/errors.js';
import { writeAudit } from '../lib/audit.js';
import { assertCsrf } from '../lib/csrf.js';
import { SHARP_INPUT_OPTIONS } from '../lib/images.js';
import { consume } from '../lib/rateLimit.js';
import { requireActive, requireUser } from '../lib/session.js';
import { sendCachedFile } from '../lib/sendFile.js';
import { hours, now } from '../lib/time.js';
import {
  DAILY_VOTE_LIMIT,
  hasVotedToday,
  remainingVotesToday,
  todayKey,
} from '../lib/votes.js';

type ArtworkStatus = 'draft' | 'published' | 'removed';

interface ArtworkRow {
  id: number;
  user_id: number;
  title: string;
  canvas_json: string | null;
  image_path: string | null;
  thumb_path: string | null;
  /** 动物园用透明图（迁移 008 新增） */
  zoo_image_path: string | null;
  status: ArtworkStatus;
  /** 是否被管理员下架（作者不能自行恢复/彻底删除） */
  removed_by_admin: number;
  created_at: number;
  updated_at: number;
}

/** 创作与上传的软限制：防止账号被用来刷草稿占满磁盘 */
const DRAFT_QUOTA = 100;
const CREATE_LIMIT_PER_HOUR = 60;
const SAVE_LIMIT_PER_HOUR = 240;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 校验 base64 图片：大小 + PNG 魔数 */
function decodePngBase64(input: string): Buffer {
  const comma = input.indexOf(',');
  const raw = input.startsWith('data:') ? input.slice(comma + 1) : input;

  let buffer: Buffer;
  try {
    buffer = Buffer.from(raw, 'base64');
  } catch {
    throw Errors.badRequest('图片数据不合法', 'INVALID_IMAGE');
  }

  if (buffer.length === 0) throw Errors.badRequest('图片为空', 'INVALID_IMAGE');
  if (buffer.length > IMAGE_MAX_BYTES) {
    throw Errors.badRequest('图片超过 5MB 上限', 'IMAGE_TOO_LARGE');
  }
  if (!buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    throw Errors.badRequest('只接受 PNG 图片', 'INVALID_IMAGE');
  }
  return buffer;
}

/**
 * 画布结构合法性校验。
 * 编辑器产出 v2：{ version, background, images[], strokes[], texts[] }
 * 兼容 v1（无 background/images），统一升级落库。
 */
function validateCanvasJson(raw: string): string {
  if (raw.length > CANVAS_JSON_MAX_BYTES) {
    throw Errors.badRequest('画布数据超过 2MB 上限', 'CANVAS_TOO_LARGE');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw Errors.badRequest('画布数据不是合法 JSON', 'INVALID_CANVAS');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Errors.badRequest('画布数据结构不正确', 'INVALID_CANVAS');
  }

  const src = parsed as Record<string, unknown>;
  const strokes = src.strokes ?? [];
  const texts = src.texts ?? [];

  if (!Array.isArray(strokes)) {
    throw Errors.badRequest('画布 strokes 必须是数组', 'INVALID_CANVAS');
  }
  if (!Array.isArray(texts)) {
    throw Errors.badRequest('画布 texts 必须是数组', 'INVALID_CANVAS');
  }
  // 防御性上限：避免超大结构拖垮渲染
  if (strokes.length > 20000 || texts.length > 500) {
    throw Errors.badRequest('画布内容过多', 'INVALID_CANVAS');
  }

  const numberOr = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const stringOr = (value: unknown, fallback: string): string =>
    typeof value === 'string' ? value : fallback;

  const BRUSH_STYLES = new Set([
    'pen',
    'brush',
    'marker',
    'highlighter',
    'spray',
    'square',
    'stamp',
  ]);
  const STAMP_SHAPES = new Set([
    'circle',
    'square',
    'triangle',
    'star',
    'heart',
    'leaf',
    'diamond',
    'cross',
    'cloud',
    'petal',
  ]);
  const BG_STYLES = new Set(['dark', 'solid', 'gradient', 'paper', 'grid', 'transparent']);

  // ---------- 背景（v2） ----------
  const rawBg = (src.background ?? {}) as Record<string, unknown>;
  const background = {
    style: BG_STYLES.has(String(rawBg.style)) ? String(rawBg.style) : 'dark',
    colorA: stringOr(rawBg.colorA, '#17131f').slice(0, 32),
    colorB: stringOr(rawBg.colorB, '#0f0d14').slice(0, 32),
  };

  // ---------- 图片图层（v2） ----------
  const rawImages = Array.isArray(src.images) ? src.images : [];
  if (!Array.isArray(src.images ?? [])) {
    throw Errors.badRequest('画布 images 必须是数组', 'INVALID_CANVAS');
  }
  if (rawImages.length > 30) {
    throw Errors.badRequest('图片图层过多', 'INVALID_CANVAS');
  }

  const cleanImages = rawImages.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw Errors.badRequest('图片结构不正确', 'INVALID_CANVAS');
    }
    const i = item as Record<string, unknown>;
    const rawSrc = String(i.src ?? '');
    // 只允许自家素材接口或内联图片，杜绝外链/脚本
    const srcOk =
      /^\/api\/assets\/[0-9a-f-]{36}$/i.test(rawSrc) ||
      /^data:image\/(png|jpeg|webp);base64,/i.test(rawSrc);
    if (!srcOk) {
      throw Errors.badRequest('图片来源不合法', 'INVALID_CANVAS');
    }
    return {
      id: stringOr(i.id, '').slice(0, 64),
      src: rawSrc.slice(0, 256 * 1024),
      x: numberOr(i.x, 0),
      y: numberOr(i.y, 0),
      width: Math.min(Math.max(numberOr(i.width, 100), 1), 4000),
      height: Math.min(Math.max(numberOr(i.height, 100), 1), 4000),
      rotation: numberOr(i.rotation, 0),
      opacity: Math.min(Math.max(numberOr(i.opacity, 1), 0), 1),
      layerId: stringOr(i.layerId, '').slice(0, 64) || undefined,
    };
  });

  const cleanStrokes = strokes.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw Errors.badRequest('笔迹结构不正确', 'INVALID_CANVAS');
    }
    const s = item as Record<string, unknown>;
    if (!Array.isArray(s.points)) {
      throw Errors.badRequest('笔迹缺少 points 数组', 'INVALID_CANVAS');
    }
    if (s.points.length % 2 !== 0 || s.points.length > 200000) {
      throw Errors.badRequest('笔迹坐标不合法', 'INVALID_CANVAS');
    }
    if (!s.points.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw Errors.badRequest('笔迹坐标必须是数字', 'INVALID_CANVAS');
    }
    const tool = s.tool === 'eraser' ? 'eraser' : 'brush';
    const style = BRUSH_STYLES.has(String(s.style)) ? String(s.style) : 'pen';

    // 变宽数组：长度必须与点数一致，值在合理区间
    let widths: number[] | undefined;
    if (Array.isArray(s.widths)) {
      if (s.widths.length !== s.points.length / 2) {
        throw Errors.badRequest('笔迹宽度数组长度不匹配', 'INVALID_CANVAS');
      }
      widths = s.widths.map((v) => Math.min(Math.max(numberOr(v, 8), 0.5), 400));
    }

    // 形状笔：图章形状与间距/旋转参数（旧数据没有这些字段时按默认值渲染）
    const stampExtras =
      style === 'stamp'
        ? {
            shape: STAMP_SHAPES.has(String(s.shape)) ? String(s.shape) : 'circle',
            spacing: Math.min(Math.max(numberOr(s.spacing, 0.7), 0.02), 5),
            stampRotation: Math.min(Math.max(numberOr(s.stampRotation, 0), -360), 360),
            stampJitter: Math.min(Math.max(numberOr(s.stampJitter, 0), 0), 180),
            stampSizeJitter: Math.min(Math.max(numberOr(s.stampSizeJitter, 0), 0), 1),
          }
        : {};

    return {
      tool,
      color: stringOr(s.color, '#f4f1ea').slice(0, 32),
      width: Math.min(Math.max(numberOr(s.width, 8), 1), 200),
      opacity: Math.min(Math.max(numberOr(s.opacity, 1), 0), 1),
      points: s.points.map((v) => Math.round((v as number) * 100) / 100),
      style,
      ...(widths ? { widths } : {}),
      ...stampExtras,
      layerId: stringOr(s.layerId, '').slice(0, 64) || undefined,
    };
  });

  const cleanTexts = texts.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw Errors.badRequest('文字结构不正确', 'INVALID_CANVAS');
    }
    const t = item as Record<string, unknown>;
    // 多行文字：上限 1000 字符
    if (typeof t.text !== 'string' || t.text.length === 0 || t.text.length > 1000) {
      throw Errors.badRequest('文字内容不合法', 'INVALID_CANVAS');
    }
    const align = t.align === 'left' || t.align === 'right' ? t.align : 'center';
    return {
      id: stringOr(t.id, '').slice(0, 64),
      text: t.text,
      x: numberOr(t.x, 0),
      y: numberOr(t.y, 0),
      fontSize: Math.min(Math.max(numberOr(t.fontSize, 96), 8), 400),
      color: stringOr(t.color, '#f4f1ea').slice(0, 32),
      fontFamily: stringOr(t.fontFamily, 'sans-serif').slice(0, 200),
      rotation: numberOr(t.rotation, 0),
      weight: Math.min(Math.max(numberOr(t.weight, 800), 100), 900),
      letterSpacing: Math.min(Math.max(numberOr(t.letterSpacing, 0), -50), 200),
      lineHeight: Math.min(Math.max(numberOr(t.lineHeight, 1.4), 0.6), 4),
      strokeWidth: Math.min(Math.max(numberOr(t.strokeWidth, 0), 0), 30),
      strokeColor: stringOr(t.strokeColor, '#0a090d').slice(0, 32),
      shadow: t.shadow !== false,
      align,
      layerId: stringOr(t.layerId, '').slice(0, 64) || undefined,
    };
  });

  // 只保留白名单字段，丢弃调用方塞进来的任何其它内容
  // 画布尺寸：旧数据无该字段时按 1600×1000 落库，保证回读一致
  const clampDim = (value: unknown, fallback: number): number => {
    const n = numberOr(value, fallback);
    return Math.round(Math.min(Math.max(n, 200), 4000));
  };
  const width = clampDim(src.width, 1600);
  const height = clampDim(src.height, 1000);

  // 图层说明：只接受 id/name/visible，最多 20 层；旧数据无该字段则不下发
  const rawLayers = Array.isArray(src.layers) ? src.layers : [];
  if (rawLayers.length > 20) {
    throw Errors.badRequest('图层过多', 'INVALID_CANVAS');
  }
  const cleanLayers = rawLayers
    .filter((l) => l && typeof l === 'object' && !Array.isArray(l))
    .map((l) => {
      const item = l as Record<string, unknown>;
      return {
        id: stringOr(item.id, '').slice(0, 64),
        name: stringOr(item.name, '图层').slice(0, 30),
        visible: item.visible !== false,
      };
    })
    .filter((l) => l.id.length > 0);

  return JSON.stringify({
    version: 2,
    width,
    height,
    background,
    ...(cleanLayers.length > 0 ? { layers: cleanLayers } : {}),
    images: cleanImages,
    strokes: cleanStrokes,
    texts: cleanTexts,
  });
}

/** 只允许作者访问；越权一律 404，避免探测存在性 */
function loadOwnArtwork(id: number, userId: number): ArtworkRow {
  const row = getDb()
    .prepare(
      `SELECT id, user_id, title, canvas_json, image_path, thumb_path, zoo_image_path, status,
              removed_by_admin, created_at, updated_at
         FROM artworks WHERE id = ? AND user_id = ?`,
    )
    .get(id, userId) as ArtworkRow | undefined;
  if (!row) throw Errors.notFound('作品不存在');
  return row;
}

function parseId(raw: unknown): number {
  const id = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(id) || id <= 0) throw Errors.badRequest('ID 不合法');
  return id;
}

function ipOf(request: FastifyRequest): string {
  return request.ip;
}

/** 落盘：随机 uuid 文件名，绝不沿用原始文件名 */
/** 由原图路径推导详情页展示图路径；旧作品可能没有，读取时回退到 PNG */
function fullPathFor(imagePath: string | null): string | null {
  return imagePath ? imagePath.replace(/\.png$/, '-full.webp') : null;
}

/**
 * 落盘：随机 uuid 文件名，绝不沿用原始文件名。
 * 同时生成四份：
 *   {uuid}.png         原图（无损存档）
 *   {uuid}-full.webp   详情页展示图（约 1600px，体积远小于 PNG）
 *   {uuid}-thumb.webp  缩略图（作品墙用）
 *   {uuid}-zoo.webp    透明底小图（动物园用，由调用方额外提供）
 */
async function persistImage(
  png: Buffer,
  zooPng?: Buffer | null,
): Promise<{
  imagePath: string;
  thumbPath: string;
  fullPath: string;
  zooImagePath: string | null;
}> {
  const dir = path.join(UPLOADS_DIR, 'artworks');
  fs.mkdirSync(dir, { recursive: true });

  const id = crypto.randomUUID();
  const imagePath = path.join(dir, `${id}.png`);
  const thumbPath = path.join(dir, `${id}-thumb.webp`);
  const fullPath = path.join(dir, `${id}-full.webp`);
  const zooImagePath = path.join(dir, `${id}-zoo.webp`);

  // 先只读图片头做尺寸校验：超过像素上限的“解压炸弹”在写盘前就拒绝，避免留下孤儿文件
  try {
    await sharp(png, SHARP_INPUT_OPTIONS).metadata();
  } catch (error) {
    console.warn('[artworks] 图片解码失败', error);
    throw Errors.badRequest('图片无法解析或尺寸过大', 'INVALID_IMAGE');
  }

  try {
    await Promise.all([
      fs.promises.writeFile(imagePath, png),
      sharp(png, SHARP_INPUT_OPTIONS)
        .resize({ width: 400, withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(thumbPath),
      // 详情图只是加速展示，失败不应阻塞作品保存（读取时会回退到原 PNG）
      sharp(png, SHARP_INPUT_OPTIONS)
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 88 })
        .toFile(fullPath)
        .catch((error) => {
          console.warn('[artworks] 详情展示图生成失败', error);
        }),
    ]);
  } catch (error) {
    console.warn('[artworks] 图片处理失败', error);
    for (const file of [imagePath, thumbPath, fullPath]) {
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch {
        /* 清理失败不影响错误返回 */
      }
    }
    throw Errors.badRequest('图片无法解析或尺寸过大', 'INVALID_IMAGE');
  }

  let savedZooPath: string | null = null;
  if (zooPng && zooPng.length > 0) {
    try {
      // 动物园里显示不大，压缩到 480 宽足够；保留透明通道
      await sharp(zooPng, SHARP_INPUT_OPTIONS)
        .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82, alphaQuality: 90 })
        .toFile(zooImagePath);
      savedZooPath = zooImagePath;
    } catch (error) {
      // 动物园图生成失败不应阻塞作品保存
      console.warn('[artworks] 动物园图生成失败', error);
      savedZooPath = null;
    }
  }

  return { imagePath, thumbPath, fullPath, zooImagePath: savedZooPath };
}

/** 解码并校验动物园透明图（PNG 魔数即可，尺寸交给 sharp 处理） */
function decodeZooImage(input: unknown): Buffer | null {
  if (typeof input !== 'string' || !input) return null;
  const comma = input.indexOf(',');
  const raw = input.startsWith('data:') ? input.slice(comma + 1) : input;
  let buffer: Buffer;
  try {
    buffer = Buffer.from(raw, 'base64');
  } catch {
    return null;
  }
  if (buffer.length === 0 || buffer.length > IMAGE_MAX_BYTES) return null;
  if (!buffer.subarray(0, 8).equals(PNG_MAGIC)) return null;
  return buffer;
}

export async function registerArtworkRoutes(app: FastifyInstance): Promise<void> {
  // ---------- 新建 ----------
  app.post('/api/artworks', async (request, reply) => {
    assertCsrf(request);
    const user = requireUser(request);

    // 创作接口限流 + 草稿配额：避免账号被用来无限写盘
    if (!consume(`artwork:create:${user.id}`, CREATE_LIMIT_PER_HOUR, hours(1))) {
      throw Errors.tooMany('创建作品过于频繁，请稍后再试');
    }
    const drafts = (
      getDb()
        .prepare("SELECT COUNT(*) AS c FROM artworks WHERE user_id = ? AND status = 'draft'")
        .get(user.id) as { c: number }
    ).c;
    if (drafts >= DRAFT_QUOTA) {
      throw Errors.badRequest(
        `草稿数量已达上限（${DRAFT_QUOTA} 件），请先整理或删除部分草稿`,
        'DRAFT_QUOTA',
      );
    }

    const body = (request.body ?? {}) as Record<string, unknown>;

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 1 || title.length > 60) {
      throw Errors.badRequest('标题需 1-60 个字符');
    }

    const canvasJson =
      typeof body.canvas_json === 'string' ? validateCanvasJson(body.canvas_json) : null;
    const image =
      typeof body.image_base64 === 'string' ? decodePngBase64(body.image_base64) : null;

    let imagePath: string | null = null;
    let thumbPath: string | null = null;
    let zooImagePath: string | null = null;
    if (image) {
      // 前端会额外导出一张「只有笔迹、透明底」的图，专供动物园使用
      const zooImage = decodeZooImage(body.zoo_image_base64);
      const saved = await persistImage(image, zooImage);
      imagePath = saved.imagePath;
      thumbPath = saved.thumbPath;
      zooImagePath = saved.zooImagePath;
    }

    const ts = now();
    const result = getDb()
      .prepare(
        `INSERT INTO artworks (user_id, title, canvas_json, image_path, thumb_path, zoo_image_path, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      )
      .run(user.id, title, canvasJson, imagePath, thumbPath, zooImagePath, ts, ts);

    const id = Number(result.lastInsertRowid);
    writeAudit({
      actorId: user.id,
      action: 'artwork.create',
      targetType: 'artwork',
      targetId: id,
      detail: { title },
      ip: ipOf(request),
    });

    return reply.status(201).send({ ok: true, id, status: 'draft' });
  });

  // ---------- 编辑 ----------
  app.put('/api/artworks/:id', async (request, reply) => {
    assertCsrf(request);
    const user = requireUser(request);
    // 30 秒自动保存约 120 次/小时，240 次/小时留出余量
    if (!consume(`artwork:save:${user.id}`, SAVE_LIMIT_PER_HOUR, hours(1))) {
      throw Errors.tooMany('保存过于频繁，请稍后再试');
    }
    const id = parseId((request.params as Record<string, unknown>).id);
    const existing = loadOwnArtwork(id, user.id);

    const body = (request.body ?? {}) as Record<string, unknown>;
    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title;
    if (nextTitle.length > 60) throw Errors.badRequest('标题最多 60 个字符');

    const canvasJson =
      typeof body.canvas_json === 'string' ? validateCanvasJson(body.canvas_json) : existing.canvas_json;

    let imagePath = existing.image_path;
    let thumbPath = existing.thumb_path;
    let zooImagePath = existing.zoo_image_path;

    if (typeof body.image_base64 === 'string') {
      // 编辑保存：重新生成原图、缩略图、动物园图，
      // 保证动物园里展示的是编辑后的最新样子。
      const zooImage = decodeZooImage(body.zoo_image_base64);
      const saved = await persistImage(decodePngBase64(body.image_base64), zooImage);
      imagePath = saved.imagePath;
      thumbPath = saved.thumbPath;
      zooImagePath = saved.zooImagePath;

      // 清理旧文件，避免磁盘无限增长（失败不影响主流程）
      const oldFiles = [
        existing.image_path,
        existing.thumb_path,
        fullPathFor(existing.image_path),
        existing.zoo_image_path,
      ];
      for (const old of oldFiles) {
        if (!old || old === imagePath || old === thumbPath || old === saved.fullPath || old === zooImagePath) {
          continue;
        }
        try {
          if (fs.existsSync(old)) fs.unlinkSync(old);
        } catch {
          /* ignore */
        }
      }
    } else if (typeof body.zoo_image_base64 === 'string') {
      // 只更新动物园图（比如只改了笔迹没导原图）
      const zooImage = decodeZooImage(body.zoo_image_base64);
      if (zooImage && imagePath) {
        const newZoo = imagePath.replace(/\.png$/, '-zoo.webp');
        try {
          await sharp(zooImage, SHARP_INPUT_OPTIONS)
            .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82, alphaQuality: 90 })
            .toFile(newZoo);
          zooImagePath = newZoo;
        } catch (error) {
          console.warn('[artworks] 更新动物园图失败', error);
        }
      }
    }

    getDb()
      .prepare(
        'UPDATE artworks SET title = ?, canvas_json = ?, image_path = ?, thumb_path = ?, zoo_image_path = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextTitle, canvasJson, imagePath, thumbPath, zooImagePath, now(), id);

    writeAudit({
      actorId: user.id,
      action: 'artwork.update',
      targetType: 'artwork',
      targetId: id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, id, status: existing.status });
  });

  // ---------- 发布 ----------
  app.post('/api/artworks/:id/publish', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const existing = loadOwnArtwork(id, user.id);

    if (!existing.image_path) {
      throw Errors.badRequest('作品还没有图片，无法发布');
    }
    if (existing.status === 'removed') {
      throw Errors.conflict('作品已下架，不能直接发布', 'INVALID_TRANSITION');
    }

    getDb()
      .prepare("UPDATE artworks SET status = 'published', updated_at = ? WHERE id = ?")
      .run(now(), id);

    writeAudit({
      actorId: user.id,
      action: 'artwork.publish',
      targetType: 'artwork',
      targetId: id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, id, status: 'published' });
  });

  // ---------- 软删除 ----------
  // ---------- 下架（软删除，可恢复） ----------
  app.delete('/api/artworks/:id', async (request, reply) => {
    assertCsrf(request);
    const user = requireUser(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const existing = loadOwnArtwork(id, user.id);

    if (existing.status === 'removed') {
      // 幂等：已经下架就不重复操作
      return reply.send({ ok: true, id, status: 'removed' });
    }

    getDb()
      .prepare("UPDATE artworks SET status = 'removed', removed_by_admin = 0, updated_at = ? WHERE id = ?")
      .run(now(), id);

    writeAudit({
      actorId: user.id,
      action: 'artwork.unpublish',
      targetType: 'artwork',
      targetId: id,
      detail: { from: existing.status },
      ip: ipOf(request),
    });

    return reply.send({ ok: true, id, status: 'removed' });
  });

  // ---------- 重新上架（恢复） ----------
  app.post('/api/artworks/:id/restore', async (request, reply) => {
    assertCsrf(request);
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const existing = loadOwnArtwork(id, user.id);

    if (existing.status !== 'removed') {
      throw Errors.conflict('只有已下架的作品可以恢复', 'INVALID_TRANSITION');
    }
    if (existing.removed_by_admin === 1) {
      throw new ApiError(
        403,
        'REMOVED_BY_ADMIN',
        '作品因违规被管理员下架，无法自行恢复，如有疑问请联系管理员',
      );
    }
    if (!existing.image_path) {
      throw Errors.badRequest('作品没有图片，无法恢复');
    }

    getDb().prepare("UPDATE artworks SET status = 'published', updated_at = ? WHERE id = ?").run(now(), id);

    writeAudit({
      actorId: user.id,
      action: 'artwork.restore',
      targetType: 'artwork',
      targetId: id,
      ip: ipOf(request),
    });

    return reply.send({ ok: true, id, status: 'published' });
  });

  // ---------- 彻底删除（不可恢复，需二次确认） ----------
  // 防误操作：必须提交与作品标题完全一致的 confirm_title，
  // 且作品必须处于已下架状态（先下架再删除，两道关）。
  app.delete('/api/artworks/:id/permanent', async (request, reply) => {
    assertCsrf(request);
    const user = requireUser(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const existing = loadOwnArtwork(id, user.id);

    if (existing.status !== 'removed') {
      throw Errors.conflict('请先下架作品，再执行彻底删除', 'MUST_UNPUBLISH_FIRST');
    }
    // 管理员下架的内容保留证据，不允许作者销毁记录
    if (existing.removed_by_admin === 1) {
      throw new ApiError(
        403,
        'REMOVED_BY_ADMIN',
        '作品因违规被管理员下架，无法自行删除，如有疑问请联系管理员',
      );
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const confirmTitle = typeof body.confirm_title === 'string' ? body.confirm_title.trim() : '';
    if (confirmTitle !== existing.title.trim()) {
      throw Errors.badRequest('标题不匹配，已取消删除', 'CONFIRM_MISMATCH');
    }

    const db = getDb();
    db.transaction(() => {
      // 关联数据由外键 ON DELETE CASCADE 清理
      db.prepare('DELETE FROM artworks WHERE id = ?').run(id);
    })();

    // 删除磁盘文件（失败不影响记录已删的事实，仅记日志）
    for (const file of [
      existing.image_path,
      existing.thumb_path,
      fullPathFor(existing.image_path),
      existing.zoo_image_path,
    ]) {
      if (!file) continue;
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch (error) {
        request.log.warn({ err: error, file }, '删除作品文件失败');
      }
    }

    writeAudit({
      actorId: user.id,
      action: 'artwork.purge',
      targetType: 'artwork',
      targetId: id,
      detail: { title: existing.title },
      ip: ipOf(request),
    });

    return reply.send({ ok: true, id });
  });

  // ---------- 我的作品 ----------
  app.get('/api/artworks/mine', async (request, reply) => {
    const user = requireUser(request);
    // 动物园字段可能因迁移未执行为空，用 coalesce 兜底
    const rows = getDb()
      .prepare(
        `SELECT id, title, status, image_path, thumb_path, created_at, updated_at,
                COALESCE(in_zoo, 1) AS in_zoo,
                COALESCE(zoo_blocked, 0) AS zoo_blocked
           FROM artworks WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .all(user.id) as Array<{
      id: number;
      title: string;
      status: ArtworkStatus;
      image_path: string | null;
      thumb_path: string | null;
      created_at: number;
      updated_at: number;
      in_zoo: number;
      zoo_blocked: number;
    }>;

    return reply.send({
      ok: true,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        has_image: Boolean(row.image_path),
        in_zoo: row.in_zoo === 1,
        zoo_blocked: row.zoo_blocked === 1,
        created_at: row.created_at,
        updated_at: row.updated_at,
      })),
    });
  });

  // ---------- 已发布作品列表（仅 active）----------
  app.get('/api/artworks', async (request, reply) => {
    const user = requireActive(request);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
    const rawSize = Number.parseInt(String(query.size ?? '24'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, 60) : 24;
    const offset = (page - 1) * size;
    const sort = query.sort === 'hot' ? 'hot' : 'latest';

    const db = getDb();
    const total = (
      db.prepare("SELECT COUNT(*) AS c FROM artworks WHERE status = 'published'").get() as { c: number }
    ).c;

    // 用子查询取计数，避免 JOIN 聚合造成行放大
    const orderBy =
      sort === 'hot'
        ? 'like_count DESC, favorite_count DESC, a.created_at DESC, a.id DESC'
        : 'a.created_at DESC, a.id DESC';

    const rows = db
      .prepare(
        `SELECT a.id, a.title, a.created_at, a.updated_at, a.user_id, u.nickname AS author,
                u.hall_public,
                (SELECT COUNT(*) FROM artwork_likes l WHERE l.artwork_id = a.id) AS like_count,
                (SELECT COUNT(*) FROM artwork_favorites f WHERE f.artwork_id = a.id) AS favorite_count,
                (SELECT COUNT(*) FROM artwork_likes l2 WHERE l2.artwork_id = a.id AND l2.user_id = ? AND l2.day_key = ?) AS liked,
                (SELECT COUNT(*) FROM artwork_favorites f2 WHERE f2.artwork_id = a.id AND f2.user_id = ?) AS favorited
           FROM artworks a JOIN users u ON u.id = a.user_id
          WHERE a.status = 'published'
          ORDER BY ${orderBy}
          LIMIT ? OFFSET ?`,
      )
      .all(user.id, todayKey(), user.id, size, offset) as Array<Record<string, unknown>>;

    return reply.send({
      ok: true,
      page,
      size,
      total,
      sort,
      items: rows.map((row) => ({ ...row, liked: row.liked === 1, favorited: row.favorited === 1 })),
    });
  });

  // ---------- 作品详情（仅 active；作者本人可看自己的草稿）----------
  app.get('/api/artworks/:id', async (request, reply) => {
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);

    const row = getDb()
      .prepare(
        `SELECT a.id, a.title, a.canvas_json, a.status, a.created_at, a.updated_at,
                u.nickname AS author, a.user_id
           FROM artworks a JOIN users u ON u.id = a.user_id
          WHERE a.id = ?`,
      )
      .get(id) as
      | {
          id: number;
          title: string;
          canvas_json: string | null;
          status: ArtworkStatus;
          created_at: number;
          updated_at: number;
          author: string;
          user_id: number;
        }
      | undefined;

    // 非作者只能看已发布；越权统一 404，避免探测存在性
    if (!row) throw Errors.notFound('作品不存在');
    if (row.user_id !== user.id && row.status !== 'published') {
      throw Errors.notFound('作品不存在');
    }

    const db = getDb();
    const day = todayKey();
    const likeCount = (
      db.prepare('SELECT COUNT(*) AS c FROM artwork_likes WHERE artwork_id = ?').get(id) as {
        c: number;
      }
    ).c;
    const dislikeCount = (
      db.prepare('SELECT COUNT(*) AS c FROM artwork_dislikes WHERE artwork_id = ?').get(id) as {
        c: number;
      }
    ).c;
    const favoriteCount = (
      db
        .prepare('SELECT COUNT(*) AS c FROM artwork_favorites WHERE artwork_id = ?')
        .get(id) as { c: number }
    ).c;
    const liked = hasVotedToday('artwork_likes', id, user.id, day);
    const disliked = hasVotedToday('artwork_dislikes', id, user.id, day);
    const favorited = Boolean(
      db
        .prepare('SELECT 1 AS x FROM artwork_favorites WHERE artwork_id = ? AND user_id = ?')
        .get(id, user.id),
    );

    return reply.send({
      ok: true,
      artwork: {
        id: row.id,
        title: row.title,
        author: row.author,
        status: row.status,
        is_owner: row.user_id === user.id,
        canvas_json: row.canvas_json ? JSON.parse(row.canvas_json) : null,
        like_count: likeCount,
        dislike_count: dislikeCount,
        favorite_count: favoriteCount,
        liked,
        disliked,
        favorited,
        like_remaining: remainingVotesToday('artwork_likes', user.id, day),
        dislike_remaining: remainingVotesToday('artwork_dislikes', user.id, day),
        daily_limit: DAILY_VOTE_LIMIT,
        created_at: row.created_at,
        updated_at: row.updated_at,
      },
    });
  });

  // ---------- 图片（鉴权流式输出）----------
  app.get('/api/artworks/:id/image', async (request, reply) => {
    const user = requireActive(request);
    const id = parseId((request.params as Record<string, unknown>).id);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const wantThumb = query.thumb === '1';

    const row = getDb()
      .prepare('SELECT image_path, thumb_path, status, user_id FROM artworks WHERE id = ?')
      .get(id) as
      | { image_path: string | null; thumb_path: string | null; status: ArtworkStatus; user_id: number }
      | undefined;

    if (!row) throw Errors.notFound('作品不存在');
    // 非作者只能看已发布的图片
    if (row.user_id !== user.id && row.status !== 'published') {
      throw Errors.notFound('作品不存在');
    }

    // 缩略图与详情图都是 WebP；详情页优先用 -full.webp，历史作品没有时回退到原 PNG。
    const fullFile = fullPathFor(row.image_path);
    const hasFull = Boolean(fullFile && fs.existsSync(fullFile));
    const file = wantThumb
      ? row.thumb_path
      : hasFull
        ? fullFile
        : row.image_path;
    if (!file || !fs.existsSync(file)) throw Errors.notFound('图片不存在');

    // 作品图会随编辑覆盖（URL 不变），必须让浏览器用 ETag 重新验证；
    // 未修改时返回 304，修改后立刻拿到新缩略图/详情图。
    return sendCachedFile(request, reply, file, {
      contentType: wantThumb || hasFull ? 'image/webp' : 'image/png',
      cacheControl: 'private, no-cache',
    });
  });
}

// 保留导出，便于后续单元测试
export { decodePngBase64, validateCanvasJson, PNG_MAGIC };
export type { ArtworkRow };
