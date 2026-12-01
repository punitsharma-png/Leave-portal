import { type Job, UnrecoverableError } from 'bullmq';
import type { MailConfig } from '../../config/mail.config';
import type { QueueConfig } from '../../config/queue.config';
import { JOBS } from '../../queue/queue.constants';
import type { DeliveryOutcome, EmailJobData, MailService } from '../mail.service';
import { EmailProcessor } from './email.processor';

function setup(outcome: DeliveryOutcome) {
  const calls: { id: string; final: boolean }[] = [];
  const mail = {
    deliver: (id: string, final: boolean) => {
      calls.push({ id, final });
      return Promise.resolve(outcome);
    },
  } as unknown as MailService;
  const processor = new EmailProcessor(
    { prefix: 'x', runWorkers: false } as QueueConfig,
    { rateLimit: null } as MailConfig,
    {} as never,
    mail,
  );
  const job = (attemptsMade: number) =>
    ({
      name: JOBS.EMAIL_SEND,
      data: { emailLogId: 'log-1' },
      attemptsMade,
      opts: { attempts: 5 },
    }) as unknown as Job<EmailJobData>;
  return { processor, job, calls };
}

describe('EmailProcessor', () => {
  it('returns when sent, or when it was already sent (no double send)', async () => {
    const sent = setup({ status: 'already-sent' });
    await expect(sent.processor.process(sent.job(0))).resolves.toEqual({ status: 'already-sent' });
  });

  it('throws a normal error for retryable failures, so BullMQ backs off and retries', async () => {
    const s = setup({ status: 'failed', kind: 'retry', error: 'HTTP 503', final: false });
    const error = await s.processor.process(s.job(1)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(s.calls[0]).toEqual({ id: 'log-1', final: false });
  });

  it('marks the last attempt as final', async () => {
    const s = setup({ status: 'failed', kind: 'retry', error: 'HTTP 503', final: true });
    await s.processor.process(s.job(4)).catch(() => undefined);
    expect(s.calls[0]?.final).toBe(true);
  });

  it('gives up at once on permanent and auth failures (UnrecoverableError)', async () => {
    for (const kind of ['permanent', 'auth'] as const) {
      const s = setup({ status: 'failed', kind, error: 'HTTP 400', final: true });
      await expect(s.processor.process(s.job(0))).rejects.toBeInstanceOf(UnrecoverableError);
    }
  });
});
