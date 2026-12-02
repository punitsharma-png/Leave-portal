'use client';

import { useQuery } from '@tanstack/react-query';
import { addMonths, startOfMonth } from 'date-fns';
import { CalendarDays } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { api } from '@/lib/api';
import { fmtRange, toDate, toIso } from '@/lib/dates';
import { qk } from '@/lib/queries';
import { companyDay } from '@/lib/time';
import type { Holiday } from '@/lib/types';
import { cn } from '@/lib/utils';

function useHolidays(year: number) {
  const { data } = useQuery({
    queryKey: qk.holidays(year),
    queryFn: async () => (await api.get<Holiday[]>(`/holidays?year=${year}`)).data,
    staleTime: 5 * 60_000,
  });
  return data ?? [];
}

/**
 * Date range picker (shadcn Calendar in a Popover). Weekends (per the weekendDays setting) and
 * company holidays cannot be picked; a range may span them and they are not counted. Past dates
 * are allowed. In single mode (half day) one click picks the date.
 */
export function DateRangePicker({
  id,
  start,
  end,
  single,
  weekendDays,
  invalid,
  describedBy,
  onChange,
}: {
  id: string;
  start: string;
  end: string;
  single: boolean;
  weekendDays: number[];
  invalid?: boolean;
  describedBy?: string;
  onChange: (start: string, end: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const compact = useMediaQuery('(max-width: 639px)');
  const [month, setMonth] = useState(() => startOfMonth(toDate(start || companyDay())));
  const thisYear = useHolidays(month.getFullYear());
  const nextYear = useHolidays(addMonths(month, 1).getFullYear());
  const holidays = useMemo(
    () => new Map([...thisYear, ...nextYear].map((h) => [h.date, h.name])),
    [thisYear, nextYear],
  );

  const disabled = (date: Date) => weekendDays.includes(date.getDay()) || holidays.has(toIso(date));
  const holidayDates = [...holidays.keys()].map(toDate);
  const label = start ? fmtRange(start, end || start) : 'Select dates';
  const common = {
    month,
    onMonthChange: setMonth,
    disabled,
    weekStartsOn: 1 as const,
    modifiers: { holiday: holidayDates },
    modifiersClassNames: {
      holiday: '[&>button]:bg-holiday-tint [&>button]:text-holiday-text [&>button]:line-through',
    },
    className: '[--cell-size:--spacing(11)]',
  };

  const trigger = (
    <Button
      id={id}
      type="button"
      variant="outline"
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={compact ? () => setOpen(true) : undefined}
      className={cn('h-11 w-full justify-start font-normal', !start && 'text-muted-foreground')}
    >
      <CalendarDays aria-hidden />
      {label}
    </Button>
  );

  const calendar = single ? (
    <Calendar
      {...common}
      mode="single"
      selected={start ? toDate(start) : undefined}
      onSelect={(date: Date | undefined) => {
        if (!date) return;
        const iso = toIso(date);
        onChange(iso, iso);
        setOpen(false);
      }}
    />
  ) : (
    <Calendar
      {...common}
      mode="range"
      selected={start ? { from: toDate(start), to: end ? toDate(end) : toDate(start) } : undefined}
      onSelect={(range: DateRange | undefined) => {
        if (!range?.from) return;
        const from = toIso(range.from);
        const to = range.to ? toIso(range.to) : from;
        onChange(from, to);
        if (range.to && to !== from) setOpen(false);
      }}
    />
  );

  // `w-0 min-w-full`: the note never makes the popover wider than the calendar, it wraps.
  const note =
    holidays.size > 0 ? (
      <p className="w-0 min-w-full border-t px-3 py-2 text-xs text-muted-foreground">
        <span className="mr-1 inline-block size-2.5 rounded-sm bg-holiday" aria-hidden />
        Holidays and weekends are not counted and cannot be picked.
      </p>
    ) : null;

  // A phone screen is too small for a popover (it ran off the top and the right edge): there the
  // calendar opens as a bottom sheet instead.
  if (compact) {
    return (
      <>
        {trigger}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-xl pb-6">
            <SheetHeader>
              <SheetTitle>{single ? 'Pick a date' : 'Pick the dates'}</SheetTitle>
              <SheetDescription className="sr-only">
                Weekends and company holidays cannot be picked.
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col items-center">
              {calendar}
              {note}
            </div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start" collisionPadding={8}>
        {calendar}
        {note}
      </PopoverContent>
    </Popover>
  );
}
