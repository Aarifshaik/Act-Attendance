import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmployeeWithAttendance, RegionRecord } from '@markme/shared';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ThemeToggle } from '@/components/ThemeToggle';
import { WalkInModal } from '@/components/WalkInModal';
import { UsersRegionsTab } from '@/components/admin/UsersRegionsTab';
import { employeesApi, regionsApi } from '@/lib/api';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 1,
      username: 'admin',
      displayName: 'Event Admin',
      role: 'admin',
      assignedRegions: [],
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
    employeesApi: {
      lookup: vi.fn().mockResolvedValue({ employee: null, access: null }),
      createWalkIn: vi.fn(),
    },
    regionsApi: {
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
    usersApi: {
      list: vi.fn().mockResolvedValue({
        users: [
          {
            id: 1,
            username: 'admin',
            displayName: 'Event Admin',
            role: 'admin',
            assignedRegions: [],
            assignedRegionIds: [],
            isActive: true,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      }),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
  };
});

const regions: RegionRecord[] = [
  { id: 1, name: 'Vijayawada', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
];

const existingEmployees: EmployeeWithAttendance[] = [
  {
    empId: '18682',
    name: 'Sukesh Kumar',
    cluster: 'Nellore',
    eligibility: 'Eligible',
    eligibleChildrenCount: 2,
    expectedCount: 4,
    kids: [],
    isWalkIn: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    attendanceRecord: null,
  },
  {
    empId: 'W-100',
    name: 'Marked WalkIn',
    cluster: 'Vijayawada',
    eligibility: 'Not Eligible',
    eligibleChildrenCount: 0,
    expectedCount: 0,
    kids: [],
    isWalkIn: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    attendanceRecord: {
      employee: true,
      spouse: false,
      kid1: false,
      kid2: false,
      kid3: false,
      kidNames: {},
      others: [],
      markedBy: 'desk.vja',
      markedByName: 'Vijayawada Desk',
      markedAt: '2026-12-10T09:00:00.000Z',
      version: 1,
      regionChange: false,
      checkedInRegion: null,
    },
  },
];

describe('WalkInModal, UsersRegionsTab, and ThemeToggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(employeesApi.lookup).mockResolvedValue({ employee: null, access: null });
    document.documentElement.classList.remove('dark');
    window.localStorage.removeItem('markme-theme');
  });

  it('WalkInModal omits eligibility & expectedCount inputs and creates Not Eligible walk-in for unique empId', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const createdEmp: EmployeeWithAttendance = {
      empId: 'W-500',
      name: 'Walk In Guest',
      cluster: 'Vijayawada',
      eligibility: 'Not Eligible',
      eligibleChildrenCount: 0,
      expectedCount: 0,
      kids: [],
      isWalkIn: true,
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      attendanceRecord: null,
    };
    vi.mocked(employeesApi.createWalkIn).mockResolvedValueOnce({ employee: createdEmp });

    render(
      <WalkInModal
        open
        onOpenChange={vi.fn()}
        regions={regions}
        employees={existingEmployees}
        defaultCluster="Vijayawada"
        onCreated={onCreated}
      />
    );

    expect(screen.queryByLabelText(/eligibility/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/expected count/i)).not.toBeInTheDocument();
    expect(screen.getByText('Not Eligible')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Employee ID'), 'W-500');
    await user.type(screen.getByLabelText('Employee Full Name'), 'Walk In Guest');
    await user.click(screen.getByRole('button', { name: 'Create & Check In' }));

    await waitFor(() => {
      expect(employeesApi.createWalkIn).toHaveBeenCalledWith({
        empId: 'W-500',
        name: 'Walk In Guest',
        cluster: 'Vijayawada',
      });
    });
    expect(onCreated).toHaveBeenCalledWith(createdEmp);
  });

  it('WalkInModal detects existing master or already-marked empId and reuses existing employee without creating duplicate', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onUseExisting = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <WalkInModal
        open
        onOpenChange={onOpenChange}
        regions={regions}
        employees={existingEmployees}
        defaultCluster="Vijayawada"
        onCreated={onCreated}
        onUseExisting={onUseExisting}
      />
    );

    // Master roster employee collision
    const empIdInput = screen.getByLabelText('Employee ID');
    await user.type(empIdInput, '18682');
    expect(await screen.findByText('Employee ID Already Exists in Roster')).toBeInTheDocument();
    expect(screen.getByText('Sukesh Kumar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create & Check In' })).not.toBeInTheDocument();

    // Already-marked employee collision (destructive action)
    await user.clear(empIdInput);
    await user.type(empIdInput, 'w-100');
    expect(await screen.findByText('Employee Already Marked Present')).toBeInTheDocument();
    const useExistingBtn = screen.getByRole('button', { name: /use existing employee/i });
    expect(useExistingBtn.className).toContain('bg-destructive');

    await user.click(useExistingBtn);
    expect(employeesApi.createWalkIn).not.toHaveBeenCalled();
    expect(onUseExisting).toHaveBeenCalledWith(existingEmployees[1], null);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('WalkInModal handles remote REGION_CHANGE lookup and passes checkedInRegion', async () => {
    const user = userEvent.setup();
    const onUseExisting = vi.fn();
    const onOpenChange = vi.fn();
    const remoteNelloreEmp: EmployeeWithAttendance = {
      ...existingEmployees[0],
      empId: 'N-900',
      name: 'Remote Nellore',
      cluster: 'Nellore',
    };

    vi.mocked(employeesApi.lookup).mockResolvedValueOnce({
      employee: remoteNelloreEmp,
      access: 'region_change',
    });

    render(
      <WalkInModal
        open
        onOpenChange={onOpenChange}
        regions={regions}
        employees={[]}
        defaultCluster="Vijayawada"
        onCreated={vi.fn()}
        onUseExisting={onUseExisting}
      />
    );

    await user.type(screen.getByLabelText('Employee ID'), 'N-900');
    expect(await screen.findByText('Region Change Check-In')).toBeInTheDocument();

    const checkInBtn = screen.getByRole('button', { name: /check in \(region change\)/i });
    await user.click(checkInBtn);
    expect(onUseExisting).toHaveBeenCalledWith(remoteNelloreEmp, 'Vijayawada');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('UsersRegionsTab supports multi-region assignment on kiosk creation and password visibility toggle', async () => {
    const user = userEvent.setup();
    const twoRegions: RegionRecord[] = [
      { id: 1, name: 'Vijayawada', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 2, name: 'Guntur', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
    ];

    render(
      <UsersRegionsTab regions={twoRegions} onRegionsChanged={vi.fn().mockResolvedValue(undefined)} />
    );

    expect(await screen.findByText('Event Admin')).toBeInTheDocument();

    // Open New User dialog and toggle password visibility
    await user.click(screen.getByRole('button', { name: /new user/i }));
    const createPwInput = await screen.findByLabelText('Password');
    expect(createPwInput).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(createPwInput).toHaveAttribute('type', 'text');

    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(createPwInput).toHaveAttribute('type', 'password');

    // Selecting multiple regions for kiosk user
    await user.type(screen.getByLabelText('Username'), 'desk.multi');
    await user.type(screen.getByLabelText('Display Name'), 'Multi Desk');
    await user.type(createPwInput, 'secret123');
    await user.click(screen.getByLabelText('Vijayawada'));
    await user.click(screen.getByLabelText('Guntur'));
    expect(screen.getByText('(2 selected)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // Open Edit User dialog and toggle password visibility
    await user.click(screen.getByRole('button', { name: 'Edit admin' }));
    const editPwInput = await screen.findByLabelText('Reset Password (optional)');
    expect(editPwInput).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(editPwInput).toHaveAttribute('type', 'text');
  });

  it('UsersRegionsTab Add Region button stays clickable, validates empty input, and creates new region', async () => {
    const user = userEvent.setup();
    const onRegionsChanged = vi.fn().mockResolvedValue(undefined);
    vi.mocked(regionsApi.create).mockResolvedValueOnce({
      region: { id: 2, name: 'Hyderabad', isActive: true, createdAt: '2026-12-11T00:00:00.000Z' },
    });

    render(<UsersRegionsTab regions={regions} onRegionsChanged={onRegionsChanged} />);
    expect(await screen.findByText('Event Admin')).toBeInTheDocument();

    const addButton = screen.getByRole('button', { name: /^add$/i });
    expect(addButton).toBeEnabled();

    // Clicking Add while empty shows inline error rather than staying silently disabled
    await user.click(addButton);
    expect(await screen.findByText('Region name is required')).toBeInTheDocument();
    expect(regionsApi.create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('New region name'), 'Hyderabad');
    await user.click(addButton);

    await waitFor(() => {
      expect(regionsApi.create).toHaveBeenCalledWith({ name: 'Hyderabad', isActive: true });
    });
    expect(onRegionsChanged).toHaveBeenCalled();
  });

  it('ThemeToggle switches between light and dark modes and persists selection', async () => {
    const user = userEvent.setup();

    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );

    const btn = screen.getByRole('button', { name: 'Switch to dark mode' });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(btn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('markme-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light mode' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    await user.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('markme-theme')).toBe('light');
  });
});
