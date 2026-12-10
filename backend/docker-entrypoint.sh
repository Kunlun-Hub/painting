#!/bin/sh
# 容器入口：先迁移，可选初始化管理员，再启动服务
set -e

echo "[entrypoint] 执行数据库迁移"
node dist/migrate.js

if [ "$SEED_ON_START" = "1" ]; then
  echo "[entrypoint] 执行管理员初始化"
  node dist/seed.js
fi

exec "$@"
