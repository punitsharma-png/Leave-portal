'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, PlusCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { EmptyState } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { fmtDay } from '@/lib/dates';
import { qk } from '@/lib/queries';
import type { CompOffView } from '@/lib/types';

export function CompOffClaimPanel() {
  const queryClient = useQueryClient();
  const [workDate, setWorkDate] = useState('');
  const [days, setDays] = useState<'1' | '0.5'>('1');
  const [reason, setReason] = useState('');

  const list = useQuery({
    queryKey: qk.myCompOff,
    queryFn: async () => (await api.get<CompOffView[]>('/comp-off/mine')).data,
  });

  const claim = useMutation({
    mutationFn: async () =>
      (
        await api.post<CompOffView>('/comp-off', {
          workDate,
          days: Number(days),
          reason: reason.trim(),
        })
      ).data,
    onSuccess: () => {
      toast.success('Comp-off claim submitted');
      setWorkDate('');
      setDays('1');
      setReason('');
      void queryClient.invalidateQueries({ queryKey: qk.myCompOff });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Claim compensatory off</CardTitle>
          <CardDescription>
            Claim 0.5 or 1 leave day when you worked on a weekend or company holiday. Approved
            credits are added to your leave balance.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field id="co-date" label="Date worked (weekend or holiday)" required>
            <Input
              id="co-date"
              type="date"
              className="h-11"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
            />
          </Field>
          <Field id="co-days" label="Credit requested" required>
            <Select value={days} onValueChange={(v) => setDays(v as '1' | '0.5')}>
              <SelectTrigger id="co-days" className="h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 full day</SelectItem>
                <SelectItem value="0.5">0.5 day (half day)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field id="co-reason" label="Work summary" required>
            <Textarea
              id="co-reason"
              rows={3}
              maxLength={300}
              placeholder="e.g. Weekend release deployment support"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Button
            className="h-11 w-full"
            disabled={!workDate || reason.trim().length < 3 || claim.isPending}
            onClick={() => claim.mutate()}
          >
            {claim.isPending ? <Loader2 className="animate-spin" /> : <PlusCircle />} Submit
            comp-off claim
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">My comp-off claims</CardTitle>
          <CardDescription>Status of your compensatory off requests</CardDescription>
        </CardHeader>
        <CardContent>
          {list.isPending ? (
            <Skeleton className="h-32 w-full" />
          ) : !list.data || list.data.length === 0 ? (
            <EmptyState icon={PlusCircle} title="No comp-off claims yet" />
          ) : (
            <ul className="divide-y">
              {list.data.map((item) => (
                <li key={item.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink">
                      {fmtDay(item.workDate)} · {item.days} day{item.days === 1 ? '' : 's'}
                    </span>
                    <StatusBadge status={item.status} />
                  </div>
                  <p className="text-sm text-body">{item.reason}</p>
                  {item.decisionNote && (
                    <p className="text-xs text-muted-foreground">Note: {item.decisionNote}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
