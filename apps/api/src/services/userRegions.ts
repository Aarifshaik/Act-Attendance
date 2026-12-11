import { asc, eq, inArray } from 'drizzle-orm';
import type { AuthUser } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toAuthUser } from '../db/mappers.js';
import { regions, userRegions, type UserRow } from '../db/schema.js';

export interface AssignedRegion {
  id: number;
  name: string;
}

/** Regions explicitly assigned to a user, ordered by name. */
export function getAssignedRegions(db: AppDatabase, userId: number): AssignedRegion[] {
  return db
    .select({ id: regions.id, name: regions.name })
    .from(userRegions)
    .innerJoin(regions, eq(userRegions.regionId, regions.id))
    .where(eq(userRegions.userId, userId))
    .orderBy(asc(regions.name))
    .all();
}

/** Assigned regions for many users in one query, keyed by user id. */
export function getAssignedRegionsByUser(
  db: AppDatabase,
  userIds: number[]
): Map<number, AssignedRegion[]> {
  const result = new Map<number, AssignedRegion[]>();
  if (userIds.length === 0) return result;

  const rows = db
    .select({ userId: userRegions.userId, id: regions.id, name: regions.name })
    .from(userRegions)
    .innerJoin(regions, eq(userRegions.regionId, regions.id))
    .where(inArray(userRegions.userId, userIds))
    .orderBy(asc(regions.name))
    .all();

  for (const row of rows) {
    const list = result.get(row.userId) ?? [];
    list.push({ id: row.id, name: row.name });
    result.set(row.userId, list);
  }
  return result;
}

/** Replaces the user's region assignments. Region ids must all exist. Returns false when an id is unknown. */
export function replaceUserRegions(
  db: AppDatabase,
  userId: number,
  regionIds: number[]
): { ok: true } | { ok: false; missingIds: number[] } {
  const unique = Array.from(new Set(regionIds));
  if (unique.length > 0) {
    const found = db
      .select({ id: regions.id })
      .from(regions)
      .where(inArray(regions.id, unique))
      .all()
      .map((r) => r.id);
    const missingIds = unique.filter((id) => !found.includes(id));
    if (missingIds.length > 0) {
      return { ok: false, missingIds };
    }
  }

  db.delete(userRegions).where(eq(userRegions.userId, userId)).run();
  if (unique.length > 0) {
    db.insert(userRegions)
      .values(unique.map((regionId) => ({ userId, regionId })))
      .run();
  }
  return { ok: true };
}

/** Builds the AuthUser (with region names resolved from the DB) for a user row. */
export function buildAuthUser(db: AppDatabase, row: UserRow): AuthUser {
  if (row.role === 'admin') {
    return toAuthUser(row, []);
  }
  return toAuthUser(
    row,
    getAssignedRegions(db, row.id).map((r) => r.name)
  );
}
