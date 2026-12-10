// 全局配置：所有可变项一律从环境变量读取，代码里不硬编码密钥
import 'dotenv/config';
import path from 'node:path';

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

/** 监听端口 */
export const PORT = readInt('PORT', 3000);
/** 监听地址（容器内必须 0.0.0.0） */
export const HOST = process.env.HOST ?? '0.0.0.0';
/** SQLite 文件绝对路径，目录不存在时会自动创建 */
export const DB_PATH = path.resolve(process.env.DB_PATH ?? './data/app.db');
/** 作品图片根目录；容器里指向 /app/uploads */
export const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR ?? './uploads');
/** 版本号，健康检查里返回 */
export const APP_VERSION = process.env.APP_VERSION ?? '0.1.0';
/** 生产环境标记 */
export const IS_PROD = process.env.NODE_ENV === 'production';
/** 站点对外地址，用于生成一次性链接 */
export const APP_ORIGIN = process.env.APP_ORIGIN ?? (IS_PROD ? 'https://and888.cn' : 'http://127.0.0.1:8080');
/** 请求体上限：阶段 5 要接收 base64 图片，预留 12MB */
export const BODY_LIMIT = 12 * 1024 * 1024;
/** 解码后图片上限 5MB */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** canvas_json 上限 2MB */
export const CANVAS_JSON_MAX_BYTES = 2 * 1024 * 1024;
