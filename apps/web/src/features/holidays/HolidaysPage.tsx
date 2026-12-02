'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarDays, List, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { EmptyState, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { chunkWeeks, fmtLong, toDate, WEEKDAYS_SHORT } from '@/lib/dates';
import { companyYear } from '@/lib/time';
import { qk, useSettings } from '@/lib/queries';
import type { Holiday, HolidayImpact, HolidayMutationResult } from '@/lib/types';
import { useUrlFilters } from '@/lib/url';
import { cn } from '@/lib/utils';
import { ImpactDialog } from './ImpactDialog';
import { UploadCard } from './UploadCard';

export function HolidaysPage() {
  const thisYear = companyYear();
  const { values, set } = useUrlFilters(['year'] as const);
  const parsed = Number(values.year);
  const year = Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : thisYear;
  const [editing, setEditing] = useState<Holiday | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Holiday | null>(null);
  const [impact, setImpact] = useState<HolidayImpact | null>(null);
  const queryClient = useQueryClient();
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, year])].sort();

  const holidays = useQuery({
    queryKey: qk.holidays(year),
    queryFn: async () => (await api.get<Holiday[]>(`/holidays?year=${year}`)).data,
  });

  const afterChange = (result: { impact: HolidayImpact }) => {
    void queryClient.invalidateQueries({ queryKey: qk.holidaysAll });
    void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
    void queryClient.invalidateQueries({ queryKey: qk.dashboard });
    void queryClient.invalidateQueries({ queryKey: qk.approvals });
    void queryClient.invalidateQueries({ queryKey: qk.myRequests });
    if (result.impact.recalculated.length > 0 || result.impact.approvedUnchanged.length > 0)
      setImpact(result.impact);
  };

  const remove = useMutation({
    mutationFn: async (h: Holiday) =>
      (await api.delete<HolidayMutationResult>(`/holidays/${h.id}`)).data,
    onSuccess: (res) => {
      toast.success('Holiday deleted');
      setDeleting(null);
      afterChange(res);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title="Holiday calendar"
        description="Company holidays are excluded from working days and marked on every calendar."
        actions={
          <>
            <Select
              value={String(year)}
              onValueChange={(v) => set({ year: v === String(thisYear) ? null : v })}
            >
              <SelectTrigger className="h-11 w-28" aria-label="Year">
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
            <Button className="h-11" onClick={() => setEditing('new')}>
              <Plus /> Add holiday
            </Button>
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <Tabs defaultValue="list">
            <CardHeader>
              <CardTitle className="text-base">{year} holidays</CardTitle>
              <CardDescription>
                {holidays.data
                  ? `${holidays.data.length} holiday${holidays.data.length === 1 ? '' : 's'}`
                  : ' '}
              </CardDescription>
              <CardAction>
                <TabsList className="h-11">
                  <TabsTrigger value="list" className="px-3">
                    <List className="size-4" aria-hidden /> List
                  </TabsTrigger>
                  <TabsTrigger value="calendar" className="px-3">
                    <CalendarDays className="size-4" aria-hidden /> Calendar
                  </TabsTrigger>
                </TabsList>
              </CardAction>
            </CardHeader>
            <CardContent>
              {holidays.isPending ? (
                <div className="space-y-2">
                  {Array.from({ length: 5 }, (_, i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))}
                </div>
              ) : holidays.isError ? (
                <EmptyState icon={CalendarDays} title="Could not load holidays" />
              ) : holidays.data.length === 0 ? (
                <EmptyState
                  icon={CalendarDays}
                  title={`No holidays for ${year} yet`}
                  description="Upload the full-year calendar or add holidays one by one."
                  action={
                    <Button className="h-11" onClick={() => setEditing('new')}>
                      <Plus /> Add holiday
                    </Button>
                  }
                />
              ) : (
                <>
                  <TabsContent value="list" className="mt-0">
                    <ul className="divide-y">
                      {holidays.data.map((h) => (
                        <li key={h.id} className="flex min-h-14 items-center gap-3 py-2">
                          <span className="flex w-12 shrink-0 flex-col items-center rounded-md bg-holiday-tint py-1 text-holiday-text">
                            <span className="text-[10px] font-semibold uppercase">
                              {format(toDate(h.date), 'MMM')}
                            </span>
                            <span className="text-lg leading-none font-semibold tabular">
                              {format(toDate(h.date), 'd')}
                            </span>
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-ink">{h.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {format(toDate(h.date), 'EEEE')}
                            </p>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-11"
                            aria-label={`Edit ${h.name}`}
                            onClick={() => setEditing(h)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-11"
                            aria-label={`Delete ${h.name}`}
                            onClick={() => setDeleting(h)}
                          >
                            <Trash2 />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </TabsContent>
                  <TabsContent value="calendar" className="mt-0">
                    <YearView year={year} holidays={holidays.data} />
                  </TabsContent>
                </>
              )}
            </CardContent>
          </Tabs>
        </Card>

        <div className="lg:col-span-2">
          <UploadCard year={year} onImported={afterChange} />
        </div>
      </div>

      <HolidayDialog
        key={editing === 'new' ? 'new' : (editing?.id ?? 'none')}
        holiday={editing}
        defaultYear={year}
        onClose={() => setEditing(null)}
        onSaved={afterChange}
      />

      <Dialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {deleting.name}?</DialogTitle>
              <DialogDescription>
                {fmtLong(deleting.date)} becomes a working day again. Pending requests covering it
                are recalculated.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" className="h-11" onClick={() => setDeleting(null)}>
                Keep
              </Button>
              <Button
                className="h-11"
                disabled={remove.isPending}
                onClick={() => remove.mutate(deleting)}
              >
                {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <ImpactDialog impact={impact} onClose={() => setImpact(null)} />
    </>
  );
}

function HolidayDialog({
  holiday,
  defaultYear,
  onClose,
  onSaved,
}: {
  holiday: Holiday | 'new' | null;
  defaultYear: number;
  onClose: () => void;
  onSaved: (r: HolidayMutationResult) => void;
}) {
  const existing = holiday && holiday !== 'new' ? holiday : null;
  const [date, setDate] = useState(existing?.date ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [touched, setTouched] = useState(false);
  const errors = {
    date: !date ? 'Choose a date' : undefined,
    name: !name.trim()
      ? 'Name is required'
      : name.trim().length > 100
        ? 'Keep it under 100 characters'
        : undefined,
  };

  const save = useMutation({
    mutationFn: async () => {
      const body = { date, name: name.trim() };
      return existing
        ? (await api.patch<HolidayMutationResult>(`/holidays/${existing.id}`, body)).data
        : (await api.post<HolidayMutationResult>('/holidays', body)).data;
    },
    onSuccess: (res) => {
      toast.success(existing ? 'Holiday updated' : 'Holiday added');
      onClose();
      onSaved(res);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open={holiday !== null} onOpenChange={(o) => !o && onClose()}>
      {holiday !== null && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{existing ? 'Edit holiday' : 'Add holiday'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Field id="h-date" label="Date" error={touched ? errors.date : undefined} required>
              <Input
                id="h-date"
                type="date"
                className="h-11"
                value={date}
                min={`${defaultYear - 1}-01-01`}
                onChange={(e) => setDate(e.target.value)}
                aria-invalid={touched && errors.date ? true : undefined}
              />
            </Field>
            <Field id="h-name" label="Name" error={touched ? errors.name : undefined} required>
              <Input
                id="h-name"
                className="h-11"
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Diwali"
                aria-invalid={touched && errors.name ? true : undefined}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              className="h-11"
              disabled={save.isPending}
              onClick={() => {
                setTouched(true);
                if (!errors.date && !errors.name) save.mutate();
              }}
            >
              {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function YearView({ year, holidays }: { year: number; holidays: Holiday[] }) {
  const settings = useSettings();
  const weekend = settings.data?.weekendDays ?? [0, 6];
  const byDate = new Map(holidays.map((h) => [h.date, h.name]));
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 12 }, (_, m) => {
        const first = new Date(year, m, 1);
        const count = new Date(year, m + 1, 0).getDate();
        const dates = Array.from({ length: count }, (_, d) =>
          format(new Date(year, m, d + 1), 'yyyy-MM-dd'),
        );
        return (
          <div key={m}>
            <p className="mb-1 text-sm font-semibold text-ink">{format(first, 'MMMM')}</p>
            <table className="w-full table-fixed text-center text-xs">
              <thead>
                <tr>
                  {WEEK_ORDER.map((w) => (
                    <th key={w} scope="col" className="py-0.5 font-medium text-muted-foreground">
                      <abbr title={WEEKDAYS_SHORT[w]} className="no-underline">
                        {WEEKDAYS_SHORT[w][0]}
                      </abbr>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {chunkWeeks(dates, WEEK_ORDER.indexOf(first.getDay())).map((week, i) => (
                  <tr key={i}>
                    {week.map((iso, j) => {
                      if (!iso) return <td key={j} />;
                      const name = byDate.get(iso);
                      const isWeekend = weekend.includes(toDate(iso).getDay());
                      return (
                        <td key={j} className="p-0.5">
                          <span
                            title={name}
                            className={cn(
                              'flex h-7 items-center justify-center rounded tabular',
                              name
                                ? 'bg-holiday font-semibold text-white'
                                : isWeekend
                                  ? 'bg-weekend text-weekend-text'
                                  : 'text-ink',
                            )}
                          >
                            {Number(iso.slice(8))}
                            {name && <span className="sr-only">, holiday: {name}</span>}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
