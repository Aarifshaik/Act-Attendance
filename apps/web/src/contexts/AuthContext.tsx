import * as React from 'react';
import { Navigate, useLocation } from 'react-router';
import type { AuthUser, LoginInput, UserRole } from '@markme/shared';
import {
  authApi,
  registerSessionCallbacks,
  setAccessToken,
  type AuthSessionResponse,
} from '@/lib/api';
import { Skeleton } from '@/components/ui/skeleton';

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  isBooting: boolean;
  login: (input: LoginInput) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<AuthUser | null>(null);
  const [token, setToken] = React.useState<string | null>(null);
  const [isBooting, setIsBooting] = React.useState<boolean>(true);

  React.useEffect(() => {
    registerSessionCallbacks({
      onRefreshed: (session: AuthSessionResponse) => {
        setUser(session.user);
        setToken(session.accessToken);
      },
      onExpired: () => {
        setAccessToken(null);
        setToken(null);
        setUser(null);
      },
    });
  }, []);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await authApi.refresh();
        if (!active) return;
        if (session) {
          setAccessToken(session.accessToken);
          setToken(session.accessToken);
          setUser(session.user);
        } else {
          setAccessToken(null);
          setToken(null);
          setUser(null);
        }
      } catch {
        if (!active) return;
        setAccessToken(null);
        setToken(null);
        setUser(null);
      } finally {
        if (active) setIsBooting(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const login = React.useCallback(async (input: LoginInput): Promise<AuthUser> => {
    const session = await authApi.login(input);
    setAccessToken(session.accessToken);
    setToken(session.accessToken);
    setUser(session.user);
    return session.user;
  }, []);

  const logout = React.useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Clear local session regardless of network errors on logout
    } finally {
      setAccessToken(null);
      setToken(null);
      setUser(null);
    }
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken: token,
      isBooting,
      login,
      logout,
    }),
    [user, token, isBooting, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

function BootScreen() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-md flex flex-col gap-4 rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-lg" />
          <div className="flex flex-col gap-2 flex-1">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-48" />
          </div>
        </div>
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
    </div>
  );
}

export function RequireAuth({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}) {
  const { user, isBooting } = useAuth();
  const location = useLocation();

  if (isBooting) {
    return <BootScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={user.role === 'admin' ? '/admin' : '/kiosk'} replace />;
  }

  return <>{children}</>;
}
