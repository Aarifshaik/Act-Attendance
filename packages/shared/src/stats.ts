import type {
  AttendanceRecord,
  ClusterStats,
  DeltaItem,
  DetailedAttendanceStats,
  EmployeeWithAttendance,
  KidNames,
  OtherPerson,
  TokenBadgeDelta,
} from './types.js';

export function isEmployeeEligible(employee: Pick<EmployeeWithAttendance, 'eligibility'>): boolean {
  return employee.eligibility.trim().toLowerCase() === 'eligible';
}

export function hasAnyAttendance(record: AttendanceRecord | null | undefined): boolean {
  if (!record) return false;
  return Boolean(
    record.employee ||
      record.spouse ||
      record.kid1 ||
      record.kid2 ||
      record.kid3 ||
      (record.others && record.others.some((o) => o.name.trim().length > 0))
  );
}

export function countPresentMembers(record: AttendanceRecord | null | undefined): number {
  if (!record) return 0;
  let count = 0;
  if (record.employee) count++;
  if (record.spouse) count++;
  if (record.kid1) count++;
  if (record.kid2) count++;
  if (record.kid3) count++;
  if (record.others) {
    count += record.others.filter((o) => o.name.trim().length > 0).length;
  }
  return count;
}

export function calculateDetailedStats(employees: EmployeeWithAttendance[]): DetailedAttendanceStats {
  const stats: DetailedAttendanceStats = {
    totalEmployees: employees.length,
    markedEmployees: 0,
    pendingEmployees: 0,
    totalExpectedCount: 0,
    totalPresentHeadCount: 0,
    totalIneligibleHeadCount: 0,
    eligibleBreakdown: { employee: 0, spouse: 0, kids: 0, others: 0 },
    ineligibleBreakdown: { employee: 0, spouse: 0, kids: 0, others: 0 },
  };

  for (const emp of employees) {
    const eligible = isEmployeeEligible(emp);
    const expectedCount = emp.expectedCount || 0;

    if (eligible) {
      stats.totalExpectedCount += expectedCount;
    }

    const record = emp.attendanceRecord;
    if (!record || !hasAnyAttendance(record)) {
      stats.pendingEmployees++;
      continue;
    }

    stats.markedEmployees++;
    let eligibleSlotsUsed = 0;

    if (record.employee) {
      stats.totalPresentHeadCount++;
      if (eligible && eligibleSlotsUsed < expectedCount) {
        stats.eligibleBreakdown.employee++;
        eligibleSlotsUsed++;
      } else {
        stats.ineligibleBreakdown.employee++;
        stats.totalIneligibleHeadCount++;
      }
    }

    if (record.spouse) {
      stats.totalPresentHeadCount++;
      if (eligible && eligibleSlotsUsed < expectedCount) {
        stats.eligibleBreakdown.spouse++;
        eligibleSlotsUsed++;
      } else {
        stats.ineligibleBreakdown.spouse++;
        stats.totalIneligibleHeadCount++;
      }
    }

    const kidFlags = [record.kid1, record.kid2, record.kid3];
    for (const isPresent of kidFlags) {
      if (isPresent) {
        stats.totalPresentHeadCount++;
        if (eligible && eligibleSlotsUsed < expectedCount) {
          stats.eligibleBreakdown.kids++;
          eligibleSlotsUsed++;
        } else {
          stats.ineligibleBreakdown.kids++;
          stats.totalIneligibleHeadCount++;
        }
      }
    }

    const validOthersCount = (record.others || []).filter((o) => o.name.trim().length > 0).length;
    stats.totalPresentHeadCount += validOthersCount;
    stats.ineligibleBreakdown.others += validOthersCount;
    stats.totalIneligibleHeadCount += validOthersCount;
  }

  return stats;
}

export function calculateClusterStats(
  employees: EmployeeWithAttendance[],
  regionNames: string[] = []
): ClusterStats[] {
  const grouped = new Map<string, EmployeeWithAttendance[]>();

  for (const region of regionNames) {
    const trimmed = region.trim();
    if (trimmed && !grouped.has(trimmed)) {
      grouped.set(trimmed, []);
    }
  }

  for (const emp of employees) {
    const cluster = emp.cluster.trim() || 'Unassigned';
    const list = grouped.get(cluster);
    if (list) {
      list.push(emp);
    } else {
      grouped.set(cluster, [emp]);
    }
  }

  const orderedClusters = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));

  return orderedClusters.map((cluster) => {
    const clusterEmployees = grouped.get(cluster) || [];
    const detailed = calculateDetailedStats(clusterEmployees);
    return {
      cluster,
      totalEmployees: detailed.totalEmployees,
      markedEmployees: detailed.markedEmployees,
      pendingEmployees: detailed.pendingEmployees,
      totalExpectedCount: detailed.totalExpectedCount,
      presentHeadCount: detailed.totalPresentHeadCount,
      ineligibleHeadCount: detailed.totalIneligibleHeadCount,
      eligibleBreakdown: detailed.eligibleBreakdown,
      ineligibleBreakdown: detailed.ineligibleBreakdown,
    };
  });
}

export interface AttendanceSelectionState {
  employee: boolean;
  spouse: boolean;
  kid1: boolean;
  kid2: boolean;
  kid3: boolean;
  kidNames: KidNames;
  others: OtherPerson[];
}

function getSelectionTokenCount(state: AttendanceSelectionState): number {
  let count = 0;
  if (state.employee) count++;
  if (state.spouse) count++;
  if (state.kid1 && state.kidNames.kid1?.trim()) count++;
  if (state.kid2 && state.kidNames.kid2?.trim()) count++;
  if (state.kid3 && state.kidNames.kid3?.trim()) count++;
  for (const other of state.others || []) {
    if (other.name?.trim()) count++;
  }
  return count;
}

function isEligibleAgeBracket(ageBracket: string | undefined): boolean {
  const age = (ageBracket || '').trim().toLowerCase();
  return age !== 'above 14 years' && age !== 'walk-in';
}

function getEligibleBadgeCount(
  employee: Pick<EmployeeWithAttendance, 'eligibility' | 'eligibleChildrenCount' | 'kids'>,
  state: AttendanceSelectionState
): number {
  const maxEligible = Math.max(0, employee.eligibleChildrenCount || 0);
  if (!isEmployeeEligible(employee) || maxEligible === 0) return 0;

  const masterKids = employee.kids || [];
  const namedMasterKids = new Set<string>();
  for (const kid of masterKids) {
    const trimmed = kid.name?.trim().toLowerCase();
    if (trimmed && isEligibleAgeBracket(kid.ageBracket)) {
      namedMasterKids.add(trimmed);
    }
  }

  const kids: Array<{ present: boolean; name?: string }> = [
    { present: state.kid1, name: state.kidNames.kid1 },
    { present: state.kid2, name: state.kidNames.kid2 },
    { present: state.kid3, name: state.kidNames.kid3 },
  ];

  let count = 0;
  for (let idx = 0; idx < kids.length; idx++) {
    const kid = kids[idx];
    const normalized = kid.name?.trim().toLowerCase();
    if (!kid.present || !normalized) continue;

    const slotMaster = masterKids[idx];
    const matchesNamedMaster = namedMasterKids.has(normalized);
    const matchesBlankMasterSlot =
      Boolean(slotMaster) &&
      !slotMaster.name?.trim() &&
      Boolean(slotMaster.ageBracket?.trim()) &&
      isEligibleAgeBracket(slotMaster.ageBracket);

    if (matchesNamedMaster || matchesBlankMasterSlot) {
      count++;
    }
  }

  return Math.min(count, maxEligible);
}

function toDeltaItem(diff: number): DeltaItem {
  if (diff > 0) return { type: 'issue', count: diff };
  if (diff < 0) return { type: 'collect', count: Math.abs(diff) };
  return { type: 'nochange', count: 0 };
}

export function calculateTokenAndBadgeDelta(
  employee: Pick<EmployeeWithAttendance, 'eligibility' | 'eligibleChildrenCount' | 'kids'>,
  next: AttendanceSelectionState,
  prev: AttendanceSelectionState | AttendanceRecord | null | undefined
): TokenBadgeDelta {
  const nextTokens = getSelectionTokenCount(next);
  const nextBadges = getEligibleBadgeCount(employee, next);

  if (!prev) {
    return {
      tokens: { type: nextTokens > 0 ? 'issue' : 'nochange', count: nextTokens },
      badges: { type: nextBadges > 0 ? 'issue' : 'nochange', count: nextBadges },
    };
  }

  const prevState: AttendanceSelectionState = {
    employee: prev.employee,
    spouse: prev.spouse,
    kid1: prev.kid1,
    kid2: prev.kid2,
    kid3: prev.kid3,
    kidNames: prev.kidNames || {},
    others: prev.others || [],
  };

  const prevTokens = getSelectionTokenCount(prevState);
  const prevBadges = getEligibleBadgeCount(employee, prevState);

  return {
    tokens: toDeltaItem(nextTokens - prevTokens),
    badges: toDeltaItem(nextBadges - prevBadges),
  };
}
