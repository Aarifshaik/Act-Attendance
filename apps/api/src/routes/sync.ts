import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import type { AppDatabase } from '../db/index.js';
import { appMeta } from '../db/schema.js';
import { listEmployeesWithAttendance, listRegions } from '../services/employeesQuery.js';
import { getQueryString } from '../utils/http.js';

export function createSyncRouter(db: AppDatabase, requireAuth: RequestHandler): Router {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    const sinceRaw = getQueryString(req.query.since);
    const cluster = getQueryString(req.query.cluster);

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

    if (fullReloadRequired) {
      res.json({
        employees: listEmployeesWithAttendance(db, { cluster }),
        regions: listRegions(db),
        syncedAt,
        fullReloadRequired: true,
      });
      return;
    }

    const sinceIso = new Date(sinceMs).toISOString();
    res.json({
      employees: listEmployeesWithAttendance(db, { cluster, since: sinceIso }),
      regions: listRegions(db),
      syncedAt,
      fullReloadRequired: false,
    });
  });

  return router;
}
