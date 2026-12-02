'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Loader2, MessageSquareText, Pencil, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/page';
import { StatusBadge, TypeBadge, WarningTag } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { fmtRange } from '@/lib/dates';
import { companyDay } from '@/lib/time';
import { qk } from '@/lib/queries';
import type { MyRequestView, RequestStatus } from '@/lib/types';
import { days } from '@/lib/utils';

type Tab = 'APPROVED' | 'PENDING' | 'REJECTED' | 'CANCELLED';
const TABS: { value: Tab; label: string }[] = [
  { value: 'APPROVED', label: 'Approved' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

/** Approved: upcoming first (soonest first), then past (most recent first). */
export function sortForTab(
  list: MyRequestView[],
  tab: RequestStatus,
  today: string,
): MyRequestView[] {
  const rows = list.filter((r) => r.status === tab);
  if (tab !== 'APPROVED') return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const upcoming = rows
    .filter((r) => r.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const past = rows
    .filter((r) => r.endDate < today)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  return [...upcoming, ...past];
}

export function MyRequests({ onEdit }: { onEdit: (r: MyRequestView) => void }) {
  const { data, isPending, isError } = useQuery({
    queryKey: qk.myRequests,
    queryFn: async () => (await api.get<MyRequestView[]>('/requests/mine')).data,
  });
  const [tab, setTab] = useState<Tab>('PENDING');
  const [cancelling, setCancelling] = useState<MyRequestView | null>(null);
  const today = companyDay();
  const count = (s: Tab) => data?.filter((r) => r.status === s).length ?? 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">My requests</CardTitle>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : isError || !data ? (
          <EmptyState icon={ClipboardList} title="Could not load your requests" />
        ) : (
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList className="h-11 w-full justify-start overflow-x-auto">
              {TABS.map((t) => (
                <TabsTrigger
                  key={t.value}
                  value={t.value}
                  className="flex-none px-2.5 text-xs sm:flex-1 sm:text-sm"
                >
                  {t.label} ({count(t.value)})
                </TabsTrigger>
              ))}
            </TabsList>
            {TABS.map((t) => {
              const rows = sortForTab(data, t.value, today);
              return (
                <TabsContent key={t.value} value={t.value}>
                  {rows.length === 0 ? (
                    <EmptyState
                      icon={ClipboardList}
                      title={`No ${t.label.toLowerCase()} requests`}
                      description={
                        t.value === 'PENDING'
                          ? 'New requests appear here until they are decided.'
                          : undefined
                      }
                      className="py-6"
                    />
                  ) : (
                    <ul className="space-y-3">
                      {rows.map((r) => (
                        <RequestItem
                          key={r.id}
                          request={r}
                          upcoming={r.status === 'APPROVED' && r.endDate >= today}
                          onEdit={() => onEdit(r)}
                          onCancel={() => setCancelling(r)}
                        />
                      ))}
                    </ul>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>
        )}
      </CardContent>
      <CancelDialog request={cancelling} onClose={() => setCancelling(null)} />
    </Card>
  );
}

function RequestItem({
  request: r,
  upcoming,
  onEdit,
  onCancel,
}: {
  request: MyRequestView;
  upcoming: boolean;
  onEdit: () => void;
  onCancel: () => void;
}) {
  return (
    <li className="rounded-md border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <TypeBadge
            type={r.type}
            leaveType={r.leaveType?.name}
            isHalfDay={r.isHalfDay}
            halfDaySession={r.halfDaySession}
          />
          <p className="font-medium text-ink tabular">
            {fmtRange(r.startDate, r.endDate)}{' '}
            <span className="font-normal text-muted-foreground">· {days(r.totalDays)}</span>
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {upcoming && <span className="text-xs font-medium text-approved-text">Upcoming</span>}
          <StatusBadge status={r.status} />
        </div>
      </div>
      {r.reason && <p className="mt-2 text-sm text-body">{r.reason}</p>}
      {(r.overBalance || r.exceedsWfhLimit) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {r.overBalance && <WarningTag>Over balance</WarningTag>}
          {r.exceedsWfhLimit && r.status !== 'REJECTED' && r.status !== 'CANCELLED' && (
            <WarningTag>Over the monthly WFH limit</WarningTag>
          )}
        </div>
      )}
      {r.decision && (
        <p className="mt-2 flex items-start gap-1.5 rounded-md bg-muted px-2.5 py-2 text-sm">
          <MessageSquareText className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            <span className="font-medium text-ink">
              {r.decision.approver?.name ?? 'Approved automatically'}
            </span>
            {r.decision.comments ? `: ${r.decision.comments}` : ' (no comment)'}
          </span>
        </p>
      )}
      {(r.canEdit || r.canCancel) && (
        <div className="mt-3 flex gap-2">
          {r.canEdit && (
            <Button variant="outline" className="h-11" onClick={onEdit}>
              <Pencil /> Edit
            </Button>
          )}
          {r.canCancel && (
            <Button
              variant="outline"
              className="h-11 border-primary/40 text-primary hover:bg-secondary"
              onClick={onCancel}
            >
              <XCircle /> Cancel request
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function CancelDialog({
  request,
  onClose,
}: {
  request: MyRequestView | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const cancel = useMutation({
    mutationFn: async (r: MyRequestView) =>
      (
        await api.post(
          `/requests/${r.id}/cancel`,
          comment.trim() ? { comment: comment.trim() } : {},
        )
      ).data,
    onSuccess: () => {
      toast.success('Request cancelled');
      void queryClient.invalidateQueries({ queryKey: qk.myRequests });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
      setComment('');
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Dialog open={request !== null} onOpenChange={(o) => !o && onClose()}>
      {request && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this request?</DialogTitle>
            <DialogDescription>
              {fmtRange(request.startDate, request.endDate)} · {days(request.totalDays)}. Any
              reserved leave balance is released.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="cancelComment">Comment</Label>
            <Textarea
              id="cancelComment"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={500}
            />
            <p className="text-sm text-muted-foreground">Optional</p>
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Keep request
            </Button>
            <Button
              className="h-11"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate(request)}
            >
              {cancel.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Cancel request
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
