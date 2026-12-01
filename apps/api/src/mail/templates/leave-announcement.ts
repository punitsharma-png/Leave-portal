import type { HalfDaySession, RequestType } from '@prisma/client';
import { renderEmail, type RenderedEmail } from './layout';
import { firstName, link, range, segmentDates } from './parts';
import type { RenderContext } from './types';

/**
 * Company-wide announcement, sent as BCC batches (To = the sender). Privacy: the data type has no
 * reason field at all, and the leave type is shown only when `showLeaveType` is true.
 */
export interface AnnouncementItem {
  type: RequestType;
  leaveTypeName: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  startDate: string;
  endDate: string;
}

export interface LeaveAnnouncementData {
  employeeName: string;
  startDate: string;
  endDate: string;
  /** one item for a request, one per segment for a plan */
  items: AnnouncementItem[];
  showLeaveType: boolean;
}

function status(items: AnnouncementItem[]): 'on leave' | 'WFH' | 'away' {
  if (items.every((i) => i.type === 'WFH')) return 'WFH';
  if (items.every((i) => i.type === 'LEAVE')) return 'on leave';
  return 'away';
}

export function leaveAnnouncement(data: LeaveAnnouncementData, ctx: RenderContext): RenderedEmail {
  const dates = range(data.startDate, data.endDate, ctx);
  const what = status(data.items);
  const describe = (i: AnnouncementItem): string => {
    const base =
      i.type === 'WFH'
        ? 'Working from home'
        : data.showLeaveType && i.leaveTypeName
          ? `On ${i.leaveTypeName.toLowerCase()} leave`
          : 'On leave';
    if (!i.isHalfDay) return base;
    return `${base} (${i.halfDaySession === 'SECOND_HALF' ? 'second' : 'first'} half)`;
  };
  const subjectWhat = what === 'away' ? 'is away (leave and WFH)' : `is ${what}`;
  return renderEmail(`${firstName(data.employeeName)} ${subjectWhat}: ${dates}`, {
    brand: ctx.brand,
    preheader: `${data.employeeName} ${subjectWhat}, ${dates}.`,
    heading: `${data.employeeName} ${subjectWhat}`,
    paragraphs: [`For your planning: ${data.employeeName} ${subjectWhat} on ${dates}.`],
    table:
      data.items.length > 1
        ? {
            caption: 'Days',
            columns: ['Dates', 'Status'],
            rows: data.items.map((i) => [segmentDates(i), describe(i)]),
          }
        : null,
    details:
      data.items.length === 1 && data.items[0]
        ? [
            { label: 'Dates', value: dates },
            { label: 'Status', value: describe(data.items[0]) },
          ]
        : undefined,
    button: { label: "See who's in today", url: link(ctx, '/presence') },
    footer: `Automatic announcement from ${ctx.brand} to everyone in the company.`,
  });
}
