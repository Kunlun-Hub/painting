// 临时自检脚本：用 Node 内置 sqlite 执行 001_init.sql，验证表/索引/约束
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sql = fs.readFileSync('backend/migrations/001_init.sql', 'utf8');
const file = path.join(os.tmpdir(), `and888-check-${Date.now()}.db`);
const db = new DatabaseSync(file);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(sql);

const all = (q) => db.prepare(q).all();
const tables = all("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map((r) => r.name);
const indexes = all("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
const cols = (t) => all(`PRAGMA table_info(${t})`).map((c) => c.name);

db.prepare("INSERT INTO users (email,nickname,password_hash,role,status,created_at,updated_at) VALUES ('a@b.c','n','h','user','pending',1,1)").run();
db.prepare("INSERT INTO artworks (user_id,title,status,created_at,updated_at) VALUES (1,'t','draft',1,1)").run();

let fkRejected = false;
try {
  db.prepare("INSERT INTO artworks (user_id,title,status,created_at,updated_at) VALUES (999,'t','draft',1,1)").run();
} catch { fkRejected = true; }

let checkRejected = false;
try {
  db.prepare("INSERT INTO users (email,nickname,password_hash,role,status,created_at,updated_at) VALUES ('x@y.z','n','h','user','weird',1,1)").run();
} catch { checkRejected = true; }

let dupEmailRejected = false;
try {
  db.prepare("INSERT INTO users (email,nickname,password_hash,role,status,created_at,updated_at) VALUES ('A@B.C','n','h','user','pending',1,1)").run();
} catch { dupEmailRejected = true; }

console.log(JSON.stringify({
  tables, indexes,
  usersColumns: cols('users'),
  artworksColumns: cols('artworks'),
  fkRejected, checkRejected, dupEmailRejected,
}, null, 2));

db.close();
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
