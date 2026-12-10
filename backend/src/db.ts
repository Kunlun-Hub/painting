// 数据库单例：整个进程只持有一个同步写连接（better-sqlite3 天然串行）
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH } from './config.js';

export type Db = Database.Database;

let instance: Db | null = null;

/**
 * 获取数据库连接（首次调用时建目录、开 WAL 与外键）
 * - journal_mode = WAL：读写并发更好，崩溃恢复更稳
 * - foreign_keys = ON：SQLite 默认关闭，必须每个连接手动打开
 * - synchronous = NORMAL：WAL 下的常规安全/性能折中
 * - busy_timeout = 5000：偶发锁等待最多 5 秒
 */
export function getDb(): Db {
  if (instance) return instance;

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  instance = db;
  return db;
}

/** 优雅关闭（进程退出、脚本结束时调用） */
export function closeDb(): void {
  if (!instance) return;
  instance.close();
  instance = null;
}
