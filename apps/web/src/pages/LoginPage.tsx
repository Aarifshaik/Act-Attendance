import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { AlertCircle, ClipboardCheck, Eye, EyeOff, Loader2, Lock, User } from 'lucide-react';
import { loginSchema, type LoginInput } from '@markme/shared';
import { useAuth } from '@/contexts/AuthContext';
import { SPRING_BOUNCY } from '@/lib/motion';
import { AppFooter } from '@/components/AppFooter';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function LoginPage() {
  const { user, isBooting, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showPassword, setShowPassword] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: '',
      password: '',
    },
  });

  if (!isBooting && user) {
    return <Navigate to={user.role === 'admin' ? '/admin' : '/kiosk'} replace />;
  }

  const onSubmit = async (values: LoginInput) => {
    setSubmitError(null);
    try {
      const signedInUser = await login(values);
      const fromPath = (location.state as { from?: string } | null)?.from;
      const defaultRoute = signedInUser.role === 'admin' ? '/admin' : '/kiosk';
      const target =
        fromPath &&
        fromPath !== '/login' &&
        (signedInUser.role === 'admin' || !fromPath.startsWith('/admin'))
          ? fromPath
          : defaultRoute;
      navigate(target, { replace: true });
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to sign in. Please check your credentials.'
      );
    }
  };

  return (
    <div className="relative min-h-screen bg-background flex flex-col">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
        <ThemeToggle />
      </div>
      <main className="flex-1 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={SPRING_BOUNCY}
          className="w-full max-w-md"
        >
          <Card className="shadow-lg border-border">
            <CardHeader className="items-center text-center gap-3 pb-2">
              <div className="size-12 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
                <ClipboardCheck className="size-6" />
              </div>
              <div className="flex flex-col gap-1">
                <CardTitle className="text-2xl font-bold tracking-tight">MarkMe</CardTitle>
                <CardDescription>
                  Sign in to access the Event Attendance Desk
                </CardDescription>
              </div>
            </CardHeader>

            <CardContent className="pt-4">
              <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
                {submitError && (
                  <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{submitError}</AlertDescription>
                  </Alert>
                )}

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="username">Username</Label>
                  <div className="relative">
                    <User className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      id="username"
                      type="text"
                      autoComplete="username"
                      autoFocus
                      placeholder="Enter your username"
                      aria-invalid={Boolean(errors.username)}
                      className="pl-9"
                      {...register('username')}
                    />
                  </div>
                  {errors.username && (
                    <p className="text-xs text-destructive font-medium">{errors.username.message}</p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Lock className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      aria-invalid={Boolean(errors.password)}
                      className="pl-9 pr-10"
                      {...register('password')}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  {errors.password && (
                    <p className="text-xs text-destructive font-medium">{errors.password.message}</p>
                  )}
                </div>

                <Button type="submit" size="lg" disabled={isSubmitting} className="mt-2 w-full">
                  {isSubmitting ? (
                    <>
                      <Loader2 className="animate-spin" data-icon="inline-start" />
                      Signing in...
                    </>
                  ) : (
                    'Sign In'
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </motion.div>
      </main>
      <AppFooter />
    </div>
  );
}
