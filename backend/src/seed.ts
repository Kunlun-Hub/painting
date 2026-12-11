// 初始化管理员账号：密码只从 ADMIN_INIT_PASSWORD 读取，不落代码
import 'dotenv/config';
import argon2 from 'argon2';
import { closeDb, getDb } from './db.js';

const ADMIN_EMAIL = 'admin@and888.cn';
const ADMIN_NICKNAME = '管理员';

function fail(message: string): never {
  console.error(`[seed] ${message}`);
  closeDb();
  process.exit(1);
}

async function main(): Promise<void> {
  const password = process.env.ADMIN_INIT_PASSWORD ?? '';
  if (!password) {
    fail('缺少环境变量 ADMIN_INIT_PASSWORD，已跳过管理员创建');
  }
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password)) {
    fail('ADMIN_INIT_PASSWORD 至少 8 位，且必须同时包含字母和数字');
  }
  // 示例文件里出现过这个默认值，直接拒绝，避免线上沿用
  if (password === 'ChangeMe123') {
    fail('ADMIN_INIT_PASSWORD 不能使用示例默认密码，请换成自己的强密码');
  }

  const db = getDb();

  const hasUsers = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get();
  if (!hasUsers) {
    fail('未找到 users 表，请先执行 npm run migrate');
  }

  const now = Date.now();
  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456, // 19 MiB（OWASP 推荐下限），1.7G 内存下很安全
    timeCost: 2,
    parallelism: 1,
  });

  const result = db
    .prepare(
      `INSERT INTO users
         (email, nickname, password_hash, role, status, email_verified_at, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 'active', ?, ?, ?)
       ON CONFLICT(email) DO NOTHING`,
    )
    .run(ADMIN_EMAIL, ADMIN_NICKNAME, passwordHash, now, now, now);

  if (result.changes === 1) {
    console.log(`[seed] 已创建管理员 ${ADMIN_EMAIL}`);
  } else if (process.env.SEED_RESET_ADMIN === '1') {
    db.prepare(
      `UPDATE users
          SET password_hash = ?, role = 'admin', status = 'active',
              review_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
        WHERE email = ?`,
    ).run(passwordHash, now, ADMIN_EMAIL);
    console.log(`[seed] 管理员已存在，按 SEED_RESET_ADMIN=1 重置了密码与状态`);
  } else {
    console.log(`[seed] 管理员 ${ADMIN_EMAIL} 已存在，未做改动（如需重置：SEED_RESET_ADMIN=1）`);
  }

  closeDb();
}

main().catch((error) => {
  console.error('[seed] 失败：', error instanceof Error ? error.message : error);
  closeDb();
  process.exit(1);
});
