// 迁移执行器：按文件名顺序执行 migrations/*.sql，已执行的记录在 schema_migrations 里
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, getDb } from './db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// dist/migrate.js -> ../migrations；src/migrate.ts -> ../migrations，两种运行方式都能找到
const MIGRATIONS_DIR = path.resolve(here, '../migrations');

function main(): void {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en'));

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((row) => (row as { version: string }).version),
  );

  const pending = files.filter((name) => !applied.has(name));

  if (pending.length === 0) {
    console.log(`[migrate] 没有待执行的迁移（已执行 ${applied.size} 个）`);
    closeDb();
    return;
  }

  const record = db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)');
  const applyOne = db.transaction((version: string, sql: string) => {
    db.exec(sql);
    record.run(version, Date.now());
  });

  for (const name of pending) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
    applyOne(name, sql);
    console.log(`[migrate] 已执行 ${name}`);
  }

  console.log(`[migrate] 完成，本次执行 ${pending.length} 个迁移`);
  closeDb();
}

try {
  main();
} catch (error) {
  console.error('[migrate] 失败：', error instanceof Error ? error.message : error);
  closeDb();
  process.exit(1);
}
