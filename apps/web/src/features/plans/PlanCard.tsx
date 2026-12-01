'use client';

import { AlertTriangle, Bot, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { StatusBadge, WarningTag } from '@/components/status';
import { useSettings } from '@/lib/queries';
import { fmtRange } from '@/lib/dates';
import type { PlanView } from '@/lib/types';
import { cn, days } from '@/lib/utils';
import { countdown, fmtDateTime, segmentDates, segmentKind, totalsLine } from './format';

/** Segment timeline: one row per segment, coloured by type, with its status. */
export function SegmentTimeline({ plan }: { plan: PlanView }) {
  return (
    <ol className="space-y-1" aria-label="Segments">
      {plan.segments.map((s) => (
        <li key={s.id} className="flex items-center gap-2 text-sm">
          <span
            className={cn(
              'h-8 w-1.5 shrink-0 rounded-full',
              s.type === 'WFH' ? 'bg-wfh' : 'bg-leave',
            )}
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="font-medium text-ink tabular">{segmentDates(s)}</span>{' '}
            <span className="text-body">· {segmentKind(s)}</span>{' '}
            <span className="text-muted-foreground">· {days(s.totalDays)}</span>
          </span>
          {(s.exceedsWfhLimit || s.overBalance) && (
            <AlertTriangle className="size-4 shrink-0 text-pending" aria-label="Has a warning" />
          )}
        </li>
      ))}
    </ol>
  );
}

/** The auto-approval line for a pending plan (countdown, or why it was skipped). */
export function AutoApprovalLine({ plan }: { plan: PlanView }) {
  const settings = useSettings();
  // Follows the setting: with auto-approval switched off nothing is approved automatically, so
  // no countdown is promised (even for a plan that was submitted while it was on).
  const autoOn = settings.data?.plannedLeaveAutoApproveEnabled ?? true;
  if (plan.status !== 'PENDING') {
    return plan.autoApproved ? (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Bot className="size-4" aria-hidden /> Approved automatically (not decided in time)
      </p>
    ) : null;
  }
  if (plan.autoApproveSkippedReason) {
    return (
      <p className="flex items-start gap-1.5 rounded-md bg-pending-tint px-2.5 py-2 text-sm text-pending-text">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <strong>Auto-approval skipped.</strong> {plan.autoApproveSkippedReason}
        </span>
      </p>
    );
  }
  if (!plan.autoApproveAt || !autoOn) return null;
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <Clock className="size-4 shrink-0" aria-hidden />
      Approves automatically {countdown(plan.autoApproveAt)} ({fmtDateTime(plan.autoApproveAt)})
    </p>
  );
}

/** Body shared by "My plans" and the Approvals card. */
export function PlanDetails({ plan, header }: { plan: PlanView; header?: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {header}
          <p className="font-medium text-ink tabular">
            {fmtRange(plan.startDate, plan.endDate)}{' '}
            <span className="font-normal text-muted-foreground">· {totalsLine(plan.totals)}</span>
          </p>
        </div>
        <StatusBadge status={plan.status} />
      </div>
      <SegmentTimeline plan={plan} />
      {plan.reason && <p className="text-sm text-body">{plan.reason}</p>}
      {(plan.warnings.exceedsWfhLimit || plan.warnings.overBalance) && (
        <div className="flex flex-wrap gap-1">
          {plan.warnings.overBalance && <WarningTag>Over balance</WarningTag>}
          {plan.warnings.exceedsWfhLimit && <WarningTag>Over the monthly WFH limit</WarningTag>}
        </div>
      )}
      <AutoApprovalLine plan={plan} />
      {plan.decisionNote && plan.status !== 'PENDING' && (
        <p className="text-sm text-muted-foreground">
          {plan.decidedBy ? `${plan.decidedBy.name}: ` : ''}“{plan.decisionNote}”
        </p>
      )}
    </div>
  );
}
