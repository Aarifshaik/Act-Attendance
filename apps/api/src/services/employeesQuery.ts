import { asc, eq, gte, or, and } from 'drizzle-orm';
import type { EmployeeWithAttendance, RegionRecord } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toEmployeeWithAttendance, toRegionRecord } from '../db/mappers.js';
import { attendance, employees, regions } from '../db/schema.js';

export function listRegions(db: AppDatabase): RegionRecord[] {
  return db
    .select()
    .from(regions)
    .orderBy(asc(regions.name))
    .all()
    .map(toRegionRecord);
}

export function listEmployeesWithAttendance(
  db: AppDatabase,
  options?: { cluster?: string; since?: string }
): EmployeeWithAttendance[] {
  const conditions = [];

  if (options?.cluster) {
    conditions.push(eq(employees.cluster, options.cluster));
  }

  if (options?.since) {
    conditions.push(
      or(gte(employees.updatedAt, options.since), gte(attendance.markedAt, options.since))
    );
  }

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
      : conditions.length === 1
        ? query.where(conditions[0]).orderBy(asc(employees.name), asc(employees.empId)).all()
        : query.where(and(...conditions)).orderBy(asc(employees.name), asc(employees.empId)).all();

  return rows.map((row) => toEmployeeWithAttendance(row.employee, row.attendance));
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
