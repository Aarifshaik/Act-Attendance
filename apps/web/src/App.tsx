import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { MotionConfig } from 'motion/react';
import { AuthProvider, RequireAuth, useAuth } from '@/contexts/AuthContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AdminPage } from '@/pages/AdminPage';
import { KioskPage } from '@/pages/KioskPage';
import { LoginPage } from '@/pages/LoginPage';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';

function RootRedirect() {
  const { user, isBooting } = useAuth();
  if (isBooting) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.role === 'admin' ? '/admin' : '/kiosk'} replace />;
}

export function App() {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <MotionConfig reducedMotion="user">
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route
                  path="/kiosk"
                  element={
                    <RequireAuth allowedRoles={['kiosk', 'admin']}>
                      <KioskPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <RequireAuth allowedRoles={['admin']}>
                      <AdminPage />
                    </RequireAuth>
                  }
                />
                <Route path="/" element={<RootRedirect />} />
                <Route path="*" element={<RootRedirect />} />
              </Routes>
            </BrowserRouter>
            <Toaster />
          </AuthProvider>
        </MotionConfig>
      </TooltipProvider>
    </ThemeProvider>
  );
}

export default App;
