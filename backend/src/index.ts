// 进程入口：启动前先探测数据库可用，再监听端口
import sharp from 'sharp';
import { HOST, PORT } from './config.js';
import { closeDb, getDb } from './db.js';
import { buildServer } from './server.js';

async function main(): Promise<void> {
  // 单线程解码：容器内存有限，避免多张大图并发解码叠加占用
  sharp.concurrency(1);

  // 启动时探一次库，配置错了尽早报出来
  getDb().prepare('SELECT 1').get();

  const app = await buildServer();
  await app.listen({ host: HOST, port: PORT });

  const shutdown = async (signal: string) => {
    app.log.info(`收到 ${signal}，正在关闭`);
    try {
      await app.close();
    } finally {
      closeDb();
      process.exit(0);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[api] 启动失败：', error instanceof Error ? error.message : error);
  closeDb();
  process.exit(1);
});
