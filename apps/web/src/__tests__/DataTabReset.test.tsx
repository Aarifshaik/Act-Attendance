import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegionRecord } from '@markme/shared';
import { DataTab } from '@/components/admin/DataTab';
import { dataApi } from '@/lib/api';

const mockLogout = vi.fn().mockResolvedValue(undefined);
const mockNavigate = vi.fn();

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 1,
      username: 'admin',
      displayName: 'Event Admin',
      role: 'admin',
      assignedCluster: null,
    },
    accessToken: 'test-token',
    isBooting: false,
    login: vi.fn(),
    logout: mockLogout,
  }),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    dataApi: {
      resetEvent: vi.fn(),
    },
  };
});

const regions: RegionRecord[] = [
  { id: 1, name: 'Vijayawada', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
];

describe('DataTab selective & full reset modal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('couples dependent toggles and warns + logs out on complete DB reset', async () => {
    const user = userEvent.setup();
    const onDataReloaded = vi.fn().mockResolvedValue(undefined);

    vi.mocked(dataApi.resetEvent).mockResolvedValueOnce({
      ok: true,
      targets: {
        attendance: true,
        employees: true,
        kioskUsersAndRegions: true,
        auditLogs: true,
        everything: true,
      },
      requiresRelogin: true,
      syncedAt: '2026-12-11T00:00:00.000Z',
    });

    render(
      <MemoryRouter>
        <DataTab regions={regions} onDataReloaded={onDataReloaded} />
      </MemoryRouter>
    );

    // Open with Clear Attendance Only -> only attendance is checked
    await user.click(screen.getByRole('button', { name: /clear attendance only/i }));

    const attendanceSwitch = screen.getByRole('switch', { name: 'Reset attendance marks' });
    const employeesSwitch = screen.getByRole('switch', { name: 'Reset employees and walk-ins' });
    const kioskRegionsSwitch = screen.getByRole('switch', {
      name: 'Reset kiosk users and event regions',
    });
    const auditSwitch = screen.getByRole('switch', { name: 'Reset audit logs' });
    const everythingSwitch = screen.getByRole('switch', {
      name: 'Reset everything and reseed admin',
    });

    expect(attendanceSwitch).toBeChecked();
    expect(attendanceSwitch).toBeEnabled();
    expect(employeesSwitch).not.toBeChecked();

    // Toggling Kiosk Users & Regions ON automatically enables & locks Employees & Attendance
    await user.click(kioskRegionsSwitch);
    expect(kioskRegionsSwitch).toBeChecked();
    expect(employeesSwitch).toBeChecked();
    expect(employeesSwitch).toBeDisabled();
    expect(attendanceSwitch).toBeChecked();
    expect(attendanceSwitch).toBeDisabled();

    // Toggling Everything ON locks Audit Logs too and displays logout warning
    await user.click(everythingSwitch);
    expect(auditSwitch).toBeChecked();
    expect(auditSwitch).toBeDisabled();
    expect(screen.getByText('You will be logged out immediately')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /wipe everything & logout/i });
    expect(confirmBtn).toBeDisabled();

    await user.type(screen.getByLabelText(/type reset to confirm/i), 'RESET');
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(dataApi.resetEvent).toHaveBeenCalledWith({
        targets: {
          attendance: true,
          employees: true,
          kioskUsersAndRegions: true,
          auditLogs: true,
          everything: true,
        },
        confirmation: 'RESET',
      });
    });

    expect(mockLogout).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/login', { replace: true });
    expect(onDataReloaded).not.toHaveBeenCalled();
  });
});
