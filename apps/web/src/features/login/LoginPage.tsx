'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  House,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  Mail,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '@/auth/AuthProvider';
import { FullPageLoader } from '@/auth/guards';
import { homePath, safeNext } from '@/auth/navigation';
import { BrandLogo } from '@/components/layout/BrandLogo';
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
import { cn } from '@/lib/utils';

const schema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
type LoginForm = z.infer<typeof schema>;

const TAGLINE = 'Work Flexibly, Stay Productive';

const FEATURES: { icon: LucideIcon; title: string; text: string; tone: string }[] = [
  {
    icon: CalendarPlus,
    title: 'Apply Leave',
    text: 'Sick, casual or unpaid, in a few taps.',
    tone: 'bg-secondary text-primary',
  },
  {
    icon: House,
    title: 'Request WFH',
    text: 'Work from home with one request.',
    tone: 'bg-wfh-tint text-wfh-text',
  },
  {
    icon: ListChecks,
    title: 'Track Status',
    text: 'See approvals and balances live.',
    tone: 'bg-muted text-ink',
  },
];

/** Leading icon inside a text field. */
function FieldIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <Icon
      className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground"
      aria-hidden
    />
  );
}

/**
 * Sign-in page. Desktop (lg+): a split screen, brand panel with the illustration on the left and
 * the card on the right. Phones and tablets: a red hero band with the mobile illustration and the
 * form in a sheet below it (a centred card on tablets). The form, validation, redirects and the
 * auth calls are the same on every size.
 */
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
    <div className="flex min-h-dvh flex-col bg-[#f4f6f9] lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {/* ---------- Desktop: brand panel ---------- */}
      <aside
        aria-label="About the portal"
        className="relative hidden min-h-dvh flex-col overflow-hidden bg-gradient-to-br from-[#eaf2fd] via-white to-[#fdf0f0] px-12 pt-8 pb-6 lg:flex xl:px-16 tall:pt-12 tall:pb-8 xl:tall:pt-14"
      >
        {/* The logo and portal name are on the sign-in card, so the panel starts with the tagline. */}
        <div className="max-w-xl">
          <p className="text-4xl leading-tight font-bold tracking-tight text-ink xl:tall:text-5xl">
            Work Flexibly,
            <br />
            <span className="text-primary">Stay Productive</span>
          </p>
          <p className="mt-3 max-w-md text-base text-body tall:mt-4 xl:tall:text-lg">
            Apply for leave, request work from home and follow every request in one place, on any
            device.
          </p>
          <ul className="mt-6 grid grid-cols-3 gap-3 tall:mt-8">
            {FEATURES.map(({ icon: Icon, title, text, tone }) => (
              <li
                key={title}
                className="rounded-2xl border border-white/80 bg-white/80 p-3.5 shadow-sm backdrop-blur transition-transform duration-300 hover:-translate-y-0.5 tall:p-4"
              >
                <span
                  className={cn(
                    'flex size-9 items-center justify-center rounded-xl tall:size-10',
                    tone,
                  )}
                  aria-hidden
                >
                  <Icon className="size-5" />
                </span>
                <p className="mt-2.5 text-sm font-semibold text-ink tall:mt-3">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>
        </div>

        {/* The illustration sits right under the feature cards and takes the height that is left,
            so the page never scrolls (it grows on tall screens, up to 520px). */}
        <div className="relative mt-4 min-h-0 flex-1 tall:mt-6">
          {/* A decorative SVG at a fluid size: next/image would add nothing here. */}
          <img
            src="/login/login-desktop.svg"
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 mx-auto h-full max-h-[520px] w-full max-w-2xl object-contain object-top select-none"
          />
        </div>
      </aside>

      {/* ---------- Phones and tablets: red hero band ---------- */}
      <div className="relative overflow-hidden bg-gradient-to-br from-primary via-primary to-primary-hover px-6 pt-[calc(env(safe-area-inset-top)+2rem)] pb-12 text-white sm:pb-20 lg:hidden">
        <div className="mx-auto max-w-md sm:text-center">
          {/* The logo and portal name sit on the card just below, so the band carries the tagline. */}
          <p className="text-2xl leading-tight font-bold tracking-tight sm:text-3xl">{TAGLINE}</p>
          <ul
            className="mt-4 flex flex-nowrap gap-1.5 sm:justify-center sm:gap-2"
            aria-label="Features"
          >
            {FEATURES.map(({ icon: Icon, title }) => (
              <li
                key={title}
                className="flex min-w-0 items-center gap-1 rounded-full bg-white/15 px-2 py-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-white/25 backdrop-blur sm:gap-1.5 sm:px-3 sm:text-xs"
              >
                {/* below 360px only the words fit in one row */}
                <Icon className="size-3 shrink-0 max-[359px]:hidden sm:size-3.5" aria-hidden />
                {title}
              </li>
            ))}
          </ul>
        </div>
        <img
          src="/login/login-mobile.svg"
          alt=""
          aria-hidden
          className="pointer-events-none mx-auto mt-3 h-auto w-full max-w-[300px] select-none sm:max-w-sm"
        />
      </div>

      {/* ---------- The sign-in card (every size) ---------- */}
      {/* On phones the white sheet fills the rest of the screen; from sm up it is a card. */}
      <main className="relative -mt-8 flex flex-1 justify-center sm:-mt-14 sm:items-start sm:px-6 sm:pb-10 lg:mt-0 lg:min-h-dvh lg:items-center lg:p-6 lg:tall:p-10">
        <section className="w-full animate-in rounded-t-3xl bg-white px-6 pt-8 pb-[calc(env(safe-area-inset-bottom)+2rem)] shadow-[0_-10px_30px_rgba(15,23,42,0.08)] duration-500 fade-in slide-in-from-bottom-4 motion-reduce:animate-none sm:max-w-md sm:rounded-3xl sm:px-8 sm:pb-8 sm:shadow-xl sm:shadow-slate-900/5 lg:border lg:border-slate-200/70 lg:px-10 lg:py-8 lg:tall:py-10">
          <div className="mb-7 flex items-center gap-3">
            <BrandLogo className="size-11" />
            <div>
              <h1 className="text-xl font-semibold text-ink">Leave &amp; WFH Portal</h1>
              <p className="text-sm text-muted-foreground">Sign in to continue</p>
            </div>
          </div>

          {resetSuccess && (
            <Alert className="mb-5 rounded-xl border-approved/40 bg-approved-tint text-approved-text">
              <CheckCircle2 aria-hidden />
              <AlertDescription>
                Your password was updated. Sign in with your new password.
              </AlertDescription>
            </Alert>
          )}

          {serverError && (
            <Alert variant="destructive" className="mb-5 rounded-xl">
              <AlertCircle aria-hidden />
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          )}

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <div className="relative">
                      <FieldIcon icon={Mail} />
                      <FormControl>
                        <Input
                          type="email"
                          autoComplete="username"
                          inputMode="email"
                          placeholder="you@company.com"
                          autoFocus
                          className="h-12 rounded-xl bg-slate-50/70 text-base md:text-base pl-11 transition-colors focus-visible:bg-white"
                          {...field}
                        />
                      </FormControl>
                    </div>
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
                      <FieldIcon icon={Lock} />
                      <FormControl>
                        <Input
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          placeholder="Enter your password"
                          className="h-12 rounded-xl bg-slate-50/70 text-base md:text-base pr-12 pl-11 transition-colors focus-visible:bg-white"
                          {...field}
                        />
                      </FormControl>
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="absolute top-0.5 right-0.5 flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-ink"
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

              <div className="-mt-1 flex justify-end">
                <Button asChild variant="link" className="h-11 px-0 font-medium">
                  <Link href="/forgot-password">Forgot password?</Link>
                </Button>
              </div>

              <Button
                type="submit"
                size="lg"
                className="h-12 w-full rounded-xl text-base font-semibold shadow-lg shadow-primary/25 transition-all hover:shadow-primary/35 active:scale-[0.99]"
                disabled={submitting}
              >
                {submitting ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <LogIn aria-hidden />
                )}
                Sign in
              </Button>
            </form>
          </Form>
        </section>
      </main>
    </div>
  );
}
