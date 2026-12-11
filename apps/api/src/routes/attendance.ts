import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import {
  calculateTokenAndBadgeDelta,
  canHaveEligibleChildren,
  hasAnyAttendance,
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
import { getEmployeeWithAttendanceById } from '../services/employeesQuery.js';
import { canAccessRegion, findAllowedRegion, isAdmin } from '../services/regionAccess.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { getStringParam } from '../utils/http.js';

function sameRegion(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function createAttendanceRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  emitters: RealtimeEmitters
): Router {
  const router = Router();

  router.put('/:empId', requireAuth, (req, res) => {
    const user = req.user!;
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
      const prevHasAttendance = hasAnyAttendance(currentFormatted.attendanceRecord);

      // ---- Region authorisation -------------------------------------------------------------
      // home:  employee belongs to one of the user's regions (admins: always)
      // guest: employee belongs to another region; attendance is recorded as REGION_CHANGE
      let mode: 'home' | 'guest' = 'home';
      let guestRegion: string | null = null;

      if (!isAdmin(user) && !canAccessRegion(user, empRow.cluster)) {
        if (user.assignedRegions.length === 0) {
          throw new ForbiddenError('You are not assigned to any region', 'REGION_FORBIDDEN');
        }

        if (
          prevHasAttendance &&
          attRow?.regionChange === 1 &&
          canAccessRegion(user, attRow.checkedInRegion)
        ) {
          // This desk made the region-change check-in; it may keep editing it.
          mode = 'guest';
          guestRegion = findAllowedRegion(user, attRow.checkedInRegion);
        } else if (!prevHasAttendance) {
          mode = 'guest';
          if (input.checkedInRegion) {
            guestRegion = findAllowedRegion(user, input.checkedInRegion);
            if (!guestRegion) {
              throw new ForbiddenError(
                'You do not have access to the selected check-in region',
                'REGION_FORBIDDEN'
              );
            }
          } else if (user.assignedRegions.length === 1) {
            guestRegion = user.assignedRegions[0];
          } else {
            throw new BadRequestError(
              'Select the region you are checking this employee in at',
              'CHECKED_IN_REGION_REQUIRED'
            );
          }
        } else {
          throw new ForbiddenError(
            `This employee belongs to ${empRow.cluster} and has already been checked in elsewhere`,
            'REGION_FORBIDDEN'
          );
        }
      }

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

      const tokenBadgeDelta = calculateTokenAndBadgeDelta(
        currentFormatted,
        effectiveSelection,
        currentFormatted.attendanceRecord
      );

      const previousCheckedInRegion = attRow?.checkedInRegion ?? null;

      // ---- Reset: nobody selected -> remove the attendance record ---------------------------
      const isEmptySelection =
        !effectiveSelection.employee &&
        !effectiveSelection.spouse &&
        !effectiveSelection.kid1 &&
        !effectiveSelection.kid2 &&
        !effectiveSelection.kid3 &&
        effectiveSelection.others.length === 0;

      if (isEmptySelection) {
        if (!attRow) {
          throw new BadRequestError(
            'At least one attendee must be marked present (for this employee, add accompanying children under Others)',
            'NO_ATTENDEES'
          );
        }

        if (empRow.isWalkIn === 1) {
          tx.delete(employees).where(eq(employees.empId, empId)).run();
          recordAuditLog(tx, {
            action: 'WALK_IN_DELETED',
            empId,
            actorUserId: user.id,
            actorUsername: user.username,
            details: {
              reason: 'attendance_reset',
              name: empRow.name,
              cluster: empRow.cluster,
              previousVersion: currentVersion,
              tokenBadgeDelta,
              checkedInRegion: previousCheckedInRegion,
            },
            createdAt: now,
          });
          return {
            conflict: false as const,
            kind: 'deleted' as const,
            employee: currentFormatted,
            tokenBadgeDelta,
            previousCheckedInRegion,
          };
        }

        tx.delete(attendance).where(eq(attendance.empId, empId)).run();
        // Bump the roster row so delta syncs pick the reset up.
        tx.update(employees).set({ updatedAt: now }).where(eq(employees.empId, empId)).run();
        recordAuditLog(tx, {
          action: 'ATTENDANCE_RESET',
          empId,
          actorUserId: user.id,
          actorUsername: user.username,
          details: {
            previousVersion: currentVersion,
            tokenBadgeDelta,
            regionChange: attRow.regionChange === 1,
            checkedInRegion: previousCheckedInRegion,
          },
          createdAt: now,
        });

        const refreshed = getEmployeeWithAttendanceById(tx, empId) ?? currentFormatted;
        return {
          conflict: false as const,
          kind: 'reset' as const,
          employee: refreshed,
          tokenBadgeDelta,
          previousCheckedInRegion,
        };
      }

      // ---- Normal save ----------------------------------------------------------------------
      let regionChange = 0;
      let checkedInRegion: string | null = null;
      if (mode === 'guest') {
        regionChange = 1;
        checkedInRegion = guestRegion;
      } else if (prevHasAttendance && attRow?.regionChange === 1) {
        // Home-region (or admin) edit of a region-change entry keeps the flag.
        regionChange = 1;
        checkedInRegion = attRow.checkedInRegion;
      }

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
          markedBy: user.username,
          markedByName: user.displayName,
          markedAt: now,
          version: nextVersion,
          regionChange,
          checkedInRegion,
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
            markedBy: user.username,
            markedByName: user.displayName,
            markedAt: now,
            version: nextVersion,
            regionChange,
            checkedInRegion,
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

      const isRegionChange = regionChange === 1;
      recordAuditLog(tx, {
        action: isRegionChange
          ? attRow
            ? 'REGION_CHANGE_UPDATED'
            : 'REGION_CHANGE_MARKED'
          : attRow
            ? 'UPDATED'
            : 'MARKED',
        empId,
        actorUserId: user.id,
        actorUsername: user.username,
        details: {
          version: nextVersion,
          previousVersion: currentVersion,
          forceOverwrite: Boolean(input.forceOverwrite),
          tokenBadgeDelta,
          ...(isRegionChange
            ? { regionChange: true, nativeRegion: empRow.cluster, checkedInRegion }
            : {}),
        },
        createdAt: now,
      });

      return {
        conflict: false as const,
        kind: 'saved' as const,
        employee: toEmployeeWithAttendance(updatedEmpRow, updatedAttRow),
        tokenBadgeDelta,
        previousCheckedInRegion,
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

    const { employee, kind, tokenBadgeDelta, previousCheckedInRegion } = txResult;

    if (kind === 'deleted') {
      emitters.employeeDeleted(
        { empId: employee.empId, cluster: employee.cluster },
        previousCheckedInRegion ? [previousCheckedInRegion] : []
      );
    } else {
      if (
        kind === 'reset' &&
        previousCheckedInRegion &&
        !sameRegion(previousCheckedInRegion, employee.cluster)
      ) {
        // The desk that checked this person in no longer shows the row.
        emitters.employeeRemoved(employee.empId, [previousCheckedInRegion]);
      }
      emitters.attendanceUpdated({
        empId: employee.empId,
        cluster: employee.cluster,
        employee,
      });
    }

    const visible =
      kind === 'deleted'
        ? false
        : canAccessRegion(user, employee.cluster) ||
          canAccessRegion(user, employee.attendanceRecord?.checkedInRegion);

    res.json({
      employee,
      tokenBadgeDelta,
      reset: kind !== 'saved',
      deleted: kind === 'deleted',
      visible,
    });
  });

  return router;
}
