import type {
  AttendanceRecord,
  AuditLogRecord,
  AuthUser,
  EligibilityStatus,
  EmployeeWithAttendance,
  KidInfo,
  KidNames,
  OtherPerson,
  RegionRecord,
  UserRecord,
} from '@markme/shared';
import type { AttendanceRow, AuditLogRow, EmployeeRow, RegionRow, UserRow } from './schema.js';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toAuthUser(row: UserRow, assignedRegions: string[] = []): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    assignedRegions: row.role === 'admin' ? [] : assignedRegions,
  };
}

export function toUserRecord(
  row: UserRow,
  assignedRegions: Array<{ id: number; name: string }> = []
): UserRecord {
  return {
    ...toAuthUser(
      row,
      assignedRegions.map((r) => r.name)
    ),
    assignedRegionIds: row.role === 'admin' ? [] : assignedRegions.map((r) => r.id),
    isActive: row.isActive === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toRegionRecord(row: RegionRow): RegionRecord {
  return {
    id: row.id,
    name: row.name,
    isActive: row.isActive === 1,
    createdAt: row.createdAt,
  };
}

export function toAttendanceRecord(row: AttendanceRow | null | undefined): AttendanceRecord | null {
  if (!row) return null;
  const kidNames = safeJsonParse<KidNames>(row.kidNamesJson, {});
  const others = safeJsonParse<OtherPerson[]>(row.othersJson, []);
  return {
    employee: row.employee === 1,
    spouse: row.spouse === 1,
    kid1: row.kid1 === 1,
    kid2: row.kid2 === 1,
    kid3: row.kid3 === 1,
    kidNames: kidNames && typeof kidNames === 'object' ? kidNames : {},
    others: Array.isArray(others) ? others : [],
    markedBy: row.markedBy,
    markedByName: row.markedByName,
    markedAt: row.markedAt,
    version: row.version,
    regionChange: row.regionChange === 1,
    checkedInRegion: row.checkedInRegion ?? null,
  };
}

export function toEmployeeWithAttendance(
  emp: EmployeeRow,
  att: AttendanceRow | null | undefined
): EmployeeWithAttendance {
  const kids = safeJsonParse<KidInfo[]>(emp.kidsJson, []);
  const normalizedEligibility: EligibilityStatus =
    emp.eligibility.trim().toLowerCase() === 'eligible' ? 'Eligible' : 'Not Eligible';

  return {
    empId: emp.empId,
    name: emp.name,
    cluster: emp.cluster,
    eligibility: normalizedEligibility,
    eligibleChildrenCount: emp.eligibleChildrenCount,
    expectedCount: emp.expectedCount,
    kids: Array.isArray(kids) ? kids : [],
    isWalkIn: emp.isWalkIn === 1,
    createdAt: emp.createdAt,
    updatedAt: emp.updatedAt,
    attendanceRecord: toAttendanceRecord(att),
  };
}

export function toAuditLogRecord(row: AuditLogRow): AuditLogRecord {
  const details = safeJsonParse<Record<string, unknown>>(row.detailsJson, {});
  return {
    id: row.id,
    action: row.action,
    empId: row.empId ?? null,
    actorUserId: row.actorUserId ?? null,
    actorUsername: row.actorUsername,
    details: details && typeof details === 'object' && !Array.isArray(details) ? details : {},
    createdAt: row.createdAt,
  };
}
