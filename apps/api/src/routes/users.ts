import bcrypt from 'bcryptjs';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { createUserSchema, updateUserSchema } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toUserRecord } from '../db/mappers.js';
import { refreshTokens, users } from '../db/schema.js';
import { recordAuditLog } from '../services/audit.js';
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

export function createUsersRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler
): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/', (_req, res) => {
    const rows = db.select().from(users).orderBy(asc(users.id)).all();
    res.json({ users: rows.map(toUserRecord) });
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
          assignedCluster: input.assignedCluster ?? null,
          isActive: input.isActive ? 1 : 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .all()[0];

      recordAuditLog(tx, {
        action: 'USER_CREATED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          targetUserId: inserted.id,
          targetUsername: inserted.username,
          role: inserted.role,
          assignedCluster: inserted.assignedCluster,
        },
        createdAt: now,
      });

      return toUserRecord(inserted);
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

      const updateValues: Partial<typeof users.$inferInsert> = {
        updatedAt: now,
      };
      if (input.displayName !== undefined) updateValues.displayName = input.displayName;
      if (passwordHash !== undefined) updateValues.passwordHash = passwordHash;
      if (input.role !== undefined) updateValues.role = input.role;
      if (input.assignedCluster !== undefined) {
        updateValues.assignedCluster = input.assignedCluster;
      }
      if (input.isActive !== undefined) updateValues.isActive = nextIsActive;

      const row = tx
        .update(users)
        .set(updateValues)
        .where(eq(users.id, id))
        .returning()
        .all()[0];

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
          assignedCluster: row.assignedCluster,
          passwordChanged: Boolean(passwordHash),
        },
        createdAt: now,
      });

      return toUserRecord(row);
    });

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

    res.json({ ok: true });
  });

  return router;
}
