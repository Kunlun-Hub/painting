# 渲 · AND888 文字艺术站

阶段 1：项目骨架 + SQLite + 容器编排。

## 目录

```
backend/            Fastify + TypeScript + better-sqlite3
  migrations/       编号 SQL 迁移
  src/              config / db / server / index / migrate / seed
frontend/           Vue3 + Vite + TS（单页 + 子路由）
nginx/              Dockerfile + conf.d（/api 反代、SPA 回退）
docker-compose.yml  api + web 两个服务
.env.example        编排用环境变量模板
```

## 一、本地启动（不用 Docker）

需要 Node 22+（生产镜像固定 `node:22-alpine`）。本机若是 Node 24 且 `better-sqlite3` / `argon2` 安装失败，装到 Node 22 LTS 再跑。

```bash
cd backend
npm install
cp .env.example .env          # Windows: copy .env.example .env
npm run migrate
ADMIN_INIT_PASSWORD='你的密码' npm run seed   # Windows PowerShell 用 $env:ADMIN_INIT_PASSWORD='...'
npm run dev                   # http://127.0.0.1:3000
```

另开一个终端：

```bash
curl http://127.0.0.1:3000/api/health
```

期望：

```json
{"ok":true,"db":"up","version":"0.1.0"}
```

前端单独调试：

```bash
cd frontend
npm install
npm run dev                   # http://127.0.0.1:5173，/api 自动代理到 3000
```

## 二、Docker 启动

```bash
cp .env.example .env
# 编辑 .env：设置 ADMIN_INIT_PASSWORD；首次可把 SEED_ON_START 设为 1
docker compose up -d --build
curl http://127.0.0.1/api/health
```

说明：

- 本机 80 端口若被旧的 `and888-web` 占用：`docker stop and888-web && docker rm and888-web` 后再启动。
- 数据落在 `./data/app.db`，上传落在 `./uploads`，可改 `.env` 里的 `DATA_DIR` / `UPLOADS_DIR`。
- 容器内入口先跑 migrate，再按 `SEED_ON_START` 决定是否建管理员。

## 三、阶段 1 验收

```bash
# 1) 健康检查
curl -s http://127.0.0.1/api/health

# 2) 六张表（容器内）
docker compose exec api node -e "const D=require('better-sqlite3');const d=new D('/app/data/app.db');console.log(d.prepare(\"select name from sqlite_master where type='table' order by name\").all())"

# 3) 重启后数据不丢
docker compose restart api
curl -s http://127.0.0.1/api/health

# 4) 管理员账号
docker compose exec api node -e "const D=require('better-sqlite3');const d=new D('/app/data/app.db');console.log(d.prepare('select id,email,role,status from users').all())"
```

通过标准：`ok:true`、表里有 `users/sessions/artworks/email_codes/audit_logs/settings`、重启后仍在、管理员存在。

## 四、阶段 1 已定的口径

- 时间统一 UTC 毫秒整数。
- 只有会变更的表带 `updated_at`。
- `sessions/email_codes/audit_logs/settings` 严格按提示词字段清单建表。
- SQLite 开 WAL、`foreign_keys=ON`、`synchronous=NORMAL`、`busy_timeout=5000`。
- 上传目录不挂 nginx；nginx 对 `/uploads/` 直接 404。
- 前端未登录作品墙用固定骨架，不请求任何作品数据。
