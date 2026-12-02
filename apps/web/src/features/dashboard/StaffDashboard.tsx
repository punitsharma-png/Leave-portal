'use client';

import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ChevronRight,
  Download,
  Home,
  Info,
  type LucideIcon,
  Plane,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useUser } from '@/auth/AuthProvider';
import { EmptyState, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { TeamCalendar } from '@/features/calendar/TeamCalendar';
import { PresenceTags } from '@/features/presence/people';
import { api } from '@/lib/api';
import { fmtLong, fmtShort, toDate } from '@/lib/dates';
import { companyMonth } from '@/lib/time';
import { cn } from '@/lib/utils';
import { hrefWith } from '@/lib/url';
import { format } from 'date-fns';
import { ActivityFeed } from './ActivityFeed';
import type { AttentionItem, DashboardLink, TodayCounts, WhosOut } from './staff-types';
import { TrendChart } from './TrendChart';

const get = async <T,>(url: string): Promise<T> => (await api.get<T>(url)).data;
export const linkHref = (l: DashboardLink): string => hrefWith(l.path, l.query);

/**
 * Staff dashboard (HR / Admin): no balance cards, no donut. Most actionable first:
 * today's counts, needs attention, who's out, the absence trend, recent activity, the calendar.
 */
export function StaffDashboard() {
  const user = useUser();
  const month = companyMonth();
  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Hello, ${user.name.split(' ')[0]}. Here is what needs you today.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="h-11">
              <a href="/api/reports/leave-summary?format=csv" download>
                <Download /> Leave CSV
              </a>
            </Button>
            <Button asChild variant="outline" className="h-11">
              <a href="/api/reports/leave-summary?format=xlsx" download>
                <Download /> Leave Excel
              </a>
            </Button>
            <Button asChild variant="outline" className="h-11">
              <a href={`/api/reports/attendance?month=${month}&format=xlsx`} download>
                <Download /> Attendance Excel
              </a>
            </Button>
          </div>
        }
      />
      <TodayCards />
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <NeedsAttention />
        <WhosOutCard />
      </div>
      <div className="mt-5">
        <TrendChart />
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-5">
        <div className="xl:col-span-2">
          <ActivityFeed />
        </div>
        <div className="xl:col-span-3">
          <TeamCalendar />
        </div>
      </div>
    </>
  );
}

function TodayCards() {
  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard', 'staff', 'today'],
    queryFn: () => get<TodayCounts>('/dashboard/staff/today'),
  });
  if (isPending) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  }
  if (isError || !data) {
    return (
      <Card>
        <EmptyState icon={Users} title="Could not load today's numbers" />
      </Card>
    );
  }
  const closed = data.status !== 'WORKING';
  return (
    <section aria-label="Today" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <CountCard
        label="Pending approvals"
        value={data.pendingApprovals}
        sub="waiting for you"
        icon={CalendarCheck2}
        href={linkHref(data.links.pendingApprovals)}
        prominent
      />
      <CountCard
        label="WFH today"
        value={data.wfhToday}
        sub={closed ? closedNote(data) : `of ${data.headcount} employees`}
        icon={Home}
        href={linkHref(data.links.wfhToday)}
      />
      <CountCard
        label="On leave today"
        value={data.onLeaveToday}
        sub={closed ? closedNote(data) : `of ${data.headcount} employees`}
        icon={Plane}
        href={linkHref(data.links.onLeaveToday)}
      />
      <CountCard
        label="In office today"
        value={data.inOfficeToday}
        sub={closed ? closedNote(data) : `of ${data.headcount} employees`}
        icon={Building2}
        href={linkHref(data.links.inOfficeToday)}
      />
    </section>
  );
}

const closedNote = (d: TodayCounts): string =>
  d.status === 'HOLIDAY' ? `Holiday: ${d.holiday ?? ''}` : 'Weekend';

function CountCard({
  label,
  value,
  sub,
  icon: Icon,
  href,
  prominent = false,
}: {
  label: string;
  value: number;
  sub: string;
  icon: LucideIcon;
  href: string;
  prominent?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'group block rounded-xl border p-4 shadow-card transition-colors focus-visible:ring-2',
        prominent
          ? 'border-primary bg-primary text-primary-foreground hover:bg-primary-hover'
          : 'bg-card hover:border-gray-300',
      )}
    >
      <span
        className={cn(
          'flex items-center justify-between text-sm',
          prominent ? 'text-white/90' : 'text-body',
        )}
      >
        <span className="flex items-center gap-1.5">
          <Icon className="size-4" aria-hidden /> {label}
        </span>
        <ChevronRight className="size-4 opacity-60 group-hover:opacity-100" aria-hidden />
      </span>
      <span className={cn('mt-1 block text-3xl font-semibold tabular', !prominent && 'text-ink')}>
        {value}
      </span>
      <span className={cn('text-xs', prominent ? 'text-white/85' : 'text-muted-foreground')}>
        {sub}
      </span>
    </Link>
  );
}

function NeedsAttention() {
  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard', 'staff', 'attention'],
    queryFn: () => get<AttentionItem[]>('/dashboard/staff/attention'),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Needs attention</CardTitle>
        <CardDescription>Most urgent first</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : isError || !data ? (
          <EmptyState icon={AlertTriangle} title="Could not load this list" />
        ) : data.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="Nothing needs attention"
            description="You are all caught up."
          />
        ) : (
          <ul className="divide-y" aria-label="Needs attention">
            {data.map((item, i) => {
              const Icon = item.severity === 'warning' ? AlertTriangle : Info;
              return (
                <li key={`${item.kind}-${i}`}>
                  <Link
                    href={linkHref(item.link)}
                    className="flex min-h-14 items-start gap-3 rounded-md px-1 py-2.5 hover:bg-muted"
                  >
                    <Icon
                      className={cn(
                        'mt-0.5 size-4 shrink-0',
                        item.severity === 'warning' ? 'text-pending' : 'text-wfh',
                      )}
                      aria-label={item.severity === 'warning' ? 'Warning' : 'Info'}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink">{item.title}</span>
                      <span className="block text-xs text-muted-foreground">{item.detail}</span>
                    </span>
                    <ChevronRight
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function WhosOutCard() {
  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard', 'staff', 'whos-out'],
    queryFn: () => get<WhosOut>('/dashboard/staff/whos-out'),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Who&apos;s out</CardTitle>
        <CardDescription>{data ? fmtLong(data.date) : ' '}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : isError || !data ? (
          <EmptyState icon={Users} title="Could not load who is out" />
        ) : (
          <>
            {data.status !== 'WORKING' ? (
              <p className="text-sm text-muted-foreground">
                {data.status === 'HOLIDAY' ? `Holiday: ${data.holiday ?? ''}` : 'Weekend'}: the
                office is closed today.
              </p>
            ) : data.onLeave.length + data.wfh.length === 0 ? (
              <p className="text-sm text-muted-foreground">Everyone is in office today.</p>
            ) : (
              <ul className="divide-y" aria-label="Away today">
                {[
                  ...data.onLeave.map((p) => ({ p, kind: 'onLeave' as const })),
                  ...data.wfh.map((p) => ({ p, kind: 'wfh' as const })),
                ].map(({ p, kind }) => (
                  <li
                    key={`${p.id}-${kind}`}
                    className="flex min-h-11 items-center justify-between gap-2 py-1.5"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink">{p.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {p.department ?? p.empCode}
                      </span>
                    </span>
                    <PresenceTags person={p} kind={kind} />
                  </li>
                ))}
              </ul>
            )}
            <div>
              <p className="mb-2 text-xs font-semibold text-muted-foreground uppercase">
                Next 7 days
              </p>
              <ol
                className="flex gap-1 overflow-x-auto pb-1"
                aria-label="People away in the next 7 days"
              >
                {data.next7.map((d) => {
                  const closed = d.status !== 'WORKING';
                  return (
                    <li key={d.date} className="min-w-11 flex-1">
                      <Link
                        href={linkHref(d.link)}
                        aria-label={`${fmtLong(d.date)}: ${closed ? (d.status === 'HOLIDAY' ? `holiday ${d.holiday ?? ''}` : 'weekend') : `${d.away} away (${d.onLeave} on leave, ${d.wfh} WFH)`}`}
                        className={cn(
                          'flex min-h-16 flex-col items-center justify-center rounded-md border text-center hover:border-gray-400',
                          d.status === 'WEEKEND' &&
                            'border-transparent bg-weekend text-weekend-text',
                          d.status === 'HOLIDAY' &&
                            'border-holiday/50 bg-holiday-tint text-holiday-text',
                        )}
                      >
                        <span className="text-[11px] uppercase">
                          {format(toDate(d.date), 'EEE')}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {fmtShort(d.date).split(' ')[0]}
                        </span>
                        <span className="text-base font-semibold tabular">
                          {closed ? '–' : d.away}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
