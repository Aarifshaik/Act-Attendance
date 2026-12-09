import { desc } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import type { AppDatabase } from '../db/index.js';
import { toAuditLogRecord } from '../db/mappers.js';
import { auditLogs } from '../db/schema.js';
import { getQueryString } from '../utils/http.js';

export function createAuditRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler
): Router {
  const router = Router();

  router.get('/', requireAuth, requireAdmin, (req, res) => {
    const rawLimit = getQueryString(req.query.limit);
    const parsedLimit = rawLimit ? Number(rawLimit) : 100;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(500, Math.max(1, Math.floor(parsedLimit)))
      : 100;

    const rows = db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.id))
      .limit(limit)
      .all();

    res.json({ logs: rows.map(toAuditLogRecord) });
  });

  return router;
}
