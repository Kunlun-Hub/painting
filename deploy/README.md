# 上线部署手册

本文档对应「阶段 7」。服务器：阿里云 ECS 47.114.111.35，Ubuntu 24.04，2 核 1.7G。

## 0. 目录约定

```
/opt/and888/
├── app/            应用代码（本仓库）
├── data/app.db     SQLite（容器挂载）
├── uploads/        作品图片（容器挂载）
├── nginx/conf.d/   生产 nginx 配置
├── letsencrypt/    Let's Encrypt 证书
├── certbot-www/    ACME webroot
├── backup/         备份
├── bin/            backup.sh / healthcheck.sh / deploy.sh
└── logs/
```

## 1. 首次上线

```bash
# 1) 代码
mkdir -p /opt/and888 && cd /opt/and888
git clone <repo> app   # 或 rsync -av --exclude node_modules ./ app/
cd app

# 2) 环境变量
cp .env.example .env
# 必改：ADMIN_INIT_PASSWORD、APP_ORIGIN=https://and888.cn、SMTP_*
# 首次把 SEED_ON_START 设 1，启动后改回 0

# 3) 停掉占 80 端口的旧测试容器
docker stop and888-web 2>/dev/null || true
docker rm and888-web 2>/dev/null || true

# 4) 先起 nginx（此时用 80 的 http 配置）与 api
mkdir -p /opt/and888/nginx/conf.d
cp deploy/nginx/https.conf /opt/and888/nginx/conf.d/
# 若证书还没申请，https.conf 里的 ssl 行会让 nginx 起不来：
#   先注释掉 443 server，或用一个临时 http-only 配置跑起来申请证书

# 5) 启动
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml up -d --build
curl -s http://127.0.0.1/api/health
```

## 2. 申请证书

```bash
# 域名 A 记录必须先指向本机，且 80 可达
ACME_EMAIL=你的邮箱 bash deploy/bin/certbot-init.sh
docker compose exec web nginx -s reload
```

## 3. 定时任务

```bash
cp deploy/bin/*.sh /opt/and888/bin/ && chmod +x /opt/and888/bin/*.sh
crontab -l > /tmp/cur 2>/dev/null; cat deploy/crontab.txt >> /tmp/cur; crontab /tmp/cur
crontab -l
```

## 4. 运维要点

- **备份演练**（每季度一次）：
  ```bash
  bash /opt/and888/bin/backup.sh
  cp /opt/and888/data/app.db /tmp/app.db.bak
  rm /opt/and888/data/app.db*
  LATEST=$(ls -t /opt/and888/backup/app-*.db | head -1)
  sqlite3 "$LATEST" ".backup /opt/and888/data/app.db"
  docker compose restart api && curl -s http://127.0.0.1/api/health
  ```
- **自动拉起**：compose 已设 `restart: unless-stopped`，`docker kill and888-api` 后会自动重启。
- **日志**：`docker logs and888-api`，json-file 100m×3 轮转；nginx access log 建议由宿主机 logrotate 处理。
- **内存**：api 限 400m、web 限 100m，compose 已写死。
- **ICP 备案**：备案号下来后填进 `frontend/src/components/SiteFooter.vue` 的 `.icp`，重新 build。

## 5. 常见坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `docker pull` 超时 | Docker Hub 被墙 | 用 daocloud/npmmirror 拉取后 `docker tag` 成标准名 |
| npm 预编译二进制超时 | GitHub Releases 不可达 | Dockerfile 已用 npmmirror 镜像 |
| 容器起不来 nginx | 证书文件不存在 | 先跑 http-only 配置申请证书 |
| 80 端口被占 | 旧 and888-web | `docker stop and888-web` |
| 图片 404 | uploads 未挂载或 nginx 暴露了 /uploads | 目录只挂到 api，nginx 对 /uploads 返回 404 |
