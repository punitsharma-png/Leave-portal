'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, LogIn } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '@/auth/AuthProvider';
import { FullPageLoader } from '@/auth/guards';
import { homePath, safeNext } from '@/auth/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';

const schema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
type LoginForm = z.infer<typeof schema>;

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const resetSuccess = useSearchParams().get('reset') === '1';

  const form = useForm<LoginForm>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });
  const submitting = form.formState.isSubmitting;

  // Already signed in: go straight to the app.
  useEffect(() => {
    if (!loading && user) router.replace(next ?? homePath(user.permissions));
  }, [loading, user, next, router]);

  if (loading || user) return <FullPageLoader />;

  const onSubmit = async (values: LoginForm) => {
    setServerError(null);
    try {
      const signedIn = await login(values.email, values.password);
      router.replace(next ?? homePath(signedIn.permissions));
    } catch (error) {
      setServerError(errorMessage(error, 'Could not sign in. Please try again.'));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background sm:items-center sm:justify-center sm:p-6">
      <div className="h-1.5 w-full bg-primary sm:hidden" aria-hidden />
      <main className="w-full flex-1 bg-white px-5 py-10 sm:max-w-md sm:flex-none sm:rounded-xl sm:border sm:px-8 sm:shadow-card">
        <div className="mb-8 flex items-center gap-3">
          <span
            className="flex size-10 items-center justify-center rounded-md bg-primary text-lg font-bold text-primary-foreground"
            aria-hidden
          >
            L
          </span>
          <div>
            <h1 className="text-xl font-semibold">Leave &amp; WFH Portal</h1>
            <p className="text-sm text-muted-foreground">Sign in to continue</p>
          </div>
        </div>

        {resetSuccess && (
          <Alert className="mb-5 border-approved/40 bg-approved-tint text-approved-text">
            <CheckCircle2 aria-hidden />
            <AlertDescription>
              Your password was updated. Sign in with your new password.
            </AlertDescription>
          </Alert>
        )}

        {serverError && (
          <Alert variant="destructive" className="mb-5">
            <AlertCircle aria-hidden />
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="username"
                      inputMode="email"
                      placeholder="you@company.com"
                      autoFocus
                      className="h-11"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Password</FormLabel>
                  <div className="relative">
                    <FormControl>
                      <Input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        className="h-11 pr-12"
                        {...field}
                      />
                    </FormControl>
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute top-0 right-0 flex size-11 items-center justify-center text-muted-foreground hover:text-ink"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                    </button>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex justify-end">
              <Button asChild variant="link" className="h-11 px-0">
                <Link href="/forgot-password">Forgot password?</Link>
              </Button>
            </div>

            <Button type="submit" size="lg" className="h-11 w-full" disabled={submitting}>
              {submitting ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <LogIn aria-hidden />
              )}
              Sign in
            </Button>
          </form>
        </Form>
      </main>
    </div>
  );
}
