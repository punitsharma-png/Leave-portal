/** Fixed sample data for every template: the dev preview and the snapshot tests use it. */
import type { RenderedEmail } from './layout';
import { renderTemplate, type TemplateDataMap, type TemplateName } from './index';
import type { PlanSummary, RequestSummary } from './parts';
import type { RenderContext } from './types';

export const SAMPLE_CONTEXT: RenderContext = {
  brand: 'LeaveApp',
  appBaseUrl: 'https://leave.example.com',
  transport: 'console',
  timeZone: 'Asia/Kolkata',
  today: '2026-11-30',
};

const request: RequestSummary = {
  requestId: '11111111-1111-4111-8111-111111111111',
  employeeName: 'Puneet Arora',
  type: 'LEAVE',
  leaveTypeName: 'Casual',
  isHalfDay: false,
  halfDaySession: null,
  startDate: '2026-12-10',
  endDate: '2026-12-11',
  totalDays: 2,
  reason: "Sister's wedding",
  overBalance: false,
  exceedsWfhLimit: false,
};

const plan: PlanSummary = {
  planId: '22222222-2222-4222-8222-222222222222',
  employeeName: 'Puneet Arora',
  startDate: '2026-12-07',
  endDate: '2026-12-11',
  reason: 'Family visit',
  segments: [
    {
      type: 'LEAVE',
      leaveTypeName: 'Casual',
      isHalfDay: false,
      halfDaySession: null,
      startDate: '2026-12-07',
      endDate: '2026-12-08',
      days: 2,
      overBalance: false,
      exceedsWfhLimit: false,
    },
    {
      type: 'WFH',
      leaveTypeName: null,
      isHalfDay: false,
      halfDaySession: null,
      startDate: '2026-12-09',
      endDate: '2026-12-10',
      days: 2,
      overBalance: false,
      exceedsWfhLimit: true,
    },
    {
      type: 'LEAVE',
      leaveTypeName: 'Casual',
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
      startDate: '2026-12-11',
      endDate: '2026-12-11',
      days: 0.5,
      overBalance: false,
      exceedsWfhLimit: false,
    },
  ],
  autoApproveAt: '2026-12-02T05:00:00.000Z',
  autoApproveWorkingDays: 2,
};

const hr = { name: 'Priya Sharma', roleName: 'HR' };

export const SAMPLES: { [K in TemplateName]: TemplateDataMap[K] } = {
  'request-submitted': { request },
  'request-approved': { request, decider: hr, comment: 'Enjoy the wedding!' },
  'request-rejected': { request, decider: hr, comment: 'Quarter-end close that week, sorry.' },
  'compoff-submitted': {
    compOffId: '33333333-3333-4333-8333-333333333333',
    employeeName: 'Puneet Arora',
    empCode: 'EMP012',
    workDate: '2026-12-06',
    days: 1,
    reason: 'Production release support over the weekend.',
    workedMinutes: 510,
  },
  'compoff-approved': {
    compOffId: '33333333-3333-4333-8333-333333333333',
    workDate: '2026-12-06',
    days: 1,
    decider: hr,
    creditedTo: 'Casual leave',
    comment: 'Thanks for covering the release.',
  },
  'compoff-rejected': {
    compOffId: '33333333-3333-4333-8333-333333333333',
    workDate: '2026-12-06',
    days: 1,
    decider: hr,
    creditedTo: null,
    comment: 'The release work was already part of your weekday plan.',
  },
  'plan-submitted': { plan },
  'plan-approved': { plan, decider: null, comment: null, forApprovers: false },
  'plan-rejected': { plan, decider: hr, comment: 'Please move the leave to the week after.' },
  'leave-announcement': {
    employeeName: 'Puneet Arora',
    startDate: plan.startDate,
    endDate: plan.endDate,
    items: plan.segments.map((s) => ({
      type: s.type,
      leaveTypeName: s.leaveTypeName,
      isHalfDay: s.isHalfDay,
      halfDaySession: s.halfDaySession,
      startDate: s.startDate,
      endDate: s.endDate,
    })),
    showLeaveType: false,
  },
  'test-email': { requestedBy: 'Asha Admin', sentAt: 'Mon 30 Nov 2026, 10:30' },
  'password-reset': {
    name: 'Karan Patel',
    resetUrl: 'https://leave.example.com/reset-password?token=SAMPLE-TOKEN-NOT-REAL',
    minutes: 30,
    expiresAt: '2026-11-30T06:30:00.000Z',
  },
  'password-changed': { name: 'Karan Patel', changedAt: '2026-11-30T06:00:00.000Z' },
};

export function renderSample<K extends TemplateName>(
  name: K,
  ctx: RenderContext = SAMPLE_CONTEXT,
): RenderedEmail {
  return renderTemplate(name, SAMPLES[name], ctx);
}
