#!/usr/bin/env bash
# 首次申请 Let's Encrypt 证书
# 前提：域名 A 记录已生效、80 端口可达、and888-web 已用 deploy/nginx 配置运行
set -euo pipefail

ROOT="${AND888_ROOT:-/opt/and888}"
DOMAIN="and888.cn"
EMAIL="${ACME_EMAIL:-admin@and888.cn}"

mkdir -p "$ROOT/letsencrypt" "$ROOT/certbot-www"

docker run --rm \
  -v "$ROOT/letsencrypt:/etc/letsencrypt" \
  -v "$ROOT/certbot-www:/var/www/certbot" \
  certbot/certbot certonly --webroot \
  -w /var/www/certbot \
  -d "$DOMAIN" -d "www.$DOMAIN" \
  --email "$EMAIL" --agree-tos --no-eff-email

echo "证书已申请。将 deploy/nginx/https.conf 挂载到 and888-web 后 reload："
echo "  docker compose exec web nginx -s reload"
