import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { days, hours, minutes, startOfUtcDay } from './time.js';

describe('time helpers', () => {
  it('换算分钟 / 小时 / 天', () => {
    assert.equal(minutes(2), 120_000);
    assert.equal(hours(2), 7_200_000);
    assert.equal(days(2), 172_800_000);
  });

  it('按 UTC 零点取整', () => {
    const ts = Date.UTC(2026, 4, 17, 13, 45, 12);
    assert.equal(startOfUtcDay(ts), Date.UTC(2026, 4, 17));
  });
});