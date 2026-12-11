import { hasAnyAttendance, type AuthUser, type EmployeeAccess, type EmployeeWithAttendance } from '@markme/shared';
import { ForbiddenError } from '../utils/errors.js';

function sameRegion(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function isAdmin(user: AuthUser): boolean {
  return user.role === 'admin';
}

/** Case-insensitive lookup of one of the user's assigned regions. Returns the canonical (assigned) name. */
export function findAllowedRegion(user: AuthUser, region: string | null | undefined): string | null {
  if (!region) return null;
  return user.assignedRegions.find((r) => sameRegion(r, region)) ?? null;
}

/** Admins can access everything; kiosk users only their assigned regions. */
export function canAccessRegion(user: AuthUser, region: string | null | undefined): boolean {
  if (isAdmin(user)) return true;
  return findAllowedRegion(user, region) !== null;
}

export interface RegionScope {
  /** Admin only: optional single-region filter. */
  cluster?: string;
  /** Kiosk only: regions the query is restricted to. */
  regions?: string[];
}

/**
 * Translates a (possibly user-supplied) region filter into a safe query scope.
 * Kiosk users are always restricted to their assigned regions; asking for a
 * region they do not have is a 403 rather than silently ignored.
 */
export function resolveRegionScope(user: AuthUser, requestedCluster?: string): RegionScope {
  const requested = requestedCluster?.trim() || undefined;

  if (isAdmin(user)) {
    return { cluster: requested };
  }

  if (requested) {
    const match = findAllowedRegion(user, requested);
    if (!match) {
      throw new ForbiddenError('You do not have access to this region', 'REGION_FORBIDDEN');
    }
    return { regions: [match] };
  }

  return { regions: [...user.assignedRegions] };
}

/**
 * Classifies how `user` relates to an employee, given the employee's home
 * region and (optionally) the region where their attendance was recorded.
 */
export function classifyEmployeeAccess(
  user: AuthUser,
  employee: EmployeeWithAttendance
): EmployeeAccess {
  if (canAccessRegion(user, employee.cluster)) return 'home';

  const att = employee.attendanceRecord;
  if (!att || !hasAnyAttendance(att)) return 'region_change';
  if (att.regionChange && canAccessRegion(user, att.checkedInRegion)) return 'region_change';
  return 'locked';
}
