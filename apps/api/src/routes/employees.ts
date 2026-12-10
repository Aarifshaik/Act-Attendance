import { eq, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { createWalkInSchema, updateEmployeeSchema } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { employees, regions } from '../db/schema.js';
import type { RealtimeEmitters } from '../realtime/socket.js';
import { recordAuditLog } from '../services/audit.js';
import {
  getEmployeeWithAttendanceById,
  listEmployeesWithAttendance,
  listRegions,
} from '../services/employeesQuery.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { getQueryString, getStringParam } from '../utils/http.js';

export function createEmployeesRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler,
  emitters: RealtimeEmitters
): Router {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    const cluster = getQueryString(req.query.cluster);
    res.json({
      employees: listEmployeesWithAttendance(db, { cluster }),
      regions: listRegions(db),
      syncedAt: new Date().toISOString(),
    });
  });

  router.get('/lookup/:empId', requireAuth, (req, res) => {
    const empId = getStringParam(req.params.empId).trim();
    if (!empId) {
      res.json({ employee: null });
      return;
    }

    const match = db
      .select({ empId: employees.empId })
      .from(employees)
      .where(sql`lower(trim(${employees.empId})) = lower(trim(${empId}))`)
      .limit(1)
      .all()[0];

    const employee = match ? getEmployeeWithAttendanceById(db, match.empId) : null;
    res.json({ employee });
  });

  router.post('/walk-in', requireAuth, (req, res) => {
    const input = createWalkInSchema.parse(req.body);
    const now = new Date().toISOString();

    const result = db.transaction((tx) => {
      const existing = tx
        .select({ empId: employees.empId })
        .from(employees)
        .where(sql`lower(trim(${employees.empId})) = lower(trim(${input.empId}))`)
        .limit(1)
        .all()[0];

      if (existing) {
        const existingEmployee = getEmployeeWithAttendanceById(tx, existing.empId);
        throw new ConflictError(
          `Employee ID "${existing.empId}" already exists`,
          'EMPLOYEE_EXISTS',
          undefined,
          existingEmployee ? { employee: existingEmployee } : undefined
        );
      }

      const existingRegion = tx
        .select()
        .from(regions)
        .where(sql`lower(${regions.name}) = lower(${input.cluster})`)
        .limit(1)
        .all()[0];

      let regionAdded = false;
      let clusterName = input.cluster;
      if (!existingRegion) {
        tx.insert(regions)
          .values({
            name: input.cluster,
            isActive: 1,
            createdAt: now,
          })
          .run();
        regionAdded = true;
      } else {
        clusterName = existingRegion.name;
      }

      tx.insert(employees)
        .values({
          empId: input.empId,
          name: input.name,
          cluster: clusterName,
          eligibility: 'Not Eligible',
          eligibleChildrenCount: 0,
          expectedCount: 0,
          kidsJson: JSON.stringify([]),
          isWalkIn: 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      recordAuditLog(tx, {
        action: 'WALK_IN_CREATED',
        empId: input.empId,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          name: input.name,
          cluster: clusterName,
          eligibility: 'Not Eligible',
        },
        createdAt: now,
      });

      const employee = getEmployeeWithAttendanceById(tx, input.empId);
      if (!employee) {
        throw new Error('Failed to retrieve created walk-in employee');
      }

      return { employee, regionAdded };
    });

    if (result.regionAdded) {
      emitters.regionsUpdated({ regions: listRegions(db) });
    }
    emitters.employeeCreated({ cluster: result.employee.cluster, employee: result.employee });
    res.status(201).json({ employee: result.employee });
  });

  router.patch('/:empId', requireAuth, requireAdmin, (req, res) => {
    const empId = getStringParam(req.params.empId).trim();
    if (!empId) {
      throw new BadRequestError('Employee ID is required', 'INVALID_EMP_ID');
    }

    const input = updateEmployeeSchema.parse(req.body);
    const now = new Date().toISOString();

    const result = db.transaction((tx) => {
      const existing = tx
        .select()
        .from(employees)
        .where(eq(employees.empId, empId))
        .limit(1)
        .all()[0];

      if (!existing) {
        throw new NotFoundError('Employee not found', 'EMPLOYEE_NOT_FOUND');
      }

      let regionAdded = false;
      let nextCluster = existing.cluster;
      if (input.cluster !== undefined) {
        const existingRegion = tx
          .select()
          .from(regions)
          .where(sql`lower(${regions.name}) = lower(${input.cluster})`)
          .limit(1)
          .all()[0];

        if (!existingRegion) {
          tx.insert(regions)
            .values({
              name: input.cluster,
              isActive: 1,
              createdAt: now,
            })
            .run();
          regionAdded = true;
          nextCluster = input.cluster;
        } else {
          nextCluster = existingRegion.name;
        }
      }

      const updateValues: Partial<typeof employees.$inferInsert> = {
        updatedAt: now,
      };
      if (input.name !== undefined) updateValues.name = input.name;
      if (input.cluster !== undefined) updateValues.cluster = nextCluster;
      if (input.eligibility !== undefined) updateValues.eligibility = input.eligibility;
      if (input.eligibleChildrenCount !== undefined) {
        updateValues.eligibleChildrenCount = input.eligibleChildrenCount;
      }
      if (input.expectedCount !== undefined) updateValues.expectedCount = input.expectedCount;
      if (input.kids !== undefined) updateValues.kidsJson = JSON.stringify(input.kids);

      tx.update(employees).set(updateValues).where(eq(employees.empId, empId)).run();

      recordAuditLog(tx, {
        action: 'EMPLOYEE_UPDATED',
        empId,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: updateValues as Record<string, unknown>,
        createdAt: now,
      });

      const employee = getEmployeeWithAttendanceById(tx, empId);
      if (!employee) {
        throw new Error('Failed to retrieve updated employee');
      }

      return { employee, regionAdded };
    });

    if (result.regionAdded) {
      emitters.regionsUpdated({ regions: listRegions(db) });
    }
    emitters.attendanceUpdated({
      empId: result.employee.empId,
      cluster: result.employee.cluster,
      employee: result.employee,
    });
    res.json({ employee: result.employee });
  });

  router.delete('/:empId', requireAuth, requireAdmin, (req, res) => {
    const empId = getStringParam(req.params.empId).trim();
    if (!empId) {
      throw new BadRequestError('Employee ID is required', 'INVALID_EMP_ID');
    }

    const now = new Date().toISOString();

    const deletedCluster = db.transaction((tx) => {
      const existing = tx
        .select()
        .from(employees)
        .where(eq(employees.empId, empId))
        .limit(1)
        .all()[0];

      if (!existing) {
        throw new NotFoundError('Employee not found', 'EMPLOYEE_NOT_FOUND');
      }

      tx.delete(employees).where(eq(employees.empId, empId)).run();

      recordAuditLog(tx, {
        action: 'EMPLOYEE_DELETED',
        empId,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: { name: existing.name, cluster: existing.cluster },
        createdAt: now,
      });

      return existing.cluster;
    });

    emitters.employeeDeleted({ empId, cluster: deletedCluster });
    res.json({ ok: true });
  });

  return router;
}
