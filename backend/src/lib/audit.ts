// 审计日志写入：所有敏感动作统一走这里
import { getDb } from '../db.js';
import { now } from './time.js';

export interface AuditInput {
  actorId?: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | number | null;
  detail?: unknown;
  ip?: string | null;
}

/** 写日志失败不应影响主流程，但会在控制台留痕 */
export function writeAudit(input: AuditInput): void {
  try {
    getDb()
      .prepare(
        `INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail, ip, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.actorId ?? null,
        input.action,
        input.targetType ?? null,
        input.targetId == null ? null : String(input.targetId),
        input.detail == null ? null : JSON.stringify(input.detail),
        input.ip ?? null,
        now(),
      );
  } catch (error) {
    console.error('[audit] 写入失败', error);
  }
}
