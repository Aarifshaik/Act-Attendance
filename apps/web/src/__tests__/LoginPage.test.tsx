import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MotionConfig } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from '@/pages/LoginPage';

const mockLogin = vi.fn();
const mockLogout = vi.fn();

const authState: {
  user: null | {
    id: number;
    username: string;
    displayName: string;
    role: 'admin' | 'kiosk';
    assignedCluster: string | null;
  };
  accessToken: string | null;
  isBooting: boolean;
} = {
  user: null,
  accessToken: null,
  isBooting: false,
};

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    ...authState,
    login: mockLogin,
    logout: mockLogout,
  }),
}));

function renderLogin(initialEntry = '/login') {
  return render(
    <MotionConfig reducedMotion="always">
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/kiosk" element={<div>Kiosk Destination</div>} />
          <Route path="/admin" element={<div>Admin Destination</div>} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>
  );
}

describe('LoginPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = null;
    authState.accessToken = null;
    authState.isBooting = false;
  });

  it('shows validation errors on empty submit and contains no credential hints', async () => {
    const user = userEvent.setup();
    renderLogin();

    expect(screen.queryByText(/default password|demo|1234/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Aarif Shaik/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /github\.com\/aarifshaik/i })).toHaveAttribute(
      'href',
      'https://github.com/Aarifshaik'
    );
    expect(screen.getByRole('link', { name: /skaarif\.10@gmail\.com/i })).toHaveAttribute(
      'href',
      'mailto:skaarif.10@gmail.com'
    );

    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Username is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('toggles password visibility', async () => {
    const user = userEvent.setup();
    renderLogin();

    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput.type).toBe('text');

    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordInput.type).toBe('password');
  });

  it('submits credentials and redirects kiosk operator to /kiosk', async () => {
    const user = userEvent.setup();
    mockLogin.mockResolvedValueOnce({
      id: 2,
      username: 'kiosk.vja',
      displayName: 'Vijayawada Desk',
      role: 'kiosk',
      assignedCluster: 'Vijayawada',
    });

    renderLogin();

    await user.type(screen.getByLabelText('Username'), 'kiosk.vja');
    await user.type(screen.getByLabelText('Password'), 'secret-pass');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith({
        username: 'kiosk.vja',
        password: 'secret-pass',
      });
    });

    expect(await screen.findByText('Kiosk Destination')).toBeInTheDocument();
  });

  it('displays server error alert when login fails', async () => {
    const user = userEvent.setup();
    mockLogin.mockRejectedValueOnce(new Error('Invalid username or password'));

    renderLogin();

    await user.type(screen.getByLabelText('Username'), 'baduser');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Invalid username or password');
  });
});
