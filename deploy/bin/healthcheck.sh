#!/usr/bin/env bash
# 健康检查：容器状态 + /api/health + 磁盘使用率
# crontab：*/5 * * * * /opt/and888/bin/healthcheck.sh
set -uo pipefail

ROOT="${AND888_ROOT:-/opt/and888}"
STATE_FILE="$ROOT/logs/health.state"
mkdir -p "$ROOT/logs"

fail() {
  msg="[$(date '+%F %T')] AND888 健康检查失败：$1"
  echo "$msg"
  echo "$msg" | logger -t and888-health 2>/dev/null || true
  echo "$msg" >> "$STATE_FILE"
}

ok() {
  echo "[$(date '+%F %T')] OK：$1"
}

# 1) 容器状态
for name in and888-api and888-web; do
  status="$(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo missing)"
  if [ "$status" != "running" ]; then
    fail "容器 $name 状态为 $status"
  fi
done

# 2) 接口健康
# 直连 8080 明文入口（80 会 301 跳 443，-f 会把 301 当失败）
if command -v curl >/dev/null 2>&1; then
  body="$(curl -fsS --max-time 5 http://127.0.0.1:8080/api/health || true)"
  if ! echo "$body" | grep -q '"db":"up"'; then
    fail "接口 /api/health 异常：${body:-无响应}"
  fi
  # 顺带校验 HTTPS 主站可用（只看状态码，允许 2xx/3xx）
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 https://and888.cn/api/health || echo 000)"
  case "$code" in
    200) ;;
    *) fail "HTTPS 主站 /api/health 返回 ${code}" ;;
  esac
else
  echo "警告：未安装 curl，跳过接口检查"
fi

# 3) 磁盘
usage="$(df -P / | awk 'NR==2 {gsub("%","",$5); print $5}')"
if [ "${usage:-0}" -ge 85 ]; then
  fail "根分区使用率 ${usage}%"
else
  ok "磁盘使用率 ${usage}%"
fi

echo "[$(date '+%F %T')] 检查完成"
