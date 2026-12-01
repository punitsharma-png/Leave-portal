'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Inbox, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { fmtDay } from '@/lib/dates';
import { qk } from '@/lib/queries';
import type { CompOffStatus, CompOffView } from '@/lib/types';

export function CompOffApprovalsPanel() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<CompOffStatus>('PENDING');
  const [acting, setActing] = useState<{ item: CompOffView; action: 'approve' | 'reject' } | null>(
    null,
  );
  const [note, setNote] = useState('');

  const list = useQuery({
    queryKey: qk.compOffApprovals(status),
    queryFn: async () => (await api.get<CompOffView[]>(`/comp-off?status=${status}`)).data,
  });

  const decide = useMutation({
    mutationFn: async () => {
      if (!acting) return;
      return (
        await api.post(`/comp-off/${acting.item.id}/${acting.action}`, {
          note: note.trim() || undefined,
        })
      ).data;
    },
    onSuccess: () => {
      toast.success(
        acting?.action === 'approve'
          ? 'Comp-off approved and balance credited'
          : 'Comp-off claim rejected',
      );
      setActing(null);
      setNote('');
      void queryClient.invalidateQueries({ queryKey: ['comp-off'] });
      void queryClient.invalidateQueries({ queryKey: qk.users });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="space-y-4">
      <Tabs value={status} onValueChange={(v) => setStatus(v as CompOffStatus)}>
        <TabsList className="h-11">
          <TabsTrigger value="PENDING">Pending</TabsTrigger>
          <TabsTrigger value="APPROVED">Approved</TabsTrigger>
          <TabsTrigger value="REJECTED">Rejected</TabsTrigger>
        </TabsList>
      </Tabs>

      {list.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : !list.data || list.data.length === 0 ? (
        <Card>
          <EmptyState icon={Inbox} title={`No ${status.toLowerCase()} comp-off claims`} />
        </Card>
      ) : (
        <div className="space-y-3">
          {list.data.map((item) => (
            <Card key={item.id}>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                <div>
                  <p className="font-semibold text-ink">{item.user.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.user.empCode}
                    {item.user.department ? ` · ${item.user.department}` : ''}
                  </p>
                </div>
                <StatusBadge status={item.status} />
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p className="font-medium text-ink">
                  Worked {fmtDay(item.workDate)} · {item.days} day{item.days === 1 ? '' : 's'}
                </p>
                <p className="text-body">{item.reason}</p>
                {item.decisionNote && (
                  <p className="text-xs text-muted-foreground">Note: {item.decisionNote}</p>
                )}
              </CardContent>
              {item.status === 'PENDING' && (
                <CardFooter className="gap-2 border-t pt-3">
                  <Button
                    className="h-11"
                    onClick={() => {
                      setNote('');
                      setActing({ item, action: 'approve' });
                    }}
                  >
                    <Check /> Approve
                  </Button>
                  <Button
                    variant="outline"
                    className="h-11"
                    onClick={() => {
                      setNote('');
                      setActing({ item, action: 'reject' });
                    }}
                  >
                    <X /> Reject
                  </Button>
                </CardFooter>
              )}
            </Card>
          ))}
        </div>
      )}

      <Dialog open={acting !== null} onOpenChange={(o) => !o && setActing(null)}>
        {acting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {acting.action === 'approve' ? 'Approve' : 'Reject'} {acting.item.user.name}&apos;s
                comp-off?
              </DialogTitle>
              <DialogDescription>
                {acting.action === 'approve'
                  ? `Approving credits ${acting.item.days} day(s) to their leave balance.`
                  : 'Enter a brief reason for rejecting this claim.'}
              </DialogDescription>
            </DialogHeader>
            <Textarea
              rows={3}
              placeholder={
                acting.action === 'reject' ? 'Reason (at least 3 characters)' : 'Optional note'
              }
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <DialogFooter>
              <Button variant="outline" className="h-11" onClick={() => setActing(null)}>
                Cancel
              </Button>
              <Button
                className="h-11"
                disabled={
                  decide.isPending || (acting.action === 'reject' && note.trim().length < 3)
                }
                onClick={() => decide.mutate()}
              >
                {decide.isPending && <Loader2 className="animate-spin" />}
                {acting.action === 'approve' ? 'Confirm approval' : 'Confirm rejection'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
