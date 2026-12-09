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
      assignedCluster: 'Vijayawada',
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
}: {
  employee: EmployeeWithAttendance;
  onSaved: (emp: EmployeeWithAttendance) => void;
}) {
  const [open, setOpen] = React.useState(true);
  return (
    <MotionConfig reducedMotion="always">
      <AttendanceModal
        employee={employee}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
      />
    </MotionConfig>
  );
}

describe('AttendanceModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('toggles members, adds/removes others, saves, and renders Token & Badge popup', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    const updatedEmployee: EmployeeWithAttendance = {
      ...baseEmployee,
      attendanceRecord: {
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: false,
        kidNames: { kid1: 'Nirvignya A', kid2: 'Aarav' },
        others: [{ name: 'Rao', relation: 'Parent' }],
        markedBy: 'desk.vja',
        markedByName: 'Vijayawada Operator',
        markedAt: '2026-12-09T10:00:00.000Z',
        version: 1,
      },
    };

    vi.mocked(attendanceApi.save).mockResolvedValueOnce({
      employee: updatedEmployee,
      tokenBadgeDelta: {
        tokens: { type: 'issue', count: 5 },
        badges: { type: 'issue', count: 1 },
      },
    });

    render(<ModalHarness employee={baseEmployee} onSaved={onSaved} />);

    expect(screen.getByRole('heading', { name: 'Sukesh Kumar' })).toBeInTheDocument();
    expect(screen.getByText('Vijayawada Operator')).toBeInTheDocument();
    expect(screen.getByText('8-14 Years')).toBeInTheDocument();

    // Child 2 starts with empty name -> switch disabled until name is entered
    const kid2Switch = screen.getByRole('switch', { name: 'Child 2 present' });
    expect(kid2Switch).toBeDisabled();

    await user.type(screen.getByLabelText('Child 2 name'), 'Aarav');
    expect(kid2Switch).toBeEnabled();

    await user.click(screen.getByRole('switch', { name: 'Employee present' }));
    await user.click(screen.getByRole('switch', { name: 'Spouse present' }));
    await user.click(screen.getByRole('switch', { name: 'Child 1 present' }));
    await user.click(kid2Switch);

    // Add two "Other" rows, fill first, remove second
    await user.click(screen.getByRole('button', { name: /add other/i }));
    await user.type(screen.getByLabelText('Other attendee 1 name'), 'Rao');
    await user.type(screen.getByLabelText('Other attendee 1 relation'), 'Parent');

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
          kid3: false,
          kidNames: { kid1: 'Nirvignya A', kid2: 'Aarav', kid3: undefined },
          others: [{ name: 'Rao', relation: 'Parent' }],
          expectedVersion: null,
          forceOverwrite: false,
        })
      );
    });

    expect(onSaved).toHaveBeenCalledWith(updatedEmployee);

    // Celebratory Token & Badge AlertDialog appears with exact counts
    expect(await screen.findByText(/Token & Badge Issuance/i)).toBeInTheDocument();
    expect(screen.getByText('Issue +5 Token Sets')).toBeInTheDocument();
    expect(screen.getByText('Issue +1 Badge')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByText(/Token & Badge Issuance/i)).not.toBeInTheDocument();
    });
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

    expect(await screen.findByText('Issue +1 Token Set')).toBeInTheDocument();
    expect(screen.getByText('No Change (0)')).toBeInTheDocument();
  });
});
