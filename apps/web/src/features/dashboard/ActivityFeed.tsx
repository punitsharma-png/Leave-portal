'use client';

import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNowStrict, parseISO } from 'date-fns';
import {
  Ban,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  History,
  type LucideIcon,
  RotateCcw,
  Send,
  Settings,
  ShieldCheck,
  Undo2,
  Wallet,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/page';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { fmtRange } from '@/lib/dates';
import { hrefWith } from '@/lib/url';
import type { ActivityItem } from './staff-types';

const VERBS: Record<string, { verb: string; icon: LucideIcon }> = {
  'request.submitted': { verb: 'submitted', icon: Send },
  'request.approved': { verb: 'approved', icon: CheckCircle2 },
  'request.rejected': { verb: 'rejected', icon: XCircle },
  'request.cancelled': { verb: 'cancelled', icon: Ban },
  'request.reversed': { verb: 'reversed', icon: Undo2 },
  'plan.submitted': { verb: 'submitted', icon: CalendarRange },
  'plan.approved': { verb: 'approved', icon: CheckCircle2 },
  'plan.auto_approved': { verb: 'approved', icon: CheckCircle2 },
  'plan.rejected': { verb: 'rejected', icon: XCircle },
  'plan.cancelled': { verb: 'cancelled', icon: Ban },
  'plan.auto_approval_skipped': { verb: 'could not auto-approve', icon: CalendarRange },
  'role.created': { verb: 'created role', icon: ShieldCheck },
  'role.updated': { verb: 'updated role', icon: ShieldCheck },
  'role.deleted': { verb: 'deleted role', icon: ShieldCheck },
  'user.role_changed': { verb: 'changed a role:', icon: ShieldCheck },
  'setting.updated': { verb: 'changed setting', icon: Settings },
  'settings.reset': { verb: 'reset', icon: RotateCcw },
  'holiday.imported': { verb: 'uploaded holidays for', icon: CalendarDays },
  'balance.adjusted': { verb: 'adjusted a balance by', icon: Wallet },
  'balances.rollover': { verb: 'ran the year-end rollover for', icon: History },
};

/** "Priya Sharma approved Sneha Reddy's Casual leave, 7 - 11 Dec 2026" */
export function describeActivity(a: ActivityItem): string {
  const v = VERBS[a.action]?.verb ?? a.action;
  if (a.request) {
    const r = a.request;
    const what = r.type === 'WFH' ? 'WFH' : `${r.leaveType ?? ''} leave`.trim();
    const half = r.isHalfDay ? ' (half day)' : '';
    const whose =
      a.action === 'request.submitted' || a.action === 'request.cancelled'
        ? `${what}${half}`
        : `${r.employee}'s ${what}${half}`;
    return `${actorName(a)} ${v} ${whose}, ${fmtRange(r.startDate, r.endDate)}`;
  }
  return `${actorName(a)} ${v}${a.subject ? ` ${a.subject}` : ''}`;
}

/** The system acts for automatic decisions (e.g. a planned leave nobody decided in time). */
function actorName(a: ActivityItem): string {
  return a.actor?.name ?? 'Automatic';
}

export function ActivityFeed() {
  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard', 'staff', 'activity'],
    queryFn: async () => (await api.get<ActivityItem[]>('/dashboard/staff/activity')).data,
  });
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-base">Recent activity</CardTitle>
        <CardDescription>Last 20 changes</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : isError || !data ? (
          <EmptyState icon={History} title="Could not load activity" />
        ) : data.length === 0 ? (
          <EmptyState icon={History} title="No activity yet" />
        ) : (
          <ol className="max-h-[520px] divide-y overflow-y-auto" aria-label="Recent activity">
            {data.map((a) => {
              const Icon = VERBS[a.action]?.icon ?? History;
              return (
                <li key={a.id}>
                  <Link
                    href={hrefWith(a.link.path, a.link.query)}
                    className="flex min-h-11 items-start gap-3 rounded-md px-1 py-2 hover:bg-muted"
                  >
                    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm break-words text-ink">
                        {describeActivity(a)}
                      </span>
                      <time dateTime={a.at} className="block text-xs text-muted-foreground">
                        {formatDistanceToNowStrict(parseISO(a.at))} ago
                      </time>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
