import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_PASSWORD_LENGTH, normalizeEmail, validPassword } from './validators.js';

describe('validators 长度上限', () => {
  it('拒绝超长密码，避免 Argon2 处理超大输入', () => {
    const long = `a1${'x'.repeat(MAX_PASSWORD_LENGTH)}`;
    assert.equal(validPassword(long), null);
    assert.equal(validPassword(`a1${'x'.repeat(MAX_PASSWORD_LENGTH - 2)}`)?.length, MAX_PASSWORD_LENGTH);
  });

  it('保留至少 8 位且含字母数字的规则', () => {
    assert.equal(validPassword('abc12345'), 'abc12345');
    assert.equal(validPassword('abcdefgh'), null);
    assert.equal(validPassword('12345678'), null);
  });

  it('拒绝超过 254 字符的邮箱', () => {
    const email = `${'a'.repeat(250)}@b.co`;
    assert.equal(normalizeEmail(email), null);
  });
});
