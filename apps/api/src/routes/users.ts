import bcrypt from 'bcryptjs';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { createUserSchema, updateUserSchema } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toUserRecord } from '../db/mappers.js';
import { refreshTokens, users } from '../db/schema.js';
import type { RealtimeEmitters } from '../realtime/socket.js';
import { recordAuditLog } from '../services/audit.js';
import {
  getAssignedRegions,
  getAssignedRegionsByUser,
  replaceUserRegions,
} from '../services/userRegions.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { parsePositiveIntId } from '../utils/http.js';

function countActiveAdmins(db: AppDatabase): number {
  const result = db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isActive, 1)))
    .all()[0];
  return Number(result?.count ?? 0);
}

function assignRegionsOrThrow(db: AppDatabase, userId: number, regionIds: number[]): void {
  const outcome = replaceUserRegions(db, userId, regionIds);
  if (!outcome.ok) {
    throw new BadRequestError(
      `Unknown region id(s): ${outcome.missingIds.join(', ')}`,
      'REGION_NOT_FOUND'
    );
  }
}

export function createUsersRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler,
  emitters: RealtimeEmitters
): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/', (_req, res) => {
    const rows = db.select().from(users).orderBy(asc(users.id)).all();
    const regionsByUser = getAssignedRegionsByUser(
      db,
      rows.map((r) => r.id)
    );
    res.json({ users: rows.map((row) => toUserRecord(row, regionsByUser.get(row.id) ?? [])) });
  });

  router.post('/', async (req, res) => {
    const input = createUserSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const now = new Date().toISOString();

    const created = db.transaction((tx) => {
      const existing = tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.username}) = lower(${input.username})`)
        .limit(1)
        .all()[0];

      if (existing) {
        throw new ConflictError(`Username "${input.username}" already exists`, 'USERNAME_EXISTS');
      }

      const inserted = tx
        .insert(users)
        .values({
          username: input.username,
          passwordHash,
          displayName: input.displayName,
          role: input.role,
          isActive: input.isActive ? 1 : 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .all()[0];

      // Admins implicitly access every region; only kiosk users carry explicit assignments.
      if (inserted.role === 'kiosk') {
        assignRegionsOrThrow(tx, inserted.id, input.regionIds);
      }
      const assigned = getAssignedRegions(tx, inserted.id);

      recordAuditLog(tx, {
        action: 'USER_CREATED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          targetUserId: inserted.id,
          targetUsername: inserted.username,
          role: inserted.role,
          assignedRegions: assigned.map((r) => r.name),
        },
        createdAt: now,
      });

      return toUserRecord(inserted, assigned);
    });

    res.status(201).json({ user: created });
  });

  router.patch('/:id', async (req, res) => {
    const id = parsePositiveIntId(req.params.id, 'user ID');
    const input = updateUserSchema.parse(req.body);

    const passwordHash = input.password
      ? await bcrypt.hash(input.password, 12)
      : undefined;
    const now = new Date().toISOString();

    const updated = db.transaction((tx) => {
      const existing = tx.select().from(users).where(eq(users.id, id)).limit(1).all()[0];
      if (!existing) {
        throw new NotFoundError('User not found', 'USER_NOT_FOUND');
      }

      const nextRole = input.role ?? existing.role;
      const nextIsActive =
        input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive;

      if (
        existing.role === 'admin' &&
        existing.isActive === 1 &&
        (nextRole !== 'admin' || nextIsActive !== 1)
      ) {
        if (countActiveAdmins(tx) <= 1) {
          throw new BadRequestError(
            'Cannot deactivate or demote the last active admin',
            'LAST_ADMIN_GUARD'
          );
        }
      }

      // A kiosk user must always end up with at least one region.
      if (nextRole === 'kiosk') {
        const effectiveRegionCount =
          input.regionIds !== undefined
            ? new Set(input.regionIds).size
            : existing.role === 'kiosk'
              ? getAssignedRegions(tx, id).length
              : 0;
        if (effectiveRegionCount === 0) {
          throw new BadRequestError(
            'Select at least one region for a kiosk user',
            'REGIONS_REQUIRED'
          );
        }
      }

      const updateValues: Partial<typeof users.$inferInsert> = {
        updatedAt: now,
      };
      if (input.displayName !== undefined) updateValues.displayName = input.displayName;
      if (passwordHash !== undefined) updateValues.passwordHash = passwordHash;
      if (input.role !== undefined) updateValues.role = input.role;
      if (input.isActive !== undefined) updateValues.isActive = nextIsActive;

      const row = tx
        .update(users)
        .set(updateValues)
        .where(eq(users.id, id))
        .returning()
        .all()[0];

      if (nextRole === 'admin') {
        replaceUserRegions(tx, id, []);
      } else if (input.regionIds !== undefined) {
        assignRegionsOrThrow(tx, id, input.regionIds);
      }
      const assigned = getAssignedRegions(tx, id);

      const shouldRevokeTokens =
        input.isActive === false ||
        passwordHash !== undefined ||
        (input.role !== undefined && input.role !== existing.role);

      if (shouldRevokeTokens) {
        tx.update(refreshTokens)
          .set({ revokedAt: now })
          .where(and(eq(refreshTokens.userId, id), isNull(refreshTokens.revokedAt)))
          .run();
      }

      recordAuditLog(tx, {
        action: 'USER_UPDATED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          targetUserId: row.id,
          targetUsername: row.username,
          role: row.role,
          isActive: row.isActive === 1,
          assignedRegions: assigned.map((r) => r.name),
          passwordChanged: Boolean(passwordHash),
        },
        createdAt: now,
      });

      return toUserRecord(row, assigned);
    });

    // Rebuild the user's live socket rooms (or drop the sockets when deactivated).
    emitters.refreshAccess([id]);
    res.json({ user: updated });
  });

  router.delete('/:id', (req, res) => {
    const id = parsePositiveIntId(req.params.id, 'user ID');
    if (id === req.user!.id) {
      throw new BadRequestError('Cannot delete your own account', 'SELF_DELETE_BLOCKED');
    }

    const now = new Date().toISOString();

    db.transaction((tx) => {
      const existing = tx.select().from(users).where(eq(users.id, id)).limit(1).all()[0];
      if (!existing) {
        throw new NotFoundError('User not found', 'USER_NOT_FOUND');
      }

      if (existing.role === 'admin' && existing.isActive === 1) {
        if (countActiveAdmins(tx) <= 1) {
          throw new BadRequestError('Cannot delete the last active admin', 'LAST_ADMIN_GUARD');
        }
      }

      tx.delete(users).where(eq(users.id, id)).run();

      recordAuditLog(tx, {
        action: 'USER_DELETED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          targetUserId: existing.id,
          targetUsername: existing.username,
          role: existing.role,
        },
        createdAt: now,
      });
    });

    emitters.refreshAccess([id]);
    res.json({ ok: true });
  });

  return router;
}
