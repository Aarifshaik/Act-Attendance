import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import {
  calculateTokenAndBadgeDelta,
  canHaveEligibleChildren,
  saveAttendanceSchema,
  type AttendanceSelectionState,
  type KidInfo,
  type KidNames,
} from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toEmployeeWithAttendance } from '../db/mappers.js';
import { attendance, employees } from '../db/schema.js';
import type { RealtimeEmitters } from '../realtime/socket.js';
import { recordAuditLog } from '../services/audit.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { getStringParam } from '../utils/http.js';

export function createAttendanceRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  emitters: RealtimeEmitters
): Router {
  const router = Router();

  router.put('/:empId', requireAuth, (req, res) => {
    const empId = getStringParam(req.params.empId).trim();
    if (!empId) {
      throw new BadRequestError('Employee ID is required', 'INVALID_EMP_ID');
    }

    const input = saveAttendanceSchema.parse(req.body);
    const now = new Date().toISOString();

    const normalizedKidNames: KidNames = {};
    if (input.kidNames?.kid1?.trim()) normalizedKidNames.kid1 = input.kidNames.kid1.trim();
    if (input.kidNames?.kid2?.trim()) normalizedKidNames.kid2 = input.kidNames.kid2.trim();
    if (input.kidNames?.kid3?.trim()) normalizedKidNames.kid3 = input.kidNames.kid3.trim();

    const normalizedOthers = (input.others ?? [])
      .filter((o) => o.name.trim().length > 0)
      .map((o) => ({
        name: o.name.trim(),
        relation: (o.relation ?? '').trim(),
        ...(o.age !== undefined ? { age: o.age } : {}),
      }));

    const nextSelection: AttendanceSelectionState = {
      employee: input.employee,
      spouse: input.spouse,
      kid1: input.kid1,
      kid2: input.kid2,
      kid3: input.kid3,
      kidNames: normalizedKidNames,
      others: normalizedOthers,
    };

    const txResult = db.transaction((tx) => {
      const empRow = tx
        .select()
        .from(employees)
        .where(eq(employees.empId, empId))
        .limit(1)
        .all()[0];

      if (!empRow) {
        throw new NotFoundError('Employee not found', 'EMPLOYEE_NOT_FOUND');
      }

      const attRow = tx
        .select()
        .from(attendance)
        .where(eq(attendance.empId, empId))
        .limit(1)
        .all()[0];

      const currentFormatted = toEmployeeWithAttendance(empRow, attRow);
      const currentVersion = attRow?.version ?? null;

      if (
        input.expectedVersion !== undefined &&
        input.expectedVersion !== currentVersion &&
        !input.forceOverwrite
      ) {
        return {
          conflict: true as const,
          latest: currentFormatted,
        };
      }

      const allowChildren = canHaveEligibleChildren(currentFormatted);
      const effectiveSelection: AttendanceSelectionState = allowChildren
        ? nextSelection
        : {
            ...nextSelection,
            kid1: false,
            kid2: false,
            kid3: false,
            kidNames: {},
          };

      if (
        !effectiveSelection.employee &&
        !effectiveSelection.spouse &&
        !effectiveSelection.kid1 &&
        !effectiveSelection.kid2 &&
        !effectiveSelection.kid3 &&
        effectiveSelection.others.length === 0
      ) {
        throw new BadRequestError(
          'At least one attendee must be marked present (for this employee, add accompanying children under Others)',
          'NO_ATTENDEES'
        );
      }

      const tokenBadgeDelta = calculateTokenAndBadgeDelta(
        currentFormatted,
        effectiveSelection,
        currentFormatted.attendanceRecord
      );

      const nextVersion = (currentVersion ?? 0) + 1;

      const updatedAttRow = tx
        .insert(attendance)
        .values({
          empId,
          employee: effectiveSelection.employee ? 1 : 0,
          spouse: effectiveSelection.spouse ? 1 : 0,
          kid1: effectiveSelection.kid1 ? 1 : 0,
          kid2: effectiveSelection.kid2 ? 1 : 0,
          kid3: effectiveSelection.kid3 ? 1 : 0,
          kidNamesJson: JSON.stringify(effectiveSelection.kidNames),
          othersJson: JSON.stringify(effectiveSelection.others),
          markedBy: req.user!.username,
          markedByName: req.user!.displayName,
          markedAt: now,
          version: nextVersion,
        })
        .onConflictDoUpdate({
          target: attendance.empId,
          set: {
            employee: effectiveSelection.employee ? 1 : 0,
            spouse: effectiveSelection.spouse ? 1 : 0,
            kid1: effectiveSelection.kid1 ? 1 : 0,
            kid2: effectiveSelection.kid2 ? 1 : 0,
            kid3: effectiveSelection.kid3 ? 1 : 0,
            kidNamesJson: JSON.stringify(effectiveSelection.kidNames),
            othersJson: JSON.stringify(effectiveSelection.others),
            markedBy: req.user!.username,
            markedByName: req.user!.displayName,
            markedAt: now,
            version: nextVersion,
          },
        })
        .returning()
        .all()[0];

      const updatedKids: KidInfo[] = currentFormatted.kids.map((k) => ({ ...k }));
      const slotKeys: Array<keyof KidNames> = ['kid1', 'kid2', 'kid3'];
      let kidsChanged = false;

      if (allowChildren) {
        slotKeys.forEach((key, idx) => {
          const incomingName = effectiveSelection.kidNames[key];
          if (!incomingName) return;
          while (updatedKids.length <= idx) {
            updatedKids.push({ name: '', ageBracket: 'Walk-in' });
          }
          if ((updatedKids[idx].name ?? '').trim() !== incomingName) {
            updatedKids[idx] = {
              name: incomingName,
              ageBracket: updatedKids[idx].ageBracket?.trim() || 'Walk-in',
            };
            kidsChanged = true;
          }
        });
      }

      let updatedEmpRow = empRow;
      if (kidsChanged) {
        updatedEmpRow = tx
          .update(employees)
          .set({
            kidsJson: JSON.stringify(updatedKids),
            updatedAt: now,
          })
          .where(eq(employees.empId, empId))
          .returning()
          .all()[0];
      }

      recordAuditLog(tx, {
        action: attRow ? 'UPDATED' : 'MARKED',
        empId,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          version: nextVersion,
          previousVersion: currentVersion,
          forceOverwrite: Boolean(input.forceOverwrite),
          tokenBadgeDelta,
        },
        createdAt: now,
      });

      return {
        conflict: false as const,
        employee: toEmployeeWithAttendance(updatedEmpRow, updatedAttRow),
        tokenBadgeDelta,
      };
    });

    if (txResult.conflict) {
      res.status(409).json({
        error: 'Attendance was updated by another operator',
        code: 'VERSION_CONFLICT',
        latest: txResult.latest,
      });
      return;
    }

    emitters.attendanceUpdated({
      empId: txResult.employee.empId,
      cluster: txResult.employee.cluster,
      employee: txResult.employee,
    });

    res.json({
      employee: txResult.employee,
      tokenBadgeDelta: txResult.tokenBadgeDelta,
    });
  });

  return router;
}
