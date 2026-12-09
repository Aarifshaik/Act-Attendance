import type { AppDatabase } from '../db/index.js';
import { auditLogs } from '../db/schema.js';

export interface AuditEntryInput {
  action: string;
  empId?: string | null;
  actorUserId?: number | null;
  actorUsername: string;
  details?: Record<string, unknown>;
  createdAt?: string;
}

export function recordAuditLog(db: AppDatabase, entry: AuditEntryInput): void {
  db.insert(auditLogs)
    .values({
      action: entry.action,
      empId: entry.empId ?? null,
      actorUserId: entry.actorUserId ?? null,
      actorUsername: entry.actorUsername,
      detailsJson: JSON.stringify(entry.details ?? {}),
      createdAt: entry.createdAt ?? new Date().toISOString(),
    })
    .run();
}
