import { asc, eq, gte, inArray, or, and, type SQL } from 'drizzle-orm';
import type { EmployeeWithAttendance, RegionRecord } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toEmployeeWithAttendance, toRegionRecord } from '../db/mappers.js';
import { attendance, employees, regions } from '../db/schema.js';
import type { RegionScope } from './regionAccess.js';

export function listRegions(db: AppDatabase, allowedNames?: string[]): RegionRecord[] {
  const all = db.select().from(regions).orderBy(asc(regions.name)).all().map(toRegionRecord);
  if (!allowedNames) return all;
  const allowed = new Set(allowedNames.map((n) => n.trim().toLowerCase()));
  return all.filter((r) => allowed.has(r.name.trim().toLowerCase()));
}

export interface EmployeeQueryOptions extends RegionScope {
  since?: string;
}

function buildConditions(options?: EmployeeQueryOptions): SQL[] | null {
  const conditions: SQL[] = [];

  if (options?.cluster) {
    conditions.push(eq(employees.cluster, options.cluster));
  }

  if (options?.regions) {
    // Kiosk scope: the employee's home region, or a region-change check-in made at one of its regions.
    if (options.regions.length === 0) return null;
    const scope = or(
      inArray(employees.cluster, options.regions),
      inArray(attendance.checkedInRegion, options.regions)
    );
    if (scope) conditions.push(scope);
  }

  if (options?.since) {
    const sinceCondition = or(
      gte(employees.updatedAt, options.since),
      gte(attendance.markedAt, options.since)
    );
    if (sinceCondition) conditions.push(sinceCondition);
  }

  return conditions;
}

export function listEmployeesWithAttendance(
  db: AppDatabase,
  options?: EmployeeQueryOptions
): EmployeeWithAttendance[] {
  const conditions = buildConditions(options);
  if (conditions === null) return [];

  const query = db
    .select({
      employee: employees,
      attendance: attendance,
    })
    .from(employees)
    .leftJoin(attendance, eq(employees.empId, attendance.empId));

  const rows =
    conditions.length === 0
      ? query.orderBy(asc(employees.name), asc(employees.empId)).all()
      : query
          .where(conditions.length === 1 ? conditions[0] : and(...conditions))
          .orderBy(asc(employees.name), asc(employees.empId))
          .all();

  return rows.map((row) => toEmployeeWithAttendance(row.employee, row.attendance));
}

/** Ids of every employee currently visible within the scope (used by clients to prune stale rows). */
export function listVisibleEmployeeIds(db: AppDatabase, options?: RegionScope): string[] {
  const conditions = buildConditions(options);
  if (conditions === null) return [];

  const query = db
    .select({ empId: employees.empId })
    .from(employees)
    .leftJoin(attendance, eq(employees.empId, attendance.empId));

  const rows =
    conditions.length === 0
      ? query.all()
      : query.where(conditions.length === 1 ? conditions[0] : and(...conditions)).all();

  return rows.map((r) => r.empId);
}

export function getEmployeeWithAttendanceById(
  db: AppDatabase,
  empId: string
): EmployeeWithAttendance | null {
  const row = db
    .select({
      employee: employees,
      attendance: attendance,
    })
    .from(employees)
    .leftJoin(attendance, eq(employees.empId, attendance.empId))
    .where(eq(employees.empId, empId))
    .limit(1)
    .all()[0];

  if (!row) return null;
  return toEmployeeWithAttendance(row.employee, row.attendance);
}
