'use client';

import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import {
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  PartyPopper,
  Search,
  Users,
} from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { Presence, PresencePerson } from '@/features/dashboard/types';
import { api } from '@/lib/api';
import { fmtLong, toDate, toIso } from '@/lib/dates';
import { companyDay } from '@/lib/time';
import { useUrlFilters } from '@/lib/url';
import { initials } from '@/lib/utils';
import { KIND_META, PresenceTags, type PresenceKind, filterPeople } from './people';

/** URL values for the status filter (as used by the dashboard links). */
const STATUS_TO_KIND: Record<string, PresenceKind> = {
  IN_OFFICE: 'inOffice',
  WFH: 'wfh',
  LEAVE: 'onLeave',
};
const KIND_TO_STATUS: Record<PresenceKind, string> = {
  inOffice: 'IN_OFFICE',
  wfh: 'WFH',
  onLeave: 'LEAVE',
};
const KINDS: PresenceKind[] = ['inOffice', 'wfh', 'onLeave'];
const ALL = '__all__';

interface Row {
  person: PresencePerson;
  kind: PresenceKind;
}

/**
 * Who is in office / WFH / on leave on a date. Filters (date, status, department, search) live in
 * the URL. The server applies the visibility rules: a date the viewer may not see falls back to
 * today, and the page says so.
 */
export function PresencePage() {
  const { values, set } = useUrlFilters(['date', 'status', 'dept', 'q'] as const);
  const requested = /^\d{4}-\d{2}-\d{2}$/.test(values.date) ? values.date : 'today';
  const kind = STATUS_TO_KIND[values.status] ?? null;

  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard', 'presence', requested],
    queryFn: async () =>
      (await api.get<Presence>(`/dashboard/presence?date=${encodeURIComponent(requested)}`)).data,
    placeholderData: (previous) => previous,
  });

  const shown = data?.date ?? (requested === 'today' ? companyDay() : requested);
  const go = (days: number) => set({ date: toIso(addDays(toDate(shown), days)) });

  const rows: Row[] = data
    ? KINDS.filter((k) => kind === null || k === kind).flatMap((k) =>
        filterPeople(data[k], values.q, values.dept).map((person) => ({ person, kind: k })),
      )
    : [];

  return (
    <>
      <PageHeader title="Presence" description="Who is in office, working from home or on leave." />

      <Card className="mb-4">
        <CardContent className="grid gap-3 lg:grid-cols-[auto_1fr_200px] lg:items-end">
          <div className="space-y-1">
            <Label htmlFor="presence-date">Date</Label>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="size-11"
                aria-label="Previous day"
                onClick={() => go(-1)}
              >
                <ChevronLeft />
              </Button>
              <Input
                id="presence-date"
                type="date"
                className="h-11 w-40 min-w-0 flex-1 sm:w-44 sm:flex-none"
                value={shown}
                onChange={(e) => e.target.value && set({ date: e.target.value })}
              />
              <Button
                variant="outline"
                size="icon"
                className="size-11"
                aria-label="Next day"
                onClick={() => go(1)}
              >
                <ChevronRight />
              </Button>
              <Button variant="ghost" className="h-11" onClick={() => set({ date: null })}>
                Today
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="presence-q">Search</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="presence-q"
                className="h-11 pl-9"
                placeholder="Name or employee code"
                value={values.q}
                onChange={(e) => set({ q: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="presence-dept">Department</Label>
            <Select
              value={values.dept || ALL}
              onValueChange={(v) => set({ dept: v === ALL ? null : v })}
            >
              <SelectTrigger id="presence-dept" className="h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All departments</SelectItem>
                {(data?.departments ?? []).map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {data?.fellBack && (
        <Alert className="mb-4">
          <EyeOff aria-hidden />
          <AlertDescription>
            {data.notice} Showing today ({fmtLong(data.date)}) instead of{' '}
            {fmtLong(data.requestedDate ?? data.date)}.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{fmtLong(shown)}</h2>
            {data && data.status === 'WORKING' && (
              <Tabs
                className="max-w-full"
                value={kind ? KIND_TO_STATUS[kind] : 'ALL'}
                onValueChange={(v) => set({ status: v === 'ALL' ? null : v })}
              >
                <TabsList className="h-11 max-w-full justify-start overflow-x-auto">
                  <TabsTrigger value="ALL" className="flex-none px-3">
                    All ({data.inOffice.length + data.wfh.length + data.onLeave.length})
                  </TabsTrigger>
                  {KINDS.map((k) => {
                    const Icon = KIND_META[k].icon;
                    return (
                      <TabsTrigger key={k} value={KIND_TO_STATUS[k]} className="flex-none px-3">
                        <Icon className="size-4" aria-hidden /> {KIND_META[k].label} (
                        {data[k].length})
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </Tabs>
            )}
          </div>

          {isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : isError || !data ? (
            <EmptyState
              icon={Users}
              title="Could not load presence"
              description="Please try again."
            />
          ) : data.status !== 'WORKING' ? (
            <EmptyState
              icon={data.status === 'HOLIDAY' ? PartyPopper : CalendarOff}
              title={data.status === 'HOLIDAY' ? `Holiday: ${data.holiday ?? ''}` : 'Weekend'}
              description={`The office is closed on ${format(toDate(data.date), 'EEEE')}.`}
            />
          ) : rows.length === 0 ? (
            <EmptyState icon={Users} title="Nobody matches these filters" />
          ) : (
            <>
              <Table className="hidden md:table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Employee ID</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(({ person: p, kind: k }) => (
                    <TableRow key={`${p.id}-${k}`}>
                      <TableCell className="font-medium text-ink">{p.name}</TableCell>
                      <TableCell>{p.empCode}</TableCell>
                      <TableCell>{p.department ?? '—'}</TableCell>
                      <TableCell>
                        <PresenceTags person={p} kind={k} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ul className="divide-y md:hidden" aria-label="People">
                {rows.map(({ person: p, kind: k }) => (
                  <li key={`${p.id}-${k}`} className="flex min-h-14 items-center gap-3 py-2">
                    <Avatar className="size-9">
                      <AvatarFallback className="text-xs font-semibold">
                        {initials(p.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{p.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {p.empCode}
                        {p.department ? ` · ${p.department}` : ''}
                      </p>
                    </div>
                    <PresenceTags person={p} kind={k} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
