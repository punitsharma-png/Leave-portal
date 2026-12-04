'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { AlertTriangle, History, KeyRound, Loader2, Mail, UserRound } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ME_KEY, useAuth } from '@/auth/AuthProvider';
import { homePath } from '@/auth/navigation';
import { EmptyState, PageHeader } from '@/components/page';
import { PhoneNotificationsCard } from '@/features/pwa/PushControls';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorDetails, errorMessage } from '@/lib/api';
import { fmtLong } from '@/lib/dates';
import { companyYear } from '@/lib/time';
import { qk } from '@/lib/queries';
import type { AuthUser, BalanceView, UserProfileView } from '@/lib/types';
import { formatNumber } from '@/lib/utils';

const schema = z_password_schema();

import { z } from 'zod';
function z_password_schema() {
  return z
    .object({
      currentPassword: z.string().min(1, 'Enter your current password'),
      newPassword: z.string().min(8, 'Use at least 8 characters').max(72),
      confirmPassword: z.string(),
    })
    .refine((v) => v.newPassword === v.confirmPassword, {
      path: ['confirmPassword'],
      message: 'Passwords do not match',
    });
}
type ChangePasswordForm = z.infer<typeof schema>;

export function ProfilePage() {
  const { user, can } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const forced = useSearchParams().get('forcePasswordChange') === '1' || user?.mustChangePassword;
  const thisYear = companyYear();
  const [balanceYear, setBalanceYear] = useState(thisYear);
  const [serverErrors, setServerErrors] = useState<string[]>([]);

  const profile = useQuery({
    queryKey: qk.profile,
    queryFn: async () => (await api.get<UserProfileView>('/auth/profile')).data,
  });

  const canSeeBalances = can('leave.apply') || can('request.view_own');
  const balances = useQuery({
    queryKey: qk.myBalances(balanceYear),
    queryFn: async () =>
      (
        await api.get<{ year: number; balances: BalanceView[] }>(
          `/balances/mine?year=${balanceYear}`,
        )
      ).data,
    enabled: canSeeBalances,
  });

  const form = useForm<ChangePasswordForm>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const changePassword = useMutation({
    mutationFn: async (values: ChangePasswordForm) =>
      (
        await api.post<{ user: AuthUser; message: string }>('/auth/change-password', {
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        })
      ).data,
    onSuccess: (res) => {
      setServerErrors([]);
      form.reset();
      queryClient.setQueryData(ME_KEY, res.user);
      void queryClient.invalidateQueries({ queryKey: qk.profile });
      toast.success(res.message);
      if (forced) router.replace(homePath(res.user.permissions));
    },
    onError: (err) => {
      const details = errorDetails(err);
      setServerErrors(details.length > 0 ? details : [errorMessage(err)]);
    },
  });

  const sendResetLink = useMutation({
    mutationFn: async () =>
      (await api.post<{ message: string }>('/auth/request-password-change', {})).data,
    onSuccess: (res) => toast.success(res.message),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const p = profile.data;
  const years = [thisYear - 1, thisYear, thisYear + 1];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Profile & security"
        description="Review your account details, change your password, and inspect your leave balance history."
      />

      {forced && (
        <Alert className="border-pending/50 bg-pending-tint text-pending-text">
          <AlertTriangle aria-hidden />
          <AlertTitle>Password change required</AlertTitle>
          <AlertDescription className="text-pending-text">
            Please replace your initial password before continuing to the portal.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserRound className="size-4" aria-hidden /> Account details
            </CardTitle>
          </CardHeader>
          <CardContent>
            {profile.isPending ? (
              <Skeleton className="h-44 w-full" />
            ) : p ? (
              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <Detail label="Full name" value={p.name} />
                <Detail label="Employee ID" value={p.empCode} />
                <Detail label="Email" value={p.email} />
                <Detail label="Role" value={p.role.name} />
                <Detail label="Department" value={p.department ?? '-'} />
                <Detail label="Designation" value={p.designation ?? '-'} />
                <Detail label="Joining date" value={p.joiningDate ? fmtLong(p.joiningDate) : '-'} />
                <Detail
                  label="Reporting manager"
                  value={p.manager ? `${p.manager.name} (${p.manager.email})` : '-'}
                />
                {p.linkedAccount && (
                  <Detail
                    label="Linked employee account"
                    value={`${p.linkedAccount.name} (${p.linkedAccount.email})`}
                  />
                )}
                {p.linkedFrom && (
                  <Detail
                    label="Linked staff account"
                    value={`${p.linkedFrom.name} (${p.linkedFrom.email})`}
                  />
                )}
              </dl>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4" aria-hidden /> Change password
            </CardTitle>
            <CardDescription>
              Changing your password signs out other active devices.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {serverErrors.length > 0 && (
              <Alert variant="destructive">
                <AlertDescription>
                  <ul className="list-disc pl-4 text-xs">
                    {serverErrors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit((v) => changePassword.mutate(v))}
                className="space-y-4"
              >
                <FormField
                  control={form.control}
                  name="currentPassword"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Current password</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          autoComplete="current-password"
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
                  name="newPassword"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>New password</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          autoComplete="new-password"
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
                  name="confirmPassword"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Confirm new password</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          autoComplete="new-password"
                          className="h-11"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" className="h-11" disabled={changePassword.isPending}>
                    {changePassword.isPending && <Loader2 className="animate-spin" aria-hidden />}
                    Update password
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    disabled={sendResetLink.isPending}
                    onClick={() => sendResetLink.mutate()}
                  >
                    {sendResetLink.isPending ? (
                      <Loader2 className="animate-spin" aria-hidden />
                    ) : (
                      <Mail aria-hidden />
                    )}
                    Email me a reset link
                  </Button>
                </div>
              </form>
            </Form>
          </CardContent>
        </Card>
      </div>

      <PhoneNotificationsCard />

      {canSeeBalances && (
        <Card id="balance-history">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="size-4" aria-hidden /> Leave balance breakdown &amp; ledger
              </CardTitle>
              <CardDescription>
                Formula: remaining = allocated + carried forward - used - pending
              </CardDescription>
            </div>
            <Select value={String(balanceYear)} onValueChange={(v) => setBalanceYear(Number(v))}>
              <SelectTrigger className="h-11 w-28" aria-label="Balance year">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {years.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent className="space-y-4">
            {balances.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : !balances.data || balances.data.balances.length === 0 ? (
              <EmptyState icon={History} title={`No leave balances recorded for ${balanceYear}`} />
            ) : (
              balances.data.balances.map((b) => (
                <div key={b.id} className="space-y-2 rounded-lg border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-ink">{b.leaveType} leave</h3>
                    <Badge variant="outline" className="tabular">
                      {formatNumber(b.remaining)} remaining
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                    <span>Allocated: {formatNumber(b.allocated)}</span>
                    <span>Carried forward: {formatNumber(b.carriedForward)}</span>
                    <span>Used: {formatNumber(b.used)}</span>
                    <span>Pending: {formatNumber(b.pending)}</span>
                  </div>
                  {b.adjustments.length > 0 && (
                    <div className="mt-2 border-t pt-2">
                      <p className="mb-1 text-xs font-medium text-ink">Adjustments &amp; credits</p>
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {b.adjustments.map((a) => (
                          <li key={a.id} className="flex flex-wrap justify-between gap-2">
                            <span>
                              <strong
                                className={a.delta >= 0 ? 'text-approved-text' : 'text-primary'}
                              >
                                {a.delta >= 0 ? `+${formatNumber(a.delta)}` : formatNumber(a.delta)}
                              </strong>{' '}
                              · {a.reason} ({a.changedBy})
                            </span>
                            <span>{format(parseISO(a.createdAt), 'd MMM yyyy')}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}
