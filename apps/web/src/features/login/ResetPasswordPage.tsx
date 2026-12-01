'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, KeyRound, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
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
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorDetails, errorMessage } from '@/lib/api';

const schema = z
  .object({
    newPassword: z.string().min(8, 'Use at least 8 characters').max(72),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });
type ResetForm = z.infer<typeof schema>;

export function ResetPasswordPage() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);

  const check = useQuery({
    queryKey: ['auth', 'reset-validate', token],
    queryFn: async () =>
      (
        await api.get<{ valid: boolean }>(
          `/auth/reset-password/validate?token=${encodeURIComponent(token)}`,
        )
      ).data,
    enabled: token.length > 0,
    retry: false,
  });

  const form = useForm<ResetForm>({
    resolver: zodResolver(schema),
    defaultValues: { newPassword: '', confirmPassword: '' },
  });

  const onSubmit = async (values: ResetForm) => {
    setServerError(null);
    setDetails([]);
    try {
      await api.post('/auth/reset-password', { token, newPassword: values.newPassword });
      router.replace('/login?reset=1');
    } catch (error) {
      setServerError(errorMessage(error));
      setDetails(errorDetails(error));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background sm:items-center sm:justify-center sm:p-6">
      <div className="h-1.5 w-full bg-primary sm:hidden" aria-hidden />
      <main className="w-full flex-1 bg-white px-5 py-10 sm:max-w-md sm:flex-none sm:rounded-xl sm:border sm:px-8 sm:shadow-card">
        <div className="mb-6">
          <h1 className="text-xl font-semibold text-ink">Choose a new password</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Use at least 8 characters with letters and numbers.
          </p>
        </div>

        {!token ? (
          <InvalidLink />
        ) : check.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : check.isError || !check.data?.valid ? (
          <InvalidLink />
        ) : (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
              {serverError && (
                <Alert variant="destructive">
                  <AlertCircle aria-hidden />
                  <AlertDescription>
                    <p>{serverError}</p>
                    {details.length > 1 && (
                      <ul className="mt-1 list-disc pl-4 text-xs">
                        {details.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </AlertDescription>
                </Alert>
              )}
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
              <Button
                type="submit"
                size="lg"
                className="h-11 w-full"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <KeyRound aria-hidden />
                )}
                Update password
              </Button>
            </form>
          </Form>
        )}
      </main>
    </div>
  );
}

function InvalidLink() {
  return (
    <div className="space-y-4">
      <Alert variant="destructive">
        <AlertCircle aria-hidden />
        <AlertDescription>
          This reset link is invalid or has expired. Request a new one.
        </AlertDescription>
      </Alert>
      <Button asChild className="h-11 w-full">
        <Link href="/forgot-password">Request new link</Link>
      </Button>
      <Button asChild variant="ghost" className="h-11 w-full">
        <Link href="/login">
          <ArrowLeft /> Back to sign in
        </Link>
      </Button>
    </div>
  );
}
