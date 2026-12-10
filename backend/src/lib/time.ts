// 时间工具：数据库一律存 UTC 毫秒，展示在前端转本地
export const now = (): number => Date.now();

export function minutes(n: number): number {
  return n * 60 * 1000;
}

export function hours(n: number): number {
  return n * 60 * 60 * 1000;
}

export function days(n: number): number {
  return n * 24 * 60 * 60 * 1000;
}

/** 当天 0 点（UTC）的时间戳，用于"今日新增"统计口径 */
export function startOfUtcDay(ts = Date.now()): number {
  return Math.floor(ts / 86400000) * 86400000;
}
