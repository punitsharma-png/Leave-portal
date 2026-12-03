'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Loader2, Mail, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, PageHeader } from '@/components/page';
import { Tag } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { useUrlFilters } from '@/lib/url';

export type EmailStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED';

export interface EmailLogItem {
  id: string;
  template: string;
  subject: string;
  status: EmailStatus;
  recipients: number;
  to: string[];
  attempts: number;
  lastError: string | null;
  queuedAt: string;
  sentAt: string | null;
}

const STATUSES: EmailStatus[] = ['QUEUED', 'SENDING', 'SENT', 'FAILED'];
const TEMPLATES = [
  'request-submitted',
  'request-approved',
  'request-rejected',
  'compoff-submitted',
  'compoff-approved',
  'compoff-rejected',
  'plan-submitted',
  'plan-approved',
  'plan-rejected',
  'leave-announcement',
  'test-email',
];
const ALL = '__all__';

const STATUS_STYLE: Record<EmailStatus, string> = {
  QUEUED: 'border-pending/40 bg-pending-tint text-pending-text',
  SENDING: 'border-wfh/30 bg-wfh-tint text-wfh-text',
  SENT: 'border-approved/40 bg-approved-tint text-approved-text',
  FAILED: 'border-primary/40 bg-secondary text-secondary-foreground',
};

const when = (iso: string) => format(parseISO(iso), 'd MMM, HH:mm');

/** Admin: every email the portal recorded, with Retry for failed ones. */
export function EmailLogPage() {
  const { values, set } = useUrlFilters(['status', 'template'] as const);
  const client = useQueryClient();
  const params = new URLSearchParams({ limit: '50' });
  if (STATUSES.includes(values.status as EmailStatus)) params.set('status', values.status);
  if (TEMPLATES.includes(values.template)) params.set('template', values.template);

  const list = useInfiniteQuery({
    queryKey: ['admin', 'email', 'logs', params.toString()],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const p = new URLSearchParams(params);
      if (pageParam) p.set('cursor', pageParam);
      return (
        await api.get<{ items: EmailLogItem[]; nextCursor: string | null }>(
          `/admin/email/logs?${p.toString()}`,
        )
      ).data;
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const retry = useMutation({
    mutationFn: async (id: string) => (await api.post(`/admin/email/logs/${id}/retry`)).data,
    onSuccess: () => toast.success('Email queued again'),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => void client.invalidateQueries({ queryKey: ['admin', 'email'] }),
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader
        title="Email log"
        description="Every email the portal sends: recipients, attempts and errors. Rows are kept for 90 days."
      />
      <Card className="mb-4">
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[14rem_16rem]">
          <FilterSelect
            id="e-status"
            label="Status"
            value={values.status}
            options={STATUSES.map((s) => ({
              value: s,
              label: s.charAt(0) + s.slice(1).toLowerCase(),
            }))}
            onChange={(v) => set({ status: v })}
          />
          <FilterSelect
            id="e-template"
            label="Template"
            value={values.template}
            options={TEMPLATES.map((t) => ({ value: t, label: t }))}
            onChange={(v) => set({ template: v })}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          {list.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : list.isError ? (
            <EmptyState
              icon={Mail}
              title="Could not load the email log"
              description={errorMessage(list.error)}
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Mail}
              title="No emails"
              description="Emails appear here as soon as they are queued."
            />
          ) : (
            <>
              <Table className="hidden md:table">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Status</TableHead>
                    <TableHead scope="col">Email</TableHead>
                    <TableHead scope="col" className="text-right">
                      Recipients
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      Attempts
                    </TableHead>
                    <TableHead scope="col">Queued</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell>
                        <StatusTag status={e.status} />
                      </TableCell>
                      <TableCell className="max-w-md whitespace-normal">
                        <p className="font-medium text-ink">{e.subject}</p>
                        <p className="text-xs text-muted-foreground">{e.template}</p>
                        {e.lastError && (
                          <p className="mt-1 text-xs text-destructive">{e.lastError}</p>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular">{e.recipients}</TableCell>
                      <TableCell className="text-right tabular">{e.attempts}</TableCell>
                      <TableCell className="whitespace-nowrap">{when(e.queuedAt)}</TableCell>
                      <TableCell className="text-right">
                        {e.status === 'FAILED' && (
                          <RetryButton id={e.id} pending={retry.isPending} onRetry={retry.mutate} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ul className="divide-y md:hidden" aria-label="Emails">
                {items.map((e) => (
                  <li key={e.id} className="space-y-1 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <StatusTag status={e.status} />
                      <span className="text-xs text-muted-foreground">{when(e.queuedAt)}</span>
                    </div>
                    <p className="text-sm font-medium text-ink">{e.subject}</p>
                    <p className="text-xs text-muted-foreground">
                      {e.template} · {e.recipients} recipient{e.recipients === 1 ? '' : 's'} ·{' '}
                      {e.attempts} attempt{e.attempts === 1 ? '' : 's'}
                    </p>
                    {e.lastError && <p className="text-xs text-destructive">{e.lastError}</p>}
                    {e.status === 'FAILED' && (
                      <RetryButton id={e.id} pending={retry.isPending} onRetry={retry.mutate} />
                    )}
                  </li>
                ))}
              </ul>
              {list.hasNextPage && (
                <div className="flex justify-center pt-3">
                  <Button
                    variant="outline"
                    className="h-11"
                    disabled={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    {list.isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden />}
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function StatusTag({ status }: { status: EmailStatus }) {
  return (
    <Tag className={STATUS_STYLE[status]}>{status.charAt(0) + status.slice(1).toLowerCase()}</Tag>
  );
}

function RetryButton({
  id,
  pending,
  onRetry,
}: {
  id: string;
  pending: boolean;
  onRetry: (id: string) => void;
}) {
  return (
    <Button variant="outline" className="h-11" disabled={pending} onClick={() => onRetry(id)}>
      <RotateCw aria-hidden /> Retry
    </Button>
  );
}

function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string | null) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
        <SelectTrigger id={id} className="h-11 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
