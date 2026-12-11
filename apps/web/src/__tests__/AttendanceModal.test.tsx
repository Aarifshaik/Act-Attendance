import * as React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmployeeWithAttendance } from '@markme/shared';
import { ApiError, attendanceApi } from '@/lib/api';
import { AttendanceModal } from '@/components/AttendanceModal';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 10,
      username: 'desk.vja',
      displayName: 'Vijayawada Operator',
      role: 'kiosk',
      assignedRegions: ['Vijayawada'],
    },
    accessToken: 'test-token',
    isBooting: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    attendanceApi: {
      save: vi.fn(),
    },
  };
});

const baseEmployee: EmployeeWithAttendance = {
  empId: '18682',
  name: 'Sukesh Kumar',
  cluster: 'Nellore',
  eligibility: 'Eligible',
  eligibleChildrenCount: 1,
  expectedCount: 3,
  kids: [
    { name: 'Nirvignya A', ageBracket: '8-14 Years' },
    { name: '', ageBracket: '0-3 Years' },
  ],
  isWalkIn: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  attendanceRecord: null,
};

function ModalHarness({
  employee,
  onSaved,
  onDeleted,
  checkedInRegion,
}: {
  employee: EmployeeWithAttendance;
  onSaved: (emp: EmployeeWithAttendance) => void;
  onDeleted?: (empId: string) => void;
  checkedInRegion?: string | null;
}) {
  const [open, setOpen] = React.useState(true);
  return (
    <MotionConfig reducedMotion="always">
      <AttendanceModal
        employee={employee}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
        onDeleted={onDeleted}
        checkedInRegion={checkedInRegion}
      />
    </MotionConfig>
  );
}

describe('AttendanceModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('toggles members, adds/removes others with age, caps Kids Tokens, and renders Lunch & Kids Token popup', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    const twoKidsEmployee: EmployeeWithAttendance = {
      ...baseEmployee,
      eligibleChildrenCount: 2,
      expectedCount: 4,
      kids: [
        { name: 'Nirvignya A', ageBracket: '8-14 Years' },
        { name: '', ageBracket: '0-3 Years' },
      ],
    };

    const updatedEmployee: EmployeeWithAttendance = {
      ...twoKidsEmployee,
      attendanceRecord: {
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: true,
        kidNames: { kid1: 'Nirvignya A', kid2: 'Aarav', kid3: 'Third Kid' },
        others: [{ name: 'Rao', relation: 'Parent', age: 64 }],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-09T10:00:00.000Z',
        version: 1,
        regionChange: false,
        checkedInRegion: null,
      },
    };

    vi.mocked(attendanceApi.save).mockResolvedValueOnce({
      employee: updatedEmployee,
      tokenBadgeDelta: {
        tokens: { type: 'issue', count: 6 },
        badges: { type: 'issue', count: 2 },
      },
      reset: false,
      deleted: false,
      visible: true,
    });

    render(<ModalHarness employee={twoKidsEmployee} onSaved={onSaved} />);

    expect(screen.getByRole('heading', { name: 'Sukesh Kumar' })).toBeInTheDocument();
    expect(screen.getByText('Vijayawada Operator')).toBeInTheDocument();
    expect(screen.getByText('8-14 Years')).toBeInTheDocument();

    // Child 2 starts with empty name -> switch disabled until name is entered
    const kid2Switch = screen.getByRole('switch', { name: 'Child 2 present' });
    expect(kid2Switch).toBeDisabled();

    await user.type(screen.getByLabelText('Child 2 name'), 'Aarav');
    expect(kid2Switch).toBeEnabled();

    await user.type(screen.getByLabelText('Child 3 name'), 'Third Kid');

    await user.click(screen.getByRole('switch', { name: 'Employee present' }));
    await user.click(screen.getByRole('switch', { name: 'Spouse present' }));
    await user.click(screen.getByRole('switch', { name: 'Child 1 present' }));
    await user.click(kid2Switch);
    await user.click(screen.getByRole('switch', { name: 'Child 3 present' }));

    // Add two "Other" rows, fill first (including age without trailing zero), remove second
    await user.click(screen.getByRole('button', { name: /add other/i }));
    await user.type(screen.getByLabelText('Other attendee 1 name'), 'Rao');
    await user.type(screen.getByLabelText('Other attendee 1 relation'), 'Parent');
    const ageInput = screen.getByLabelText('Other attendee 1 age');
    await user.type(ageInput, '64');
    expect(ageInput).toHaveValue('64');

    // Live Desk Preview should show 6 Lunch Tokens and 2 Snacks Tokens / 2 Wrist Bands (capped at eligibleChildrenCount=2)
    expect(screen.getByText('Issue +6 Lunch Tokens')).toBeInTheDocument();
    expect(screen.getByText('Issue +2 Snacks Tokens')).toBeInTheDocument();
    expect(screen.getByText('Issue +2 Wrist Bands')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add other/i }));
    const removeButtons = screen.getAllByRole('button', { name: 'Remove attendee' });
    await user.click(removeButtons[1]);

    await user.click(screen.getByRole('button', { name: /save attendance/i }));

    await waitFor(() => {
      expect(attendanceApi.save).toHaveBeenCalledWith(
        '18682',
        expect.objectContaining({
          employee: true,
          spouse: true,
          kid1: true,
          kid2: true,
          kid3: true,
          kidNames: { kid1: 'Nirvignya A', kid2: 'Aarav', kid3: 'Third Kid' },
          others: [{ name: 'Rao', relation: 'Parent', age: 64 }],
          expectedVersion: null,
          forceOverwrite: false,
        })
      );
    });

    expect(onSaved).toHaveBeenCalledWith(updatedEmployee);

    // Celebratory Token Issuance AlertDialog appears with Lunch Tokens + Kids Tokens (Snacks + Wrist Bands)
    expect(await screen.findByText(/Token Issuance/i)).toBeInTheDocument();
    expect(screen.getByText('+6')).toBeInTheDocument();
    expect(screen.getAllByText('+2')).toHaveLength(2);
    expect(screen.getAllByText('Issue +6 Lunch Tokens').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Issue +2 Snacks Tokens').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Issue +2 Wrist Bands').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByText(/Token Issuance/i)).not.toBeInTheDocument();
    });
  });

  it('displays Take badges with destructive theming when reducing attendees', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    const preMarkedEmployee: EmployeeWithAttendance = {
      ...baseEmployee,
      eligibleChildrenCount: 1,
      attendanceRecord: {
        employee: true,
        spouse: true,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Nirvignya A' },
        others: [],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-09T09:50:00.000Z',
        version: 1,
        regionChange: false,
        checkedInRegion: null,
      },
    };

    render(<ModalHarness employee={preMarkedEmployee} onSaved={onSaved} />);

    // Uncheck Child 1 -> Take 1 Lunch Token, Take 1 Snacks Token, Take 1 Wrist Band
    await user.click(screen.getByRole('switch', { name: 'Child 1 present' }));

    const takeLunch = screen.getByText('Take 1 Lunch Token');
    const takeSnacks = screen.getByText('Take 1 Snacks Token');
    const takeBand = screen.getByText('Take 1 Wrist Band');

    expect(takeLunch).toBeInTheDocument();
    expect(takeSnacks).toBeInTheDocument();
    expect(takeBand).toBeInTheDocument();
    expect(takeLunch.className).toContain('bg-destructive');
    expect(takeSnacks.className).toContain('bg-destructive');
    expect(takeBand.className).toContain('bg-destructive');
  });

  it('hides Children section for Not Eligible, Walk-In, and eligibleChildrenCount=0, pre-populating master kids in Others with relation Kid', async () => {
    const user = userEvent.setup();

    const notEligibleCases: EmployeeWithAttendance[] = [
      { ...baseEmployee, eligibility: 'Not Eligible', eligibleChildrenCount: 0, kids: [] },
      { ...baseEmployee, isWalkIn: true, eligibility: 'Not Eligible', eligibleChildrenCount: 0, kids: [] },
      { ...baseEmployee, eligibility: 'Eligible', eligibleChildrenCount: 0, kids: [] },
    ];

    for (const empCase of notEligibleCases) {
      const { unmount } = render(<ModalHarness employee={empCase} onSaved={vi.fn()} />);
      expect(screen.getByRole('switch', { name: 'Employee present' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Spouse present' })).toBeInTheDocument();
      expect(screen.queryByText(/Children \(Up to 3\)/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /add other/i })).toBeInTheDocument();
      unmount();
    }

    // Master kids metadata with eligibleChildrenCount=0 -> pre-populated in Others with relation="Kid"
    const zeroEligibleWithKidsMeta: EmployeeWithAttendance = {
      ...baseEmployee,
      empId: '20609',
      name: 'Prasad Reddy Battula',
      eligibility: 'Eligible',
      eligibleChildrenCount: 0,
      expectedCount: 2,
      kids: [{ name: 'B Rohija', ageBracket: 'Above 14 Years' }],
    };

    const savedZeroEligible: EmployeeWithAttendance = {
      ...zeroEligibleWithKidsMeta,
      attendanceRecord: {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [{ name: 'B Rohija', relation: 'Kid', age: 16 }],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-10T10:00:00.000Z',
        version: 1,
        regionChange: false,
        checkedInRegion: null,
      },
    };
    vi.mocked(attendanceApi.save).mockResolvedValueOnce({
      employee: savedZeroEligible,
      tokenBadgeDelta: {
        tokens: { type: 'issue', count: 2 },
        badges: { type: 'nochange', count: 0 },
      },
      reset: false,
      deleted: false,
      visible: true,
    });

    render(<ModalHarness employee={zeroEligibleWithKidsMeta} onSaved={vi.fn()} />);
    expect(screen.queryByText(/Children \(Up to 3\)/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Other attendee 1 name')).toHaveValue('B Rohija');
    expect(screen.getByLabelText('Other attendee 1 relation')).toHaveValue('Kid');
    expect(screen.getByText('Above 14 Years')).toBeInTheDocument();

    // Clicking Save Attendance without entering age highlights Age input and shows tooltip/summary
    await user.click(screen.getByRole('switch', { name: 'Employee present' }));
    await user.click(screen.getByRole('button', { name: /save attendance/i }));

    expect(attendanceApi.save).not.toHaveBeenCalled();
    const ageInput = screen.getByLabelText('Other attendee 1 age');
    expect(ageInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText('Enter age for B Rohija (0–120).').length).toBeGreaterThanOrEqual(1);

    // Fill age -> submits successfully
    await user.type(ageInput, '16');
    await user.click(screen.getByRole('button', { name: /save attendance/i }));

    await waitFor(() => {
      expect(attendanceApi.save).toHaveBeenCalledWith(
        '20609',
        expect.objectContaining({
          employee: true,
          kid1: false,
          others: [{ name: 'B Rohija', relation: 'Kid', age: 16 }],
        })
      );
    });
  });

  it('validates untoggled child names, incomplete Others rows, and zero attendees with error summary & tooltips', async () => {
    const user = userEvent.setup();

    render(<ModalHarness employee={baseEmployee} onSaved={vi.fn()} />);

    // 1. Clicking Save Attendance with zero attendees selected
    await user.click(screen.getByRole('button', { name: /save attendance/i }));
    expect(attendanceApi.save).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(
        'Select at least one attendee (Employee, Spouse, Child, or Other) before saving.'
      ).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('switch', { name: 'Employee present' })).toHaveAttribute(
      'aria-invalid',
      'true'
    );

    // 2. Type Child 3 name without toggling switch ON + add Other with name only (missing relation & age)
    await user.type(screen.getByLabelText('Child 3 name'), 'Third Kid');
    await user.click(screen.getByRole('button', { name: /add other/i }));
    await user.type(screen.getByLabelText('Other attendee 1 name'), 'Guest');

    await user.click(screen.getByRole('button', { name: /save attendance/i }));
    expect(attendanceApi.save).not.toHaveBeenCalled();

    expect(screen.getByRole('switch', { name: 'Child 3 present' })).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(screen.getByLabelText('Other attendee 1 relation')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(screen.getByLabelText('Other attendee 1 age')).toHaveAttribute('aria-invalid', 'true');
    expect(
      screen.getAllByText(
        'Child 3 name "Third Kid" is entered — toggle present or clear the name.'
      ).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Enter relation for Guest.').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Enter age for Guest (0–120).').length).toBeGreaterThanOrEqual(1);
  });

  it('shows destructive theming for Already Marked and Not Eligible inside AttendanceModal', () => {
    const markedNotEligible: EmployeeWithAttendance = {
      ...baseEmployee,
      eligibility: 'Not Eligible',
      eligibleChildrenCount: 0,
      kids: [],
      attendanceRecord: {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-09T09:50:00.000Z',
        version: 1,
        regionChange: false,
        checkedInRegion: null,
      },
    };

    render(<ModalHarness employee={markedNotEligible} onSaved={vi.fn()} />);
    expect(screen.getByText('Already Marked')).toBeInTheDocument();
    expect(screen.getByText('Not Eligible — Lunch Tokens Only')).toBeInTheDocument();
    expect(screen.getByText('Not Eligible').className).toContain('bg-destructive');
  });

  it('displays 409 conflict banner and allows Force Overwrite', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    const latestFromServer: EmployeeWithAttendance = {
      ...baseEmployee,
      attendanceRecord: {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Nirvignya A' },
        others: [],
        markedBy: 'other.desk',
        markedByName: 'Other Desk',
        markedAt: '2026-12-09T09:59:00.000Z',
        version: 2,
        regionChange: false,
        checkedInRegion: null,
      },
    };

    const overwrittenEmployee: EmployeeWithAttendance = {
      ...baseEmployee,
      attendanceRecord: {
        employee: true,
        spouse: true,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Nirvignya A' },
        others: [],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-09T10:01:00.000Z',
        version: 3,
        regionChange: false,
        checkedInRegion: null,
      },
    };

    vi.mocked(attendanceApi.save)
      .mockRejectedValueOnce(
        new ApiError('Version conflict', 409, 'VERSION_CONFLICT', {
          error: 'Version conflict',
          code: 'VERSION_CONFLICT',
          latest: latestFromServer,
        })
      )
      .mockResolvedValueOnce({
        employee: overwrittenEmployee,
        tokenBadgeDelta: {
          tokens: { type: 'issue', count: 1 },
          badges: { type: 'nochange', count: 0 },
        },
        reset: false,
        deleted: false,
        visible: true,
      });

    render(<ModalHarness employee={baseEmployee} onSaved={onSaved} />);

    await user.click(screen.getByRole('switch', { name: 'Employee present' }));
    await user.click(screen.getByRole('switch', { name: 'Spouse present' }));
    await user.click(screen.getByRole('button', { name: /save attendance/i }));

    expect(await screen.findByText(/Version Conflict \(409\)/i)).toBeInTheDocument();
    expect(screen.getByText('Other Desk')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /force overwrite/i }));

    await waitFor(() => {
      expect(attendanceApi.save).toHaveBeenNthCalledWith(
        2,
        '18682',
        expect.objectContaining({
          forceOverwrite: true,
          expectedVersion: 2,
        })
      );
    });

    expect(await screen.findByText('Issue +1 Lunch Token')).toBeInTheDocument();
    expect(screen.getAllByText('No Change (0)')).toHaveLength(2);
  });

  it('preserves Switch data-state checked/unchecked for all attendance toggles wrapped in tooltips', async () => {
    const user = userEvent.setup();
    render(<ModalHarness employee={baseEmployee} onSaved={vi.fn()} />);

    const empSwitch = screen.getByRole('switch', { name: 'Employee present' });
    const spouseSwitch = screen.getByRole('switch', { name: 'Spouse present' });
    const kid1Switch = screen.getByRole('switch', { name: 'Child 1 present' });
    const kid2Switch = screen.getByRole('switch', { name: 'Child 2 present' });

    expect(empSwitch).toHaveAttribute('data-state', 'unchecked');
    expect(spouseSwitch).toHaveAttribute('data-state', 'unchecked');
    expect(kid1Switch).toHaveAttribute('data-state', 'unchecked');
    expect(kid2Switch).toHaveAttribute('data-state', 'unchecked');

    await user.click(empSwitch);
    await user.click(spouseSwitch);
    await user.click(kid1Switch);

    expect(empSwitch).toHaveAttribute('data-state', 'checked');
    expect(spouseSwitch).toHaveAttribute('data-state', 'checked');
    expect(kid1Switch).toHaveAttribute('data-state', 'checked');
    expect(kid2Switch).toHaveAttribute('data-state', 'unchecked');
  });

  it('allows clearing all attendees to reset regular attendance and auto-delete walk-in', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const onDeleted = vi.fn();

    const markedWalkIn: EmployeeWithAttendance = {
      ...baseEmployee,
      empId: 'W-900',
      name: 'Walk In Reset',
      cluster: 'Vijayawada',
      eligibility: 'Not Eligible',
      eligibleChildrenCount: 0,
      expectedCount: 0,
      kids: [],
      isWalkIn: true,
      attendanceRecord: {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-10T09:00:00.000Z',
        version: 1,
        regionChange: false,
        checkedInRegion: null,
      },
    };

    vi.mocked(attendanceApi.save).mockResolvedValueOnce({
      employee: markedWalkIn,
      tokenBadgeDelta: {
        tokens: { type: 'collect', count: 1 },
        badges: { type: 'nochange', count: 0 },
      },
      reset: true,
      deleted: true,
      visible: false,
    });

    render(
      <ModalHarness employee={markedWalkIn} onSaved={onSaved} onDeleted={onDeleted} />
    );

    await user.click(screen.getByRole('button', { name: /clear all attendees/i }));
    expect(screen.getByText('Walk-In Will Be Removed')).toBeInTheDocument();

    const resetBtn = screen.getByRole('button', { name: /reset & delete walk-in/i });
    await user.click(resetBtn);

    await waitFor(() => {
      expect(attendanceApi.save).toHaveBeenCalledWith(
        'W-900',
        expect.objectContaining({
          employee: false,
          spouse: false,
          kid1: false,
          kid2: false,
          kid3: false,
          others: [],
        })
      );
    });

    expect(onDeleted).toHaveBeenCalledWith('W-900');
    expect(onSaved).not.toHaveBeenCalled();
    expect(await screen.findByText('Walk-In Removed')).toBeInTheDocument();
  });

  it('displays Region Change badge and passes checkedInRegion on save', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    const regionChangeSaved: EmployeeWithAttendance = {
      ...baseEmployee,
      attendanceRecord: {
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-10T09:00:00.000Z',
        version: 1,
        regionChange: true,
        checkedInRegion: 'Vijayawada',
      },
    };

    vi.mocked(attendanceApi.save).mockResolvedValueOnce({
      employee: regionChangeSaved,
      tokenBadgeDelta: {
        tokens: { type: 'issue', count: 1 },
        badges: { type: 'nochange', count: 0 },
      },
      reset: false,
      deleted: false,
      visible: true,
    });

    render(
      <ModalHarness
        employee={baseEmployee}
        checkedInRegion="Vijayawada"
        onSaved={onSaved}
      />
    );

    expect(screen.getByText(/Region Change • Vijayawada/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Employee present' }));
    await user.click(screen.getByRole('button', { name: /save attendance/i }));

    await waitFor(() => {
      expect(attendanceApi.save).toHaveBeenCalledWith(
        '18682',
        expect.objectContaining({
          employee: true,
          checkedInRegion: 'Vijayawada',
        })
      );
    });
  });
});
