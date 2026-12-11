import * as React from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  ClipboardCheck,
  LayoutDashboard,
  LogOut,
  MapPin,
  MonitorCheck,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import type { SocketConnectionStatus } from '@/lib/socket';
import { cn } from '@/lib/utils';
import { AppFooter } from '@/components/AppFooter';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

interface AppShellProps {
  socketStatus: SocketConnectionStatus;
  children: React.ReactNode;
}

export function AppShell({ socketStatus, children }: AppShellProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);

  const isOnAdmin = location.pathname.startsWith('/admin');

  const handleLogout = async () => {
    setIsLoggingOut(true);
    await logout();
    navigate('/login', { replace: true });
  };

  const statusMeta = React.useMemo(() => {
    switch (socketStatus) {
      case 'live':
        return {
          label: 'Live',
          variant: 'success' as const,
          icon: Wifi,
          dotClass: 'bg-status-success',
        };
      case 'reconnecting':
        return {
          label: 'Reconnecting',
          variant: 'warning' as const,
          icon: RefreshCw,
          dotClass: 'bg-status-warning',
        };
      default:
        return {
          label: 'Offline',
          variant: 'destructive-subtle' as const,
          icon: WifiOff,
          dotClass: 'bg-destructive',
        };
    }
  }, [socketStatus]);

  const StatusIcon = statusMeta.icon;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="size-9 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shadow-xs shrink-0">
              <ClipboardCheck className="size-5" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-lg font-bold tracking-tight">MarkMe</span>
              <span className="hidden sm:inline-block text-xs text-muted-foreground font-medium border-l border-border pl-2.5">
                Event Attendance
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Badge variant={statusMeta.variant} className="gap-1.5 px-2.5 py-1">
              <span className={cn('size-2 rounded-full', statusMeta.dotClass)} aria-hidden="true" />
              <StatusIcon
                aria-hidden="true"
                className={cn('size-3.5', socketStatus === 'reconnecting' && 'animate-spin')}
              />
              <span className="hidden sm:inline">{statusMeta.label}</span>
              <span className="sr-only sm:hidden">{statusMeta.label}</span>
            </Badge>

            {user?.role === 'admin' && (
              <div className="flex items-center rounded-lg border border-border bg-muted p-0.5">
                <Button
                  size="sm"
                  variant={isOnAdmin ? 'default' : 'ghost'}
                  onClick={() => navigate('/admin')}
                  className="h-7 px-2.5 text-xs"
                >
                  <LayoutDashboard data-icon="inline-start" aria-hidden="true" />
                  <span className="hidden xs:inline sm:inline">Admin</span>
                </Button>
                <Button
                  size="sm"
                  variant={!isOnAdmin ? 'default' : 'ghost'}
                  onClick={() => navigate('/kiosk')}
                  className="h-7 px-2.5 text-xs"
                >
                  <MonitorCheck data-icon="inline-start" aria-hidden="true" />
                  <span className="hidden xs:inline sm:inline">Kiosk</span>
                </Button>
              </div>
            )}

            <Separator orientation="vertical" className="h-6 hidden md:block" />

            {user && (
              <div className="hidden sm:flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5">
                <div className="flex flex-col text-right leading-tight">
                  <span className="text-xs font-semibold text-foreground truncate max-w-[140px]">
                    {user.displayName}
                  </span>
                  <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-0.5 capitalize">
                      <ShieldCheck className="size-3 text-primary" aria-hidden="true" />
                      {user.role}
                    </span>
                    {user.assignedRegions.length > 0 && (
                      <span
                        className="inline-flex items-center gap-0.5 max-w-[180px] truncate"
                        title={user.assignedRegions.join(', ')}
                      >
                        <MapPin className="size-3 shrink-0" aria-hidden="true" />
                        {user.assignedRegions.length <= 2
                          ? user.assignedRegions.join(', ')
                          : `${user.assignedRegions[0]} +${user.assignedRegions.length - 1}`}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            <ThemeToggle />

            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              disabled={isLoggingOut}
              aria-label="Log out"
            >
              <LogOut data-icon="inline-start" aria-hidden="true" />
              <span className="hidden sm:inline">Logout</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 sm:px-6 py-6">{children}</main>
      <AppFooter />
    </div>
  );
}
