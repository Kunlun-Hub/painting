// Fastify 应用装配：插件注册、错误兜底、健康检查、业务路由
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import { APP_VERSION, BODY_LIMIT, IS_PROD, TRUST_PROXY } from './config.js';
import { getDb } from './db.js';
import { ApiError } from './lib/errors.js';
import { createMailer } from './lib/mailer.js';
import { purgeOldRateLimits } from './lib/rateLimit.js';
import { purgeExpiredSessions } from './lib/session.js';
import { issueCsrf, CSRF_COOKIE } from './lib/csrf.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerArtworkRoutes } from './routes/artworks.js';
import { registerPasswordResetRoutes } from './routes/passwordReset.js';
import { registerInteractionRoutes } from './routes/interactions.js';
import { registerAssetRoutes } from './routes/assets.js';
import { registerCommentRoutes } from './routes/comments.js';
import { registerProfileRoutes } from './routes/profiles.js';
import { registerZooRoutes } from './routes/zoo.js';
import { registerBlessingRoutes } from './routes/blessings.js';
import { registerFollowerRoutes } from './routes/followers.js';
import { registerHallRoutes } from './routes/hall.js';
import { registerTownRoutes } from './routes/town.js';

/** 从任意抛出物里安全取字段 */
function readErrorField(error: unknown, field: 'statusCode' | 'code' | 'message'): unknown {
  if (error && typeof error === 'object' && field in error) {
    return (error as Record<string, unknown>)[field];
  }
  return undefined;
}

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      // 统一 JSON 日志，docker logs 好检索；不打印请求体
      level: IS_PROD ? 'info' : 'debug',
      serializers: {
        req(request) {
          return {
            method: request.method,
            url: request.url,
            ip: request.ip,
          };
        },
      },
    },
    bodyLimit: BODY_LIMIT,
    trustProxy: TRUST_PROXY,
  });

  // 注册 cookie 插件（session 与 csrf 都依赖）
  await app.register(cookie);
  // 展厅同场使用 WebSocket；单条消息很小，限制 payload 防止滥用
  await app.register(websocket, { options: { maxPayload: 4096 } });

  // 统一错误格式，绝不把堆栈/路径回给客户端
  app.setErrorHandler((error: unknown, request, reply) => {
    request.log.error({ err: error }, '请求处理失败');

    // 业务错误优先，保留 extra 字段（如 REJECTED 的 review_note）
    if (error instanceof ApiError) {
      return reply.status(error.status).send({
        ok: false,
        code: error.code,
        message: error.message,
        ...(error.extra ?? {}),
      });
    }

    const rawStatus = readErrorField(error, 'statusCode');
    const statusCode =
      typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;

    if (statusCode >= 500) {
      return reply.status(500).send({ ok: false, code: 'INTERNAL_ERROR', message: '服务暂时不可用' });
    }

    const code = readErrorField(error, 'code');
    const message = readErrorField(error, 'message');

    return reply.status(statusCode).send({
      ok: false,
      code: typeof code === 'string' ? code : 'BAD_REQUEST',
      message: typeof message === 'string' ? message : '请求不合法',
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.status(404).send({ ok: false, code: 'NOT_FOUND', message: '接口不存在' });
  });

  // 健康检查：db 字段必须真的执行一条 SELECT 1
  app.get('/api/health', async (request, reply) => {
    let dbState: 'up' | 'down' = 'down';
    try {
      const row = getDb().prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      if (row?.ok === 1) dbState = 'up';
    } catch (error) {
      request.log.error({ err: error }, '数据库健康检查失败');
    }

    const payload = { ok: dbState === 'up', db: dbState, version: APP_VERSION };
    return reply.status(dbState === 'up' ? 200 : 503).send(payload);
  });

  // 首次访问给一个 csrf cookie，前端读出来放进请求头
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'GET' && !request.cookies?.[CSRF_COOKIE]) {
      issueCsrf(reply);
    }
  });

  // 业务路由
  const mailer = createMailer();
  await registerAuthRoutes(app, mailer);
  await registerAdminRoutes(app, mailer);
  await registerArtworkRoutes(app);
  await registerPasswordResetRoutes(app);
  await registerInteractionRoutes(app);
  await registerAssetRoutes(app);
  await registerCommentRoutes(app);
  await registerProfileRoutes(app);
  await registerZooRoutes(app);
  await registerBlessingRoutes(app);
  await registerFollowerRoutes(app);
  await registerHallRoutes(app);
  await registerTownRoutes(app);

  // 启动时清一次过期数据，之后每 6 小时再清一次
  purgeExpiredSessions();
  purgeOldRateLimits();

  const maintenance = setInterval(() => {
    try {
      purgeExpiredSessions();
      purgeOldRateLimits();
    } catch (error) {
      app.log.warn({ err: error }, '定期清理过期数据失败');
    }
  }, 6 * 60 * 60 * 1000);
  maintenance.unref();
  app.addHook('onClose', async () => clearInterval(maintenance));

  return app;
}
