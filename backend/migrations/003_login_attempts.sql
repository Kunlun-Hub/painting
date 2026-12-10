-- 003_login_attempts.sql
-- 登录失败计数与锁定（按邮箱），不放在 users 表里避免业务字段污染
CREATE TABLE IF NOT EXISTS login_attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  email        TEXT NOT NULL COLLATE NOCASE UNIQUE,
  attempts     INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER
);
