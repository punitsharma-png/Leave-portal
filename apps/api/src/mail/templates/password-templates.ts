import { fmtDateTime } from '../../common/format';
import { renderEmail, type RenderedEmail } from './layout';
import type { RenderContext } from './types';

export interface PasswordResetData {
  name: string;
  /** the one-time link (contains the raw token: this email is the only place it is ever shown) */
  resetUrl: string;
  minutes: number;
  /** ISO time the link stops working */
  expiresAt: string;
}

export interface PasswordChangedData {
  name: string;
  /** ISO time of the change */
  changedAt: string;
}

/** To the account's own address. The link is also printed under the button, in plain text. */
export function passwordReset(data: PasswordResetData, ctx: RenderContext): RenderedEmail {
  return renderEmail(`Reset your ${ctx.brand} password`, {
    brand: ctx.brand,
    preheader: `Use this link within ${data.minutes} minutes to choose a new password.`,
    heading: 'Reset your password',
    paragraphs: [
      `Hello ${data.name}, we received a request to reset the password of your ${ctx.brand} account.`,
      `This link works once and expires in ${data.minutes} minutes (at ${fmtDateTime(new Date(data.expiresAt), ctx.timeZone)}).`,
      `If the button does not work, copy this address into your browser: ${data.resetUrl}`,
      "If you didn't request this, ignore this email: your password stays as it is.",
    ],
    button: { label: 'Reset password', url: data.resetUrl },
    footer: `Automatic security message from ${ctx.brand}. Please do not reply.`,
  });
}

/** Confirmation after a successful reset. */
export function passwordChanged(data: PasswordChangedData, ctx: RenderContext): RenderedEmail {
  return renderEmail(`Your ${ctx.brand} password was changed`, {
    brand: ctx.brand,
    preheader: 'Your password was just changed.',
    heading: 'Your password was changed',
    paragraphs: [
      `Hello ${data.name}, the password of your ${ctx.brand} account was changed on ${fmtDateTime(new Date(data.changedAt), ctx.timeZone)}.`,
      'You were signed out of all your other sessions.',
      "If this wasn't you, contact your administrator right away.",
    ],
    button: { label: `Open ${ctx.brand}`, url: ctx.appBaseUrl },
    footer: `Automatic security message from ${ctx.brand}. Please do not reply.`,
  });
}
