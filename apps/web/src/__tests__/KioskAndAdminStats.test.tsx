import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { MotionConfig } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmployeeWithAttendance, RegionRecord } from '@markme/shared';
import { AdminPage } from '@/pages/AdminPage';
import { KioskPage } from '@/pages/KioskPage';
import { employeesApi } from '@/lib/api';

const mockSocket = {
  connected: true,
  auth: {},
  io: {
    on: vi.fn(),
    off: vi.fn(),
  },
  on: vi.fn(),
  emit: vi.fn(),
  removeAllListeners: vi.fn(),
  disconnect: vi.fn(),
};

let mockUser: {
  id: number;
  username: string;
  displayName: string;
  role: 'admin' | 'kiosk';
  assignedRegions: string[];
} = {
  id: 2,
  username: 'desk.vja',
  displayName: 'Vijayawada Desk',
  role: 'kiosk',
  assignedRegions: ['Vijayawada'],
};

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    accessToken: 'test-token',
    isBooting: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock('@/lib/socket', () => ({
  createMarkMeSocket: () => mockSocket,
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    employeesApi: {
      list: vi.fn(),
      createWalkIn: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
    syncApi: {
      sync: vi.fn(),
    },
    auditApi: {
      list: vi.fn().mockResolvedValue({ logs: [] }),
    },
    usersApi: {
      list: vi.fn().mockResolvedValue({ users: [] }),
    },
  };
});

const regions: RegionRecord[] = [
  { id: 1, name: 'Vijayawada', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
  { id: 2, name: 'Nellore', isActive: true, createdAt: '2026-12-01T00:00:00.000Z' },
];

const vijayawadaEmployees: EmployeeWithAttendance[] = [
  {
    empId: '15424',
    name: 'Bhaskar Aechuri',
    cluster: 'Vijayawada',
    eligibility: 'Eligible',
    eligibleChildrenCount: 1,
    expectedCount: 3,
    kids: [{ name: 'Kiran', ageBracket: '4-7 Years' }],
    isWalkIn: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    attendanceRecord: {
      employee: true,
      spouse: true,
      kid1: true,
      kid2: false,
      kid3: false,
      kidNames: { kid1: 'Kiran' },
      others: [{ name: 'Guest One', relation: 'Friend' }],
      markedBy: 'desk.vja',
      markedByName: 'Vijayawada Desk',
      markedAt: '2026-12-09T09:00:00.000Z',
      version: 1,
      regionChange: false,
      checkedInRegion: null,
    },
  },
  {
    empId: '29596',
    name: 'Boppana Kishore Kumar',
    cluster: 'Vijayawada',
    eligibility: 'Not Eligible',
    eligibleChildrenCount: 0,
    expectedCount: 0,
    kids: [],
    isWalkIn: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    attendanceRecord: null,
  },
];

const allEmployees: EmployeeWithAttendance[] = [
  ...vijayawadaEmployees,
  {
    empId: '18682',
    name: 'Sukesh Kumar',
    cluster: 'Nellore',
    eligibility: 'Eligible',
    eligibleChildrenCount: 2,
    expectedCount: 4,
    kids: [
      { name: 'Nirvignya A', ageBracket: '8-14 Years' },
      { name: 'Rithika A', ageBracket: '8-14 Years' },
    ],
    isWalkIn: false,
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
      markedAt: '2026-12-09T09:10:00.000Z',
      version: 1,
      regionChange: true,
      checkedInRegion: 'Vijayawada',
    },
  },
];

describe('Kiosk & Admin Stats and Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders KioskPage KPIs, strict region badge (no All Regions toggle), and warning dialogs', async () => {
    const user = userEvent.setup();
    mockUser = {
      id: 2,
      username: 'desk.vja',
      displayName: 'Vijayawada Desk',
      role: 'kiosk',
      assignedRegions: ['Vijayawada'],
    };

    vi.mocked(employeesApi.list).mockResolvedValueOnce({
      employees: vijayawadaEmployees,
      regions: [regions[0]],
      employeeIds: ['15424', '29596'],
      syncedAt: '2026-12-09T09:10:00.000Z',
    });

    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/kiosk']}>
          <KioskPage />
        </MemoryRouter>
      </MotionConfig>
    );

    expect(await screen.findByText('Bhaskar Aechuri')).toBeInTheDocument();
    expect(employeesApi.list).toHaveBeenCalledWith();
    expect(mockSocket.emit).not.toHaveBeenCalledWith('subscribe:all');

    // All Regions toggle is removed
    expect(screen.queryByRole('switch', { name: 'All Regions' })).not.toBeInTheDocument();

    // Stats assertions: Expected = 3, Present = 4 (emp+spouse+kid1+1 other), Ineligible = 1
    expect(screen.getByText('Expected Headcount')).toBeInTheDocument();
    expect(screen.getByText('Present Headcount')).toBeInTheDocument();
    expect(screen.getByText('Ineligible Present')).toBeInTheDocument();
    expect(screen.getByText('Eligible: 3')).toBeInTheDocument();
    expect(screen.getByText('Not Eligible: 1')).toBeInTheDocument();

    // Clicking Not Eligible unmarked employee shows Eligibility Warning AlertDialog with destructive theming
    await user.click(screen.getByText('Boppana Kishore Kumar'));
    expect(await screen.findByText('Employee Not Eligible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue Check-In' }).className).toContain(
      'bg-destructive'
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // Clicking Already Marked employee shows Already Marked AlertDialog with destructive theming
    await user.click(screen.getByText('Bhaskar Aechuri'));
    expect(await screen.findByText('Already Marked Present')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Attendance' }).className).toContain(
      'bg-destructive'
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('renders multi-region filter and Region Change badge on KioskPage', async () => {
    mockUser = {
      id: 3,
      username: 'desk.multi',
      displayName: 'Multi Desk',
      role: 'kiosk',
      assignedRegions: ['Vijayawada', 'Nellore'],
    };

    vi.mocked(employeesApi.list).mockResolvedValueOnce({
      employees: allEmployees,
      regions,
      employeeIds: ['15424', '29596', '18682'],
      syncedAt: '2026-12-09T09:12:00.000Z',
    });

    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/kiosk']}>
          <KioskPage />
        </MemoryRouter>
      </MotionConfig>
    );

    expect(await screen.findByText('Sukesh Kumar')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by assigned region' })).toBeInTheDocument();
    expect(screen.getByText('Region Change')).toBeInTheDocument();
    expect(screen.getByText('Checked in: Vijayawada')).toBeInTheDocument();
  });

  it('renders AdminPage overview stats, clickable region cards, and 4 spring tabs', async () => {
    const user = userEvent.setup();
    mockUser = {
      id: 1,
      username: 'admin',
      displayName: 'Event Admin',
      role: 'admin',
      assignedRegions: [],
    };

    vi.mocked(employeesApi.list).mockResolvedValueOnce({
      employees: allEmployees,
      regions,
      employeeIds: ['15424', '29596', '18682'],
      syncedAt: '2026-12-09T09:15:00.000Z',
    });

    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/admin']}>
          <AdminPage />
        </MemoryRouter>
      </MotionConfig>
    );

    expect(await screen.findByText('Sukesh Kumar')).toBeInTheDocument();

    // All 4 tabs present inside TabsList
    expect(screen.getByRole('tab', { name: /overview/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /import & export/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /users & regions/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /audit log/i })).toBeInTheDocument();

    // Total Expected = 3 (Bhaskar) + 4 (Sukesh) = 7
    expect(screen.getByText('7')).toBeInTheDocument();

    // Click Nellore region card to filter table to Nellore employees only
    const nelloreCard = screen.getByRole('button', { name: /nellore/i });
    await user.click(nelloreCard);

    expect(screen.getByText('Sukesh Kumar')).toBeInTheDocument();
    expect(screen.queryByText('Bhaskar Aechuri')).not.toBeInTheDocument();

    // Clear filter restores Vijayawada employee
    await user.click(screen.getByRole('button', { name: /clear region filter/i }));
    expect(screen.getByText('Bhaskar Aechuri')).toBeInTheDocument();

    // Clicking Already Marked employee in Admin Overview shows Already Marked AlertDialog
    await user.click(screen.getByText('Bhaskar Aechuri'));
    expect(await screen.findByText('Already Marked Present')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Attendance' }).className).toContain(
      'bg-destructive'
    );
    await user.click(screen.getByRole('button', { name: 'Edit Attendance' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Already Marked')).toBeInTheDocument();
  });
});
