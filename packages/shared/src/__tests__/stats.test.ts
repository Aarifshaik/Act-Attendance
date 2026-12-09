import { describe, expect, it } from 'vitest';
import {
  calculateClusterStats,
  calculateDetailedStats,
  calculateTokenAndBadgeDelta,
  hasAnyAttendance,
} from '../stats.js';
import type { EmployeeWithAttendance } from '../types.js';

function makeEmployee(overrides: Partial<EmployeeWithAttendance> = {}): EmployeeWithAttendance {
  return {
    empId: '1001',
    name: 'Test Employee',
    cluster: 'Vijayawada',
    eligibility: 'Eligible',
    eligibleChildrenCount: 2,
    expectedCount: 4,
    kids: [
      { name: 'Aarav', ageBracket: '4-7 Years' },
      { name: 'Diya', ageBracket: '8-14 Years' },
    ],
    isWalkIn: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    attendanceRecord: null,
    ...overrides,
  };
}

describe('stats & token/badge deltas', () => {
  it('computes detailed stats capping eligible counts by expectedCount and counting others as ineligible', () => {
    const eligibleEmp = makeEmployee({
      empId: '101',
      expectedCount: 3,
      attendanceRecord: {
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: false,
        kidNames: { kid1: 'Aarav', kid2: 'Diya' },
        others: [{ name: 'Uncle', relation: 'Uncle' }],
        markedBy: 'vja1',
        markedByName: 'Vijayawada Kiosk 1',
        markedAt: '2026-01-01T10:00:00.000Z',
        version: 1,
      },
    });

    const ineligibleEmp = makeEmployee({
      empId: '102',
      cluster: 'Nellore',
      eligibility: 'Not Eligible',
      eligibleChildrenCount: 0,
      expectedCount: 0,
      kids: [],
      attendanceRecord: {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        markedBy: 'nel1',
        markedByName: 'Nellore Kiosk 1',
        markedAt: '2026-01-01T10:05:00.000Z',
        version: 1,
      },
    });

    const pendingEmp = makeEmployee({ empId: '103', cluster: 'Nellore', expectedCount: 2 });

    const stats = calculateDetailedStats([eligibleEmp, ineligibleEmp, pendingEmp]);
    expect(stats.totalEmployees).toBe(3);
    expect(stats.markedEmployees).toBe(2);
    expect(stats.pendingEmployees).toBe(1);
    expect(stats.totalExpectedCount).toBe(5);
    expect(stats.totalPresentHeadCount).toBe(6);
    expect(stats.eligibleBreakdown).toEqual({ employee: 1, spouse: 1, kids: 1, others: 0 });
    expect(stats.ineligibleBreakdown).toEqual({ employee: 1, spouse: 0, kids: 1, others: 1 });
    expect(stats.totalIneligibleHeadCount).toBe(3);

    const clusterStats = calculateClusterStats([eligibleEmp, ineligibleEmp, pendingEmp], [
      'Vijayawada',
      'Nellore',
      'Visakhapatnam',
    ]);
    expect(clusterStats.map((c) => c.cluster)).toEqual(['Nellore', 'Vijayawada', 'Visakhapatnam']);
    expect(clusterStats[2].totalEmployees).toBe(0);
  });

  it('calculates token and badge deltas for initial check-in and edits', () => {
    const emp = makeEmployee({
      kids: [
        { name: 'Aarav', ageBracket: '4-7 Years' },
        { name: 'Diya', ageBracket: 'Above 14 Years' },
      ],
      eligibleChildrenCount: 1,
    });

    const initial = calculateTokenAndBadgeDelta(
      emp,
      {
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: false,
        kidNames: { kid1: 'Aarav', kid2: 'Diya' },
        others: [{ name: 'Guest', relation: 'Friend' }],
      },
      null
    );
    expect(initial.tokens).toEqual({ type: 'issue', count: 5 });
    expect(initial.badges).toEqual({ type: 'issue', count: 1 });

    const editedDown = calculateTokenAndBadgeDelta(
      emp,
      {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
      },
      {
        employee: true,
        spouse: true,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Aarav' },
        others: [],
      }
    );
    expect(editedDown.tokens).toEqual({ type: 'collect', count: 2 });
    expect(editedDown.badges).toEqual({ type: 'collect', count: 1 });

    // Blank-name CSV slot with eligible ageBracket still issues 1 badge consistently and caps at eligibleChildrenCount
    const blankSlotEmp = makeEmployee({
      eligibleChildrenCount: 1,
      kids: [{ name: '', ageBracket: '0-3 Years' }],
    });
    const blankSlotCheckIn = calculateTokenAndBadgeDelta(
      blankSlotEmp,
      {
        employee: true,
        spouse: false,
        kid1: true,
        kid2: true,
        kid3: false,
        kidNames: { kid1: 'Baby', kid2: 'Extra' },
        others: [],
      },
      null
    );
    expect(blankSlotCheckIn.badges).toEqual({ type: 'issue', count: 1 });
  });

  it('detects attendance presence cleanly', () => {
    expect(hasAnyAttendance(null)).toBe(false);
    expect(
      hasAnyAttendance({
        employee: false,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [{ name: 'Parent', relation: 'Mother' }],
        markedBy: 'vja1',
        markedByName: 'Kiosk 1',
        markedAt: '2026-01-01T10:00:00.000Z',
        version: 1,
      })
    ).toBe(true);
  });
});
