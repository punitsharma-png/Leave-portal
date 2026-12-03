import { fmtDays } from '../../common/format';
import { renderEmail, type RenderedEmail } from './layout';
import { firstName, link, range } from './parts';
import type { RenderContext } from './types';

const footer = (ctx: RenderContext) =>
  `Automatic message from ${ctx.brand}. You receive it because of your role in the leave process.`;

export interface CompOffSubmittedData {
  compOffId: string;
  employeeName: string;
  empCode: string;
  /** the day worked (ISO date) */
  workDate: string;
  /** days requested: 0.5 or 1 */
  days: number;
  reason: string;
  /** from the attendance record of that day; null when none, or the person never checked out */
  workedMinutes: number | null;
}

/** 510 -> "8h 30m" */
function hours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** To the approvers. Reply-To: the employee. Never carries a location. */
export function compOffSubmitted(data: CompOffSubmittedData, ctx: RenderContext): RenderedEmail {
  const date = range(data.workDate, data.workDate, ctx);
  return renderEmail(`Comp-off request: ${firstName(data.employeeName)}, ${date}`, {
    brand: ctx.brand,
    preheader: `${data.employeeName} asks for ${fmtDays(data.days)} of comp-off for work on ${date}.`,
    heading: `Comp-off request from ${data.employeeName}`,
    paragraphs: [
      `${data.employeeName} worked on ${date} and asks for ${fmtDays(data.days)} of comp-off. The request is waiting for a decision.`,
    ],
    details: [
      { label: 'Employee', value: `${data.employeeName} (${data.empCode})` },
      { label: 'Date worked', value: date },
      ...(data.workedMinutes === null
        ? []
        : [{ label: 'Hours worked', value: hours(data.workedMinutes) }]),
      { label: 'Days requested', value: fmtDays(data.days) },
      { label: 'Reason', value: data.reason },
    ],
    button: {
      label: 'Review request',
      url: link(ctx, `/approvals?section=comp-off&id=${encodeURIComponent(data.compOffId)}`),
    },
    footer: `${footer(ctx)} Reply to this email to write to ${data.employeeName}.`,
  });
}
