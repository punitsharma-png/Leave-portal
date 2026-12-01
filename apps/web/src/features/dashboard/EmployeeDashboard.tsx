'use client';

import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarPlus,
  CircleDollarSign,
  HeartPulse,
  Home,
  Plane,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useAuth, useUser } from '@/auth/AuthProvider';
import { EmptyState, PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { CheckInWidget } from '@/features/attendance/CheckInWidget';
import { TeamCalendar } from '@/features/calendar/TeamCalendar';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { cn, formatNumber } from '@/lib/utils';
import { BalanceDonut } from './BalanceDonut';
import { PresencePanel } from './PresencePanel';
import { type DashboardSummary, SERIES_COLORS } from './types';

const ICONS: Record<string, LucideIcon> = { Sick: HeartPulse, Casual: Plane };

/** The employee dashboard: balances, paid total, Unpaid taken, WFH this month, calendar, presence. */
export function EmployeeDashboard() {
  const user = useUser();
  const { can } = useAuth();
  const summary = useQuery({
    queryKey: qk.summary,
    queryFn: async () => (await api.get<DashboardSummary>('/dashboard/summary')).data,
  });
  const s = summary.data;

  return (
    <>
      <PageHeader
        title={`Hello, ${user.name.split(' ')[0]}`}
        description="Your balances, the team calendar and who is in today."
        actions={
          <div className="flex flex-wrap gap-2">
            {can('leave.apply') && (
              <Button asChild variant="outline" className="h-11">
                <Link href="/profile#balance-history">Balance ledger</Link>
              </Button>
            )}
            {can('leave.apply') && (
              <Button asChild className="h-11">
                <Link href="/apply">
                  <CalendarPlus /> Apply leave / WFH
                </Link>
              </Button>
            )}
          </div>
        }
      />

      <section
        aria-label="Summary"
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5"
      >
        {summary.isPending
          ? Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-[118px] rounded-xl" />
            ))
          : s && (
              <>
                {s.balances.map((b, i) => (
                  <KpiCard
                    key={b.leaveTypeId}
                    label={`${b.name} leave`}
                    icon={ICONS[b.name] ?? Plane}
                    accent={SERIES_COLORS[i] ?? '#9CA3AF'}
                    value={formatNumber(b.remaining)}
                    sub={`of ${formatNumber(b.allocated)} remaining`}
                    badge={
                      b.carriedForward > 0 ? (
                        <Badge
                          variant="outline"
                          className="border-approved/40 bg-approved-tint text-approved-text"
                        >
                          +{formatNumber(b.carriedForward)} carried forward
                        </Badge>
                      ) : undefined
                    }
                  />
                ))}
                <KpiCard
                  label="Total paid leave"
                  icon={Wallet}
                  accent="#111827"
                  value={formatNumber(s.paid.remaining)}
                  sub={`of ${formatNumber(s.paid.total)} remaining`}
                />
                {s.unpaidTaken.map((u) => (
                  <KpiCard
                    key={u.leaveTypeId}
                    label={`${u.name} leave taken`}
                    icon={CircleDollarSign}
                    accent="#6B7280"
                    value={formatNumber(u.days)}
                    sub={`days in ${s.year}`}
                  />
                ))}
                <WfhCard summary={s} />
              </>
            )}
      </section>
      {summary.isError && (
        <Card className="mt-3">
          <EmptyState
            icon={Plane}
            title="Could not load your balances"
            description="Please refresh the page."
          />
        </Card>
      )}

      {can('attendance.mark') && <CheckInWidget compact />}

      <div className="mt-5 grid gap-5 lg:grid-cols-5">
        <div className="lg:col-span-2">
          {s ? (
            <BalanceDonut balances={s.balances} year={s.year} />
          ) : (
            <Skeleton className="h-72 rounded-xl" />
          )}
        </div>
        <div className="lg:col-span-3">
          <PresencePanel />
        </div>
      </div>

      <div className="mt-5">
        <TeamCalendar />
      </div>
    </>
  );
}

function WfhCard({ summary }: { summary: DashboardSummary }) {
  const limit = summary.wfhMonthlyLimit;
  const used = summary.wfhThisMonth + summary.wfhPendingThisMonth;
  const atLimit = summary.wfhAtLimit;
  return (
    <KpiCard
      label="WFH this month"
      icon={Home}
      accent={atLimit ? '#D97706' : '#2563EB'}
      warn={atLimit}
      value={formatNumber(used)}
      sub={
        limit !== null
          ? `of ${limit}${summary.wfhPendingThisMonth > 0 ? ` (${formatNumber(summary.wfhPendingThisMonth)} pending)` : ''}`
          : summary.wfhPendingThisMonth > 0
            ? `${formatNumber(summary.wfhPendingThisMonth)} pending`
            : 'days'
      }
      note={
        atLimit ? (
          <span className="flex items-start gap-1 text-pending-text">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {summary.wfhLimitMode === 'BLOCK'
              ? 'Monthly limit reached'
              : 'Next WFH request will show a warning'}
          </span>
        ) : undefined
      }
    />
  );
}

function KpiCard({
  label,
  icon: Icon,
  accent,
  value,
  sub,
  badge,
  note,
  warn = false,
}: {
  label: string;
  icon: LucideIcon;
  accent: string;
  value: string;
  sub: string;
  badge?: ReactNode;
  note?: ReactNode;
  warn?: boolean;
}) {
  return (
    <Card
      className={cn(
        'relative gap-0 overflow-hidden py-4',
        warn && 'border-pending/50 bg-pending-tint/40',
      )}
    >
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: accent }} aria-hidden />
      <CardContent className="px-4">
        <p className="flex items-center gap-1.5 text-sm text-body">
          <Icon className="size-4" aria-hidden />
          {label}
        </p>
        <p className="mt-1 text-3xl font-semibold text-ink tabular">{value}</p>
        <p className="text-xs text-muted-foreground">{sub}</p>
        {badge && <div className="mt-2">{badge}</div>}
        {note && <p className="mt-2 text-xs">{note}</p>}
      </CardContent>
    </Card>
  );
}
