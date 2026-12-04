'use client';

import { addMonths, format } from 'date-fns';
import {
  CalendarCheck,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  Home,
  PartyPopper,
  Plane,
  RefreshCw,
  Timer,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { api, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useCanHover } from '@/hooks/use-media-query';
import { chunkWeeks, fmtLong, sessionLabel, toDate, WEEKDAYS_SHORT } from '@/lib/dates';
import { useAttendanceCalendar, useCalendar } from '@/lib/queries';
import { companyMonth, formatTime } from '@/lib/time';
import type {
  AttendanceCalendarDay,
  AttendanceMark,
  CalendarDay,
  CalendarEntry,
} from '@/lib/types';
import { cn } from '@/lib/utils';

/** Monday-first week. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/**
 * Month grid shared by the dashboards and the apply page (Tailwind + shadcn pieces).
 *  - weekends: grey, not clickable, skipped by keyboard navigation
 *  - holidays: orange, name on hover / tap
 *  - my approved leave (rose) / WFH (blue); half days as a split cell with AM/PM
 *  - hover (HoverCard, desktop) or tap / Enter (Popover, touch and keyboard) shows who is away,
 *    following the server's visibility rules (hidden dates say so instead of listing names)
 */
export function TeamCalendar({ title = 'Company calendar' }: { title?: string }) {
  const [month, setMonth] = useState(() => companyMonth());
  const { data, isPending, isError, refetch } = useCalendar(month);
  // My own attendance marks, only for people who check in. Nobody sees a colleague's.
  const { can } = useAuth();
  const showAttendance = can('attendance.mark');
  const attendance = useAttendanceCalendar(month, showAttendance);
  const marks = useMemo(() => {
    const map = new Map<string, AttendanceCalendarDay>();
    // only well-formed marks of THIS month
    for (const d of attendance.data?.month === month ? attendance.data.days : [])
      if (d.state in MARKS) map.set(d.date, d);
    return map;
  }, [attendance.data, month]);
  const monthDate = toDate(`${month}-01`);

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5 [.border-b]:pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {/* Two groups that wrap onto a second line on narrow screens, so no control ever
            leaves the card (and the page never gets wider than the screen). */}
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Previous month"
              onClick={() => setMonth(format(addMonths(monthDate, -1), 'yyyy-MM'))}
            >
              <ChevronLeft />
            </Button>
            <p
              className="min-w-28 text-center text-sm font-semibold whitespace-nowrap text-ink tabular sm:min-w-32"
              aria-live="polite"
            >
              {format(monthDate, 'MMMM yyyy')}
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Next month"
              onClick={() => setMonth(format(addMonths(monthDate, 1), 'yyyy-MM'))}
            >
              <ChevronRight />
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-11"
              onClick={() => setMonth(companyMonth())}
            >
              Today
            </Button>
            <IcalButton />
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-2 sm:p-4">
        {isPending ? (
          <Skeleton className="h-[340px] w-full" />
        ) : isError || !data ? (
          <div className="py-10 text-center text-sm">
            Could not load the calendar.{' '}
            <Button variant="link" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <MonthGrid
            key={data.month}
            days={data.days}
            hiddenNotice={data.hiddenNotice}
            marks={marks}
            label={format(monthDate, 'MMMM yyyy')}
          />
        )}
      </CardContent>
      <Legend showAttendance={showAttendance} />
    </Card>
  );
}

function IcalButton() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (rotate = false) => {
    setBusy(true);
    try {
      const res = rotate
        ? (await api.post<{ path: string }>('/calendar/ical-token/rotate', {})).data
        : (await api.get<{ path: string }>('/calendar/ical-url')).data;
      const full =
        typeof window !== 'undefined' ? `${window.location.origin}${res.path}` : res.path;
      setUrl(full);
      if (rotate) toast.success('Calendar link rotated');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && !url) void load(false);
      }}
    >
      {/* Icon-only on phones (the name stays in aria-label, the tooltip explains it); the full
          label from the sm breakpoint up, exactly as before. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-11 w-11 has-[>svg]:px-0 sm:w-auto sm:has-[>svg]:px-2.5"
              aria-label="Sync (.ics)"
            >
              <CalendarPlus className="size-4" aria-hidden />
              <span className="hidden sm:inline">Sync (.ics)</span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent className="sm:hidden">Sync calendar (.ics)</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] space-y-3">
        <p className="text-sm font-medium text-ink">Calendar subscription (.ics)</p>
        <p className="text-xs text-muted-foreground">
          Subscribe in Google Calendar or Outlook to view holidays and approved leave.
        </p>
        <input
          type="text"
          readOnly
          value={busy ? 'Loading...' : (url ?? '')}
          aria-label="iCal subscription URL"
          className="h-9 w-full rounded-md border bg-muted/40 px-2 text-xs text-ink"
        />
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={!url || busy}
            onClick={() => {
              if (!url) return;
              void navigator.clipboard?.writeText(url);
              toast.success('Copied calendar URL');
            }}
          >
            <Copy className="size-3.5" /> Copy URL
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void load(true)}
            title="Regenerate URL"
          >
            <RefreshCw className="size-3.5" /> Rotate
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MonthGrid({
  days,
  label,
  hiddenNotice,
  marks,
}: {
  days: CalendarDay[];
  label: string;
  hiddenNotice: string;
  marks: Map<string, AttendanceCalendarDay>;
}) {
  const canHover = useCanHover();
  const focusable = useMemo(() => days.filter((d) => !d.isWeekend).map((d) => d.date), [days]);
  const initial = days.find((d) => d.isToday && !d.isWeekend)?.date ?? focusable[0] ?? null;
  const [active, setActive] = useState<string | null>(initial);
  const [open, setOpen] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const leading = days.length > 0 ? WEEK_ORDER.indexOf(days[0].weekday) : 0;

  const focusDate = (date: string | undefined) => {
    if (!date) return;
    setActive(date);
    refs.current.get(date)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const index = focusable.indexOf(date);
    const byOffset = (n: number) => {
      const target = toDate(date);
      target.setDate(target.getDate() + n);
      const iso = format(target, 'yyyy-MM-dd');
      return focusable.includes(iso) ? iso : undefined;
    };
    const moves: Record<string, string | undefined> = {
      ArrowLeft: focusable[index - 1],
      ArrowRight: focusable[index + 1],
      ArrowUp: byOffset(-7),
      ArrowDown: byOffset(7),
      Home: focusable[0],
      End: focusable[focusable.length - 1],
    };
    if (event.key in moves) {
      event.preventDefault();
      focusDate(moves[event.key]);
    } else if (event.key === 'Escape') {
      setOpen(null);
    }
  };

  return (
    <div role="grid" aria-label={label} className="select-none">
      <div role="row" className="grid grid-cols-7 gap-1 pb-1">
        {WEEK_ORDER.map((w) => (
          <div
            key={w}
            role="columnheader"
            className="py-1 text-center text-xs font-medium text-muted-foreground uppercase"
          >
            <span aria-hidden>{WEEKDAYS_SHORT[w].slice(0, 2)}</span>
            <span className="sr-only">{WEEKDAYS_SHORT[w]}</span>
          </div>
        ))}
      </div>
      {chunkWeeks(days, leading).map((week, w) => (
        <div key={w} role="row" className="mt-1 grid grid-cols-7 gap-1">
          {week.map((day, i) =>
            day === null ? (
              <div key={`blank-${w}-${i}`} role="gridcell" aria-hidden />
            ) : day.isWeekend ? (
              <div
                key={day.date}
                role="gridcell"
                aria-disabled="true"
                aria-label={`${fmtLong(day.date)}, weekend`}
                title="Weekend"
                className="flex h-12 flex-col rounded-md bg-weekend p-1 text-xs text-weekend-text sm:h-20 sm:p-1.5"
              >
                <span className="tabular">{Number(day.date.slice(8))}</span>
              </div>
            ) : (
              <div key={day.date} role="gridcell">
                <DayDetailsTrigger
                  canHover={canHover}
                  open={open === day.date}
                  onOpenChange={(o) => setOpen(o ? day.date : null)}
                  details={
                    <DayDetails day={day} hiddenNotice={hiddenNotice} mark={marks.get(day.date)} />
                  }
                >
                  <button
                    ref={(el) => {
                      if (el) refs.current.set(day.date, el);
                      else refs.current.delete(day.date);
                    }}
                    type="button"
                    tabIndex={active === day.date ? 0 : -1}
                    onFocus={() => setActive(day.date)}
                    onKeyDown={(e) => onKeyDown(e, day.date)}
                    onClick={() => setOpen((o) => (o === day.date ? null : day.date))}
                    aria-label={dayLabel(day, marks.get(day.date))}
                    aria-expanded={open === day.date}
                    className={cn('w-full', dayClasses(day, marks.get(day.date)))}
                  >
                    <DayContent day={day} mark={marks.get(day.date)} />
                  </button>
                </DayDetailsTrigger>
              </div>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

/** HoverCard with a mouse (opens on hover, also on click / Enter); Popover on touch screens. */
function DayDetailsTrigger({
  canHover,
  open,
  onOpenChange,
  details,
  children,
}: {
  canHover: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  details: ReactNode;
  children: ReactNode;
}) {
  const content = 'w-72 max-w-[calc(100vw-24px)] p-3 text-sm';
  if (canHover) {
    return (
      <HoverCard open={open} onOpenChange={onOpenChange} openDelay={150} closeDelay={150}>
        <HoverCardTrigger asChild>{children}</HoverCardTrigger>
        <HoverCardContent side="top" collisionPadding={12} className={content}>
          {details}
        </HoverCardContent>
      </HoverCard>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side="top"
        collisionPadding={12}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className={content}
      >
        {details}
      </PopoverContent>
    </Popover>
  );
}

function mine(day: CalendarDay): CalendarEntry | undefined {
  return day.entries.find((e) => e.isMine);
}

function dayClasses(day: CalendarDay, mark?: AttendanceCalendarDay): string {
  const base =
    'relative flex h-12 w-full min-w-0 flex-col items-start rounded-md border p-1 text-left text-xs transition-colors hover:border-gray-400 sm:h-20 sm:p-1.5';
  const today = day.isToday ? 'ring-2 ring-primary ring-offset-1' : '';
  if (day.holiday) return cn(base, today, 'border-holiday/50 bg-holiday-tint text-holiday-text');
  const my = mine(day);
  if (my?.isHalfDay) {
    return cn(
      base,
      today,
      my.type === 'LEAVE' ? 'split-leave border-leave/40' : 'split-wfh border-wfh/40',
      'text-ink',
    );
  }
  if (my?.type === 'LEAVE') return cn(base, today, 'border-leave/40 bg-leave-tint text-leave-text');
  if (my?.type === 'WFH') return cn(base, today, 'border-wfh/40 bg-wfh-tint text-wfh-text');
  // Attendance colours only an ordinary day; holidays and my leave / WFH keep their own colour
  // and show the attendance icon beside it.
  return cn(base, today, mark ? MARKS[mark.state].cell : 'border-border bg-white text-ink');
}

const MARKS: Record<AttendanceMark, { label: string; cell: string; icon: typeof X; tone: string }> =
  {
    COMPLETE: {
      label: 'Present (checked in and out)',
      cell: 'border-approved/50 bg-approved-tint text-approved-text',
      icon: CalendarCheck,
      tone: 'text-approved-text',
    },
    IN_PROGRESS: {
      label: 'Checked in, not checked out',
      cell: 'border-pending bg-white text-ink',
      icon: Timer,
      tone: 'text-pending-text',
    },
    MISSING_CHECKOUT: {
      label: 'Missing check-out',
      cell: 'border-pending/50 bg-pending-tint text-pending-text',
      icon: TriangleAlert,
      tone: 'text-pending-text',
    },
    ABSENT: {
      label: 'Absent',
      cell: 'border-leave/40 bg-white text-ink',
      icon: X,
      tone: 'text-leave-text',
    },
  };

/** The tooltip text of a mark (the words people read and screen readers announce). */
function markText(mark: AttendanceCalendarDay): string {
  if (mark.state === 'IN_PROGRESS' && mark.checkInAt)
    return `Checked in at ${formatTime(mark.checkInAt)} · not checked out yet`;
  if (mark.state === 'MISSING_CHECKOUT') return 'Check-out missing';
  return MARKS[mark.state].label;
}

function DayContent({ day, mark }: { day: CalendarDay; mark?: AttendanceCalendarDay }) {
  const my = mine(day);
  const others = day.entries.filter((e) => !e.isMine).length;
  return (
    <>
      <span className={cn('font-medium tabular', day.isToday && 'text-primary')}>
        {Number(day.date.slice(8))}
      </span>
      {day.holiday && (
        <span className="mt-auto hidden w-full truncate text-[11px] font-medium sm:block">
          {day.holiday.name}
        </span>
      )}
      {day.holiday && (
        <PartyPopper className="absolute top-1 right-1 size-3.5 sm:hidden" aria-hidden />
      )}
      {my && (
        <span className="absolute top-1 right-1 flex items-center gap-0.5">
          {my.isHalfDay && (
            <span className="text-[10px] font-semibold">{sessionLabel(my.halfDaySession)}</span>
          )}
          {my.type === 'LEAVE' ? (
            <Plane className="size-3.5" aria-hidden />
          ) : (
            <Home className="size-3.5" aria-hidden />
          )}
        </span>
      )}
      {mark &&
        (() => {
          const Icon = MARKS[mark.state].icon;
          return (
            <span
              title={markText(mark)}
              data-attendance={mark.state}
              className={cn('absolute right-1 bottom-1', MARKS[mark.state].tone)}
            >
              <Icon className="size-3.5" aria-hidden />
            </span>
          );
        })()}
      {others > 0 && (
        <span className="mt-auto inline-flex items-center gap-0.5 rounded-full bg-gray-900/5 px-1 text-[10px] font-medium text-body">
          <Users className="size-3" aria-hidden />
          {others}
        </span>
      )}
    </>
  );
}

function dayLabel(day: CalendarDay, mark?: AttendanceCalendarDay): string {
  const parts = [fmtLong(day.date)];
  if (day.isToday) parts.push('today');
  if (day.holiday) parts.push(`holiday: ${day.holiday.name}`);
  const my = mine(day);
  if (my) {
    const what = my.type === 'LEAVE' ? `${my.leaveType ?? ''} leave`.trim() : 'WFH';
    parts.push(`you: ${what}${my.isHalfDay ? ` (${sessionLabel(my.halfDaySession)})` : ''}`);
  }
  if (mark) parts.push(`attendance: ${markText(mark)}`);
  const others = day.entries.filter((e) => !e.isMine).length;
  if (others > 0) parts.push(`${others} other ${others === 1 ? 'person' : 'people'} away`);
  return parts.join(', ');
}

function DayDetails({
  day,
  hiddenNotice,
  mark,
}: {
  day: CalendarDay;
  hiddenNotice: string;
  mark?: AttendanceCalendarDay;
}) {
  const leave = day.entries.filter((e) => e.type === 'LEAVE');
  const wfh = day.entries.filter((e) => e.type === 'WFH');
  return (
    <div className="space-y-2">
      <p className="font-semibold text-ink">{fmtLong(day.date)}</p>
      {mark && (
        <p className={cn('flex items-center gap-1.5', MARKS[mark.state].tone)}>
          {(() => {
            const Icon = MARKS[mark.state].icon;
            return <Icon className="size-4" aria-hidden />;
          })()}
          {markText(mark)}
        </p>
      )}
      {day.holiday ? (
        <p className="flex items-center gap-1.5 text-holiday-text">
          <PartyPopper className="size-4" aria-hidden /> Holiday: {day.holiday.name}
        </p>
      ) : (
        <>
          <PeopleList title="On leave" icon="leave" entries={leave} />
          <PeopleList title="Working from home" icon="wfh" entries={wfh} />
          {day.othersHidden ? (
            <p className="flex items-start gap-1.5 text-muted-foreground">
              <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden /> {hiddenNotice}
            </p>
          ) : (
            leave.length === 0 &&
            wfh.length === 0 && <p className="text-muted-foreground">Everyone is in office.</p>
          )}
        </>
      )}
    </div>
  );
}

function PeopleList({
  title,
  icon,
  entries,
}: {
  title: string;
  icon: 'leave' | 'wfh';
  entries: CalendarEntry[];
}) {
  if (entries.length === 0) return null;
  const Icon = icon === 'leave' ? Plane : Home;
  return (
    <div>
      <p
        className={cn(
          'mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase',
          icon === 'leave' ? 'text-leave-text' : 'text-wfh-text',
        )}
      >
        <Icon className="size-3.5" aria-hidden /> {title} ({entries.length})
      </p>
      <ul className="space-y-0.5">
        {entries.map((e) => (
          <li key={e.requestId} className="flex items-center justify-between gap-2">
            <span className="truncate text-ink">
              {e.user.name}
              {e.isMine && <span className="text-muted-foreground"> (you)</span>}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {e.leaveType ?? ''}
              {e.isHalfDay ? ` ${sessionLabel(e.halfDaySession)}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Legend({ showAttendance }: { showAttendance: boolean }) {
  const items = [
    { label: 'Weekend', swatch: 'bg-weekend' },
    { label: 'Holiday', swatch: 'bg-holiday-tint border-holiday/60', icon: PartyPopper },
    { label: 'My leave', swatch: 'bg-leave-tint border-leave/50', icon: Plane },
    { label: 'My WFH', swatch: 'bg-wfh-tint border-wfh/50', icon: Home },
    { label: 'Half day (AM/PM)', swatch: 'split-leave border-leave/50' },
    { label: 'Others away', swatch: 'bg-white', icon: Users },
    { label: 'Today', swatch: 'bg-white ring-2 ring-primary' },
    ...(showAttendance
      ? (Object.keys(MARKS) as AttendanceMark[]).map((state) => ({
          label: MARKS[state].label,
          swatch: MARKS[state].cell,
          icon: MARKS[state].icon,
        }))
      : []),
  ];
  return (
    <ul
      className="flex flex-wrap gap-x-4 gap-y-2 border-t px-4 py-3 text-xs text-body sm:px-5"
      aria-label="Calendar legend"
    >
      {items.map(({ label, swatch, icon: Icon }) => (
        <li key={label} className="flex items-center gap-1.5">
          <span
            className={cn('flex size-4 items-center justify-center rounded border', swatch)}
            aria-hidden
          >
            {Icon && <Icon className="size-2.5" />}
          </span>
          {label}
        </li>
      ))}
    </ul>
  );
}
