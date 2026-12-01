'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Save } from 'lucide-react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { SettingKey, Settings } from '@/lib/types';

/** Saves the changed keys one by one (each PATCH is validated and audit-logged by the API). */
export function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (changes: Partial<Settings>) => {
      for (const [key, value] of Object.entries(changes) as [SettingKey, unknown][]) {
        if (value === undefined) continue;
        await api.patch(`/settings/${key}`, { value });
      }
    },
    onSuccess: () => toast.success('Settings saved'),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.settings });
      void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      void queryClient.invalidateQueries({ queryKey: qk.approvals });
    },
  });
}

export const halfStep = (v: string, max = 365): number | undefined => {
  const n = Number(v);
  return v !== '' && Number.isFinite(n) && n >= 0 && n <= max && Number.isInteger(n * 2)
    ? n
    : undefined;
};
export const whole = (v: string, min: number, max: number): number | undefined => {
  const n = Number(v);
  return v !== '' && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

export function Section({
  title,
  description,
  dirty,
  saving,
  onSave,
  error,
  children,
}: {
  title: string;
  description: string;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  error?: string;
  children: ReactNode;
}) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-base">
          <h2>{title}</h2>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 space-y-4">{children}</CardContent>
      <CardFooter className="flex items-center justify-end gap-3 border-t">
        {error && <p className="mr-auto text-sm text-destructive">{error}</p>}
        {dirty && !error && (
          <p className="mr-auto text-sm text-muted-foreground">Unsaved changes</p>
        )}
        <Button className="h-11" disabled={!dirty || Boolean(error) || saving} onClick={onSave}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />} Save
        </Button>
      </CardFooter>
    </Card>
  );
}
