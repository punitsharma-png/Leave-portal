import { renderEmail, type RenderedEmail } from './layout';
import type { RenderContext } from './types';

export interface TestEmailData {
  /** who triggered it (Admin name) */
  requestedBy: string;
  sentAt: string;
}

export function testEmail(data: TestEmailData, ctx: RenderContext): RenderedEmail {
  return renderEmail(`${ctx.brand} test email`, {
    brand: ctx.brand,
    preheader: 'Email delivery is working.',
    heading: 'Email delivery is working',
    paragraphs: [
      `This test email was sent by ${data.requestedBy} from the ${ctx.brand} settings.`,
      'If you can read this, the Google Workspace setup is complete.',
    ],
    details: [
      { label: 'Sent at', value: data.sentAt },
      { label: 'Transport', value: ctx.transport },
    ],
    button: { label: `Open ${ctx.brand}`, url: ctx.appBaseUrl },
    footer: `Automatic message from ${ctx.brand}. Please do not reply.`,
  });
}
