#!/usr/bin/env bash
# 部署脚本：构建 -> 迁移 -> 起容器 -> 健康检查
# 用法：/opt/and888/bin/deploy.sh
set -euo pipefail

ROOT="${AND888_ROOT:-/opt/and888}"
APP="$ROOT/app"
COMPOSE="docker compose -f $APP/docker-compose.yml -f $APP/deploy/docker-compose.prod.yml"

cd "$APP"

echo "==> 1/5 拉取代码"
if [ -d .git ]; then
  git pull --ff-only
else
  echo "    非 git 仓库，跳过（用 rsync 或上传归档同步）"
fi

echo "==> 2/5 检查环境变量"
if [ ! -f .env ]; then
  echo "错误：缺少 $APP/.env，请从 .env.example 复制并填写" >&2
  exit 1
fi

echo "==> 3/5 构建镜像"
$COMPOSE build

echo "==> 4/5 启动容器（入口会自动跑迁移）"
$COMPOSE up -d

echo "==> 5/5 健康检查"
for i in $(seq 1 30); do
  if curl -fsS --max-time 3 http://127.0.0.1:8080/api/health | grep -q '"db":"up"'; then
    echo "部署成功"
    curl -sS http://127.0.0.1:8080/api/health; echo
    exit 0
  fi
  sleep 2
done

echo "部署后健康检查失败，请查看 docker compose logs" >&2
exit 1
