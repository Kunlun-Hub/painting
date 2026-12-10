#!/bin/bash
# and888.cn Let's Encrypt 自动续期：续期成功后热重载 nginx
# 依赖：docker compose 管理 and888-web；ACME webroot 为 /opt/and888/html
set -e

ROOT="${AND888_ROOT:-/opt/and888}"

docker run --rm \
  -v "$ROOT/letsencrypt:/etc/letsencrypt" \
  -v /var/lib/letsencrypt:/var/lib/letsencrypt \
  -v "$ROOT/html:/var/www/certbot" \
  certbot/certbot renew --webroot -w /var/www/certbot --quiet

if docker exec and888-web nginx -t 2>/dev/null; then
  docker exec and888-web nginx -s reload
  echo "[$(date '+%F %T')] 证书检查完成，nginx 已 reload"
else
  echo "[$(date '+%F %T')] nginx 配置检查失败，未 reload" >&2
  exit 1
fi
