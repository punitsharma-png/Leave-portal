import {
  compOffApproved,
  type CompOffDecidedData,
  compOffRejected,
  type CompOffSubmittedData,
  compOffSubmitted,
} from './comp-off-templates';
import type { RenderedEmail } from './layout';
import { type LeaveAnnouncementData, leaveAnnouncement } from './leave-announcement';
import {
  type PlanApprovedData,
  planApproved,
  type PlanRejectedData,
  planRejected,
  type PlanSubmittedData,
  planSubmitted,
} from './plan-templates';
import {
  type RequestDecidedData,
  requestApproved,
  requestRejected,
  type RequestSubmittedData,
  requestSubmitted,
} from './request-templates';
import {
  type PasswordChangedData,
  passwordChanged,
  type PasswordResetData,
  passwordReset,
} from './password-templates';
import { type TestEmailData, testEmail } from './test-email';
import type { RenderContext } from './types';

/** Template name -> its data. Data is JSON-safe (stored in EmailLog.payload for re-rendering). */
export interface TemplateDataMap {
  'request-submitted': RequestSubmittedData;
  'request-approved': RequestDecidedData;
  'request-rejected': RequestDecidedData;
  'compoff-submitted': CompOffSubmittedData;
  'compoff-approved': CompOffDecidedData;
  'compoff-rejected': CompOffDecidedData;
  'plan-submitted': PlanSubmittedData;
  'plan-approved': PlanApprovedData;
  'plan-rejected': PlanRejectedData;
  'leave-announcement': LeaveAnnouncementData;
  'test-email': TestEmailData;
  'password-reset': PasswordResetData;
  'password-changed': PasswordChangedData;
}

export type TemplateName = keyof TemplateDataMap;

type Renderers = {
  [K in TemplateName]: (data: TemplateDataMap[K], ctx: RenderContext) => RenderedEmail;
};

export const TEMPLATES: Renderers = {
  'request-submitted': requestSubmitted,
  'request-approved': requestApproved,
  'request-rejected': requestRejected,
  'compoff-submitted': compOffSubmitted,
  'compoff-approved': compOffApproved,
  'compoff-rejected': compOffRejected,
  'plan-submitted': planSubmitted,
  'plan-approved': planApproved,
  'plan-rejected': planRejected,
  'leave-announcement': leaveAnnouncement,
  'test-email': testEmail,
  'password-reset': passwordReset,
  'password-changed': passwordChanged,
};

/**
 * Templates whose stored data holds a secret (the one-time reset link). Their EmailLog payload is
 * wiped as soon as the email is sent or has failed for good, a stale one is never sent, and the
 * console transport never prints them in production.
 */
export const SENSITIVE_TEMPLATES: readonly TemplateName[] = ['password-reset'];

export function isSensitiveTemplate(name: string): boolean {
  return (SENSITIVE_TEMPLATES as readonly string[]).includes(name);
}

export const TEMPLATE_NAMES = Object.keys(TEMPLATES) as TemplateName[];

export function isTemplateName(value: string): value is TemplateName {
  return (TEMPLATE_NAMES as string[]).includes(value);
}

export function renderTemplate<K extends TemplateName>(
  name: K,
  data: TemplateDataMap[K],
  ctx: RenderContext,
): RenderedEmail {
  return TEMPLATES[name](data, ctx);
}

/**
 * Re-renders an email from EmailLog.payload. The stored JSON was produced by `enqueue` for this
 * very template, so it matches the template's data type.
 */
export function renderStoredTemplate(
  name: TemplateName,
  data: TemplateDataMap[TemplateName],
  ctx: RenderContext,
): RenderedEmail {
  const render = TEMPLATES[name] as (
    d: TemplateDataMap[TemplateName],
    c: RenderContext,
  ) => RenderedEmail;
  return render(data, ctx);
}

export type { RenderContext } from './types';
export type { RenderedEmail } from './layout';
export type { AnnouncementItem, LeaveAnnouncementData } from './leave-announcement';
export type { Decider, PlanSegment, PlanSummary, RequestSummary } from './parts';
