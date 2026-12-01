'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, CheckCircle2, Loader2, Mail } from 'lucide-react';
import Link from 'next/link';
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
import { api, errorMessage } from '@/lib/api';

const schema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
});
type ForgotForm = z.infer<typeof schema>;

export function ForgotPasswordPage() {
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<ForgotForm>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotForm) => {
    setServerError(null);
    try {
      const res = await api.post<{ message: string }>('/auth/forgot-password', values);
      setSentMessage(res.data.message);
    } catch (error) {
      setServerError(errorMessage(error));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background sm:items-center sm:justify-center sm:p-6">
      <div className="h-1.5 w-full bg-primary sm:hidden" aria-hidden />
      <main className="w-full flex-1 bg-white px-5 py-10 sm:max-w-md sm:flex-none sm:rounded-xl sm:border sm:px-8 sm:shadow-card">
        <div className="mb-6">
          <h1 className="text-xl font-semibold text-ink">Reset your password</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Enter your work email and we&apos;ll send you a single-use reset link.
          </p>
        </div>

        {sentMessage ? (
          <div className="space-y-4">
            <Alert className="border-approved/40 bg-approved-tint text-approved-text">
              <CheckCircle2 aria-hidden />
              <AlertDescription>{sentMessage}</AlertDescription>
            </Alert>
            <Button asChild variant="outline" className="h-11 w-full">
              <Link href="/login">
                <ArrowLeft /> Back to sign in
              </Link>
            </Button>
          </div>
        ) : (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
              {serverError && (
                <Alert variant="destructive">
                  <AlertDescription>{serverError}</AlertDescription>
                </Alert>
              )}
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
              <Button
                type="submit"
                size="lg"
                className="h-11 w-full"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <Mail aria-hidden />
                )}
                Send reset link
              </Button>
              <Button asChild variant="ghost" className="h-11 w-full">
                <Link href="/login">
                  <ArrowLeft /> Back to sign in
                </Link>
              </Button>
            </form>
          </Form>
        )}
      </main>
    </div>
  );
}
