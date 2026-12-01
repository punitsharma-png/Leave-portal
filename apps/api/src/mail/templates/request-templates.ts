import { kindNoun } from '../../common/format';
import { renderEmail, type RenderedEmail } from './layout';
import {
  type Decider,
  firstName,
  link,
  range,
  requestDetails,
  requestKind,
  type RequestSummary,
  requestWarnings,
} from './parts';
import type { RenderContext } from './types';

const footer = (ctx: RenderContext) =>
  `Automatic message from ${ctx.brand}. You receive it because of your role in the leave process.`;

export interface RequestSubmittedData {
  request: RequestSummary;
}

/** To the approvers. Reply-To: the employee. */
export function requestSubmitted(data: RequestSubmittedData, ctx: RenderContext): RenderedEmail {
  const r = data.request;
  const noun = kindNoun(r.type) === 'WFH' ? 'WFH' : 'Leave';
  const dates = range(r.startDate, r.endDate, ctx);
  return renderEmail(`${noun} request: ${firstName(r.employeeName)}, ${requestKind(r)}, ${dates}`, {
    brand: ctx.brand,
    preheader: `${r.employeeName} asks for ${requestKind(r)}, ${dates}.`,
    heading: `New ${noun === 'WFH' ? 'WFH' : 'leave'} request from ${r.employeeName}`,
    paragraphs: [
      `${r.employeeName} has asked for ${requestKind(r)} and is waiting for a decision.`,
    ],
    callouts: requestWarnings(r).map((text) => ({ tone: 'warning' as const, text })),
    details: requestDetails(r, ctx),
    button: {
      label: 'Review the request',
      url: link(ctx, `/approvals?status=PENDING&id=${encodeURIComponent(r.requestId)}`),
    },
    footer: `${footer(ctx)} Reply to this email to write to ${r.employeeName}.`,
  });
}

export interface RequestDecidedData {
  request: RequestSummary;
  decider: Decider;
  comment: string | null;
}

/** To the requester. Reply-To: the approver. */
export function requestApproved(data: RequestDecidedData, ctx: RenderContext): RenderedEmail {
  const r = data.request;
  const dates = range(r.startDate, r.endDate, ctx);
  return renderEmail(`Approved: ${requestKind(r)}, ${dates}`, {
    brand: ctx.brand,
    preheader: `${data.decider.name} approved your ${requestKind(r)}.`,
    heading: `Your ${kindNoun(r.type) === 'WFH' ? 'WFH' : 'leave'} is approved`,
    paragraphs: [`${data.decider.name} approved your ${requestKind(r)} for ${dates}.`],
    details: requestDetails(r, ctx).filter((d) => d.label !== 'Employee'),
    quote: data.comment ? { label: `Comment from ${data.decider.name}`, text: data.comment } : null,
    button: { label: 'View my requests', url: link(ctx, '/apply') },
    footer: `${footer(ctx)} Reply to this email to write to ${data.decider.name}.`,
  });
}

/** To the requester, with the approver's comment. Reply-To: the approver. */
export function requestRejected(data: RequestDecidedData, ctx: RenderContext): RenderedEmail {
  const r = data.request;
  const dates = range(r.startDate, r.endDate, ctx);
  return renderEmail(`Not approved: ${requestKind(r)}, ${dates}`, {
    brand: ctx.brand,
    preheader: `${data.decider.name} did not approve your ${requestKind(r)}.`,
    heading: `Your ${kindNoun(r.type) === 'WFH' ? 'WFH' : 'leave'} request was not approved`,
    paragraphs: [
      `${data.decider.name} did not approve your ${requestKind(r)} for ${dates}.`,
      'Any leave balance held for it has been released.',
    ],
    details: requestDetails(r, ctx).filter((d) => d.label !== 'Employee'),
    quote: { label: `Comment from ${data.decider.name}`, text: data.comment ?? '(no comment)' },
    button: { label: 'View my requests', url: link(ctx, '/apply') },
    footer: `${footer(ctx)} Reply to this email to write to ${data.decider.name}.`,
  });
}
