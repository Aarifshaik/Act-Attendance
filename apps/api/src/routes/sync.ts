import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import type { AppDatabase } from '../db/index.js';
import { appMeta } from '../db/schema.js';
import {
  listEmployeesWithAttendance,
  listRegions,
  listVisibleEmployeeIds,
} from '../services/employeesQuery.js';
import { isAdmin, resolveRegionScope } from '../services/regionAccess.js';
import { getQueryString } from '../utils/http.js';

export function createSyncRouter(db: AppDatabase, requireAuth: RequestHandler): Router {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    const user = req.user!;
    const sinceRaw = getQueryString(req.query.since);
    const scope = resolveRegionScope(user, getQueryString(req.query.cluster));
    const regions = listRegions(db, isAdmin(user) ? undefined : user.assignedRegions);

    const lastReloadRow = db
      .select()
      .from(appMeta)
      .where(eq(appMeta.key, 'last_roster_reload_at'))
      .limit(1)
      .all()[0];

    const sinceMs = sinceRaw ? Date.parse(sinceRaw) : Number.NaN;
    const reloadMs = lastReloadRow ? Date.parse(lastReloadRow.value) : Number.NaN;

    const fullReloadRequired =
      !sinceRaw ||
      Number.isNaN(sinceMs) ||
      (!Number.isNaN(reloadMs) && reloadMs > sinceMs);

    const syncedAt = new Date().toISOString();

    // Ids currently visible to this user. Deltas only carry changed rows, so clients use this
    // list to drop rows that were deleted, moved to another region, or reset out of their scope.
    const employeeIds = listVisibleEmployeeIds(db, scope);

    if (fullReloadRequired) {
      res.json({
        employees: listEmployeesWithAttendance(db, scope),
        regions,
        employeeIds,
        syncedAt,
        fullReloadRequired: true,
      });
      return;
    }

    const sinceIso = new Date(sinceMs).toISOString();
    res.json({
      employees: listEmployeesWithAttendance(db, { ...scope, since: sinceIso }),
      regions,
      employeeIds,
      syncedAt,
      fullReloadRequired: false,
    });
  });

  return router;
}
