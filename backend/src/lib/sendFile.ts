// 图片流式输出：统一 Cache-Control + ETag，支持条件请求返回 304
import fs from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';

interface SendFileOptions {
  contentType: string;
  cacheControl: string;
}

/**
 * 发送磁盘上的静态图片。
 * 文件名使用随机 UUID、内容不可变，因此可以放心给较长的私有缓存；
 * ETag 用 size + mtime 生成，缓存过期后也能走 304。
 */
export function sendCachedFile(
  request: FastifyRequest,
  reply: FastifyReply,
  file: string,
  options: SendFileOptions,
): FastifyReply {
  const stat = fs.statSync(file);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  reply.header('Cache-Control', options.cacheControl);
  reply.header('Content-Type', options.contentType);
  reply.header('ETag', etag);

  const ifNoneMatch = request.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string') {
    const matched = ifNoneMatch
      .split(',')
      .some((item) => item.trim() === etag || item.trim() === '*');
    if (matched) return reply.status(304).send();
  }

  return reply.send(fs.createReadStream(file));
}