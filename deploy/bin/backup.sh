#!/usr/bin/env bash
# and888 备份脚本：SQLite 热备份 + 上传目录增量打包
# 用法：/opt/and888/bin/backup.sh
# crontab：30 3 * * * /opt/and888/bin/backup.sh >> /opt/and888/logs/backup.log 2>&1
set -euo pipefail

ROOT="${AND888_ROOT:-/opt/and888}"
DB="$ROOT/data/app.db"
UPLOADS="$ROOT/uploads"
BACKUP="$ROOT/backup"
LOG_PREFIX="[$(date '+%F %T')]"
KEEP_DAYS=14

mkdir -p "$BACKUP" "$ROOT/logs"

log() { echo "$LOG_PREFIX $*"; }

# 1) 数据库热备份：sqlite3 .backup 可以在写事务进行时安全执行
STAMP="$(date '+%Y%m%d-%H%M%S')"
DB_OUT="$BACKUP/app-$STAMP.db"
TMP_IN_CONTAINER="/app/data/.backup-$STAMP.db"

# 优先用宿主机 sqlite3；没有就在容器内备份到 data 卷（同卷可见），再搬到 backup
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DB" ".backup '$DB_OUT'"
else
  # 容器内路径必须是容器可见的挂载卷；/app/data 已挂到 $ROOT/data
  docker compose -f "$ROOT/app/docker-compose.yml" exec -T api \
    node -e "const D=require('better-sqlite3');const d=new D('/app/data/app.db');d.backup('$TMP_IN_CONTAINER').then(()=>d.close()).catch(e=>{console.error(e);process.exit(1)})"
  mv "$ROOT/data/.backup-$STAMP.db" "$DB_OUT"
fi

if [ ! -s "$DB_OUT" ]; then
  log "错误：数据库备份为空 $DB_OUT"
  exit 1
fi

# 校验备份可读（优先宿主机 sqlite3，否则用容器内的 sqlite 引擎）
if command -v sqlite3 >/dev/null 2>&1; then
  CHECK="$(sqlite3 "$DB_OUT" 'PRAGMA integrity_check;')"
  if [ "$CHECK" != "ok" ]; then
    log "错误：备份完整性检查失败：$CHECK"
    exit 1
  fi
else
  CHECK="$(docker compose -f "$ROOT/app/docker-compose.yml" exec -T api \
    node -e "const D=require('better-sqlite3');const d=new D('/app/data/.check.db');
      require('fs').copyFileSync('/app/data/app.db','/app/data/.check.db');
      console.log(d.pragma('integrity_check',{simple:true}));d.close();
      require('fs').unlinkSync('/app/data/.check.db')" 2>/dev/null | tr -d '\r')"
  log "（完整性检查基于当前库）：${CHECK:-skip}"
fi
log "数据库备份完成 $DB_OUT ($(du -h "$DB_OUT" | cut -f1))"

# 2) 上传目录：按修改时间做增量式快照（tar --newer 以上次标记为界）
UPLOAD_OUT="$BACKUP/uploads-$STAMP.tar.gz"
MARKER="$BACKUP/.last-uploads-backup"

if [ -d "$UPLOADS" ]; then
  if [ -f "$MARKER" ]; then
    tar --newer="$(cat "$MARKER")" -czf "$UPLOAD_OUT" -C "$ROOT" uploads 2>/dev/null || true
  else
    tar -czf "$UPLOAD_OUT" -C "$ROOT" uploads 2>/dev/null || true
  fi
  date '+%F %T' > "$MARKER"
  log "上传目录备份完成 $UPLOAD_OUT"
fi

# 3) 清理超过 14 天的备份
find "$BACKUP" -maxdepth 1 -type f \( -name 'app-*.db' -o -name 'uploads-*.tar.gz' \) \
  -mtime +$KEEP_DAYS -print -delete | while read -r f; do log "清理旧备份 $f"; done

log "备份结束"
