import { fmtDays } from '../../common/format';
import { renderEmail, type RenderedEmail } from './layout';
import {
  autoApproveLine,
  type Decider,
  firstName,
  link,
  planDays,
  type PlanSummary,
  planTotals,
  planWarnings,
  range,
  SEGMENT_COLUMNS,
  segmentRows,
} from './parts';
import type { RenderContext } from './types';

const footer = (ctx: RenderContext) =>
  `Automatic message from ${ctx.brand}. You receive it because of your role in the leave process.`;

function totalsLine(p: PlanSummary): string {
  return planTotals(p)
    .map((t) => `${t.label} ${fmtDays(t.days)}`)
    .join(' · ');
}

export interface PlanSubmittedData {
  plan: PlanSummary;
}

/** To the approvers: segments, totals, warnings and the auto-approval date. Reply-To: employee. */
export function planSubmitted(data: PlanSubmittedData, ctx: RenderContext): RenderedEmail {
  const p = data.plan;
  const dates = range(p.startDate, p.endDate, ctx);
  const auto = autoApproveLine(p, ctx);
  return renderEmail(
    `Planned leave: ${firstName(p.employeeName)}, ${dates} (${fmtDays(planDays(p))})`,
    {
      brand: ctx.brand,
      preheader: `${p.employeeName} submitted a plan: ${totalsLine(p)}.`,
      heading: `Planned leave from ${p.employeeName}`,
      paragraphs: [
        `${p.employeeName} submitted a plan for ${dates}. It is decided as a whole: approve or reject all of it.`,
      ],
      callouts: [
        ...planWarnings(p).map((text) => ({ tone: 'warning' as const, text })),
        ...(auto ? [{ tone: 'info' as const, text: auto }] : []),
      ],
      details: [
        { label: 'Employee', value: p.employeeName },
        { label: 'Dates', value: dates },
        { label: 'Totals', value: totalsLine(p) },
        ...(p.reason ? [{ label: 'Reason', value: p.reason }] : []),
      ],
      table: { caption: 'Days in this plan', columns: SEGMENT_COLUMNS, rows: segmentRows(p) },
      button: {
        label: 'Review the plan',
        url: link(ctx, `/approvals?status=PENDING&type=PLAN&plan=${encodeURIComponent(p.planId)}`),
      },
      footer: `${footer(ctx)} Reply to this email to write to ${p.employeeName}.`,
    },
  );
}

export interface PlanApprovedData {
  plan: PlanSummary;
  /** null when it was approved automatically */
  decider: Decider | null;
  comment: string | null;
  /** the copy for approvers (FYI) of an automatic approval */
  forApprovers: boolean;
}

/** To the requester (and, when automatic, to the approvers as FYI). Reply-To: HR. */
export function planApproved(data: PlanApprovedData, ctx: RenderContext): RenderedEmail {
  const p = data.plan;
  const dates = range(p.startDate, p.endDate, ctx);
  const automatic = data.decider === null;
  const n = p.autoApproveWorkingDays;
  const why = `It was approved automatically because nobody decided it within ${n} working day${n === 1 ? '' : 's'}.`;
  const heading = data.forApprovers
    ? `${p.employeeName}'s planned leave was approved automatically`
    : 'Your planned leave is approved';
  const subject = data.forApprovers
    ? `Approved automatically: ${firstName(p.employeeName)}'s planned leave, ${dates}`
    : `Approved: your planned leave, ${dates}`;
  return renderEmail(subject, {
    brand: ctx.brand,
    preheader: automatic ? why : `${data.decider?.name ?? ''} approved your plan.`,
    heading,
    paragraphs: [
      data.forApprovers
        ? `The plan of ${p.employeeName} for ${dates} is now approved.`
        : automatic
          ? `Your plan for ${dates} is approved.`
          : `${data.decider?.name ?? 'An approver'} approved your plan for ${dates}.`,
      ...(automatic ? [why] : []),
    ],
    details: [
      ...(data.forApprovers ? [{ label: 'Employee', value: p.employeeName }] : []),
      { label: 'Dates', value: dates },
      { label: 'Totals', value: totalsLine(p) },
    ],
    table: { caption: 'Days in this plan', columns: SEGMENT_COLUMNS, rows: segmentRows(p) },
    quote:
      data.comment && data.decider
        ? { label: `Comment from ${data.decider.name}`, text: data.comment }
        : null,
    button: data.forApprovers
      ? {
          label: 'Open the plan',
          url: link(
            ctx,
            `/approvals?status=APPROVED&type=PLAN&plan=${encodeURIComponent(p.planId)}`,
          ),
        }
      : { label: 'View my plans', url: link(ctx, '/apply?tab=plan') },
    footer: footer(ctx),
  });
}

export interface PlanRejectedData {
  plan: PlanSummary;
  decider: Decider;
  comment: string;
}

/** To the requester, with the comment. Reply-To: the approver. */
export function planRejected(data: PlanRejectedData, ctx: RenderContext): RenderedEmail {
  const p = data.plan;
  const dates = range(p.startDate, p.endDate, ctx);
  return renderEmail(`Not approved: your planned leave, ${dates}`, {
    brand: ctx.brand,
    preheader: `${data.decider.name} did not approve your plan.`,
    heading: 'Your planned leave was not approved',
    paragraphs: [
      `${data.decider.name} did not approve your plan for ${dates}.`,
      'Any leave balance held for it has been released. You can submit a new plan.',
    ],
    details: [
      { label: 'Dates', value: dates },
      { label: 'Totals', value: totalsLine(p) },
    ],
    table: { caption: 'Days in this plan', columns: SEGMENT_COLUMNS, rows: segmentRows(p) },
    quote: { label: `Comment from ${data.decider.name}`, text: data.comment },
    button: { label: 'View my plans', url: link(ctx, '/apply?tab=plan') },
    footer: `${footer(ctx)} Reply to this email to write to ${data.decider.name}.`,
  });
}
