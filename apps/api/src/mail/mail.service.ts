import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { EmailLog } from '@prisma/client';
import type { Queue } from 'bullmq';
import { mailConfig } from '../config/mail.config';
import { queueConfig } from '../config/queue.config';
import { QUEUE_ADD_TIMEOUT_MS, withTimeout } from '../common/async';
import { todayInTimezone, toIsoDate } from '../common/dates';
import { fmtDateTime } from '../common/format';
import { JOB_IDS, JOBS, QUEUES } from '../queue/queue.constants';
import { SettingsService } from '../settings/settings.service';
import {
  EmailLogService,
  type EmailLogView,
  isRedacted,
  type SendAs,
  type StoredPayload,
  toEmailLogView,
} from './email-log.service';
import { classifyFailure, describeFailure, type FailureKind } from './mail-errors';
import { MAIL_EVENTS, MailSetupProblemEvent } from './mail.events';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  isSensitiveTemplate,
  isTemplateName,
  type RenderContext,
  type RenderedEmail,
  renderStoredTemplate,
  renderTemplate,
  type TemplateDataMap,
  type TemplateName,
} from './templates';
import { MAIL_TRANSPORT, type MailTransport } from './transports/mail-transport';

export interface EnqueueInput<K extends TemplateName> {
  template: K;
  data: TemplateDataMap[K];
  to: string[];
  bcc?: string[];
  replyTo?: string | null;
  /** display name, e.g. "Priya Sharma via LeaveApp"; defaults to MAIL_FROM_NAME */
  fromName?: string;
  /** send from this person's own mailbox (see MailService.identity) */
  sendAs?: SendAs | null;
  requestId?: string | null;
  planId?: string | null;
}

/** Who an email is from: the shared-sender display name, and the person's mailbox when allowed. */
export interface SenderIdentity {
  fromName: string;
  sendAs: SendAs | null;
}

export interface EmailJobData {
  emailLogId: string;
}

export type DeliveryOutcome =
  | { status: 'sent'; log: EmailLog }
  | { status: 'already-sent' }
  | { status: 'failed'; kind: FailureKind; error: string; final: boolean };

export interface EmailStatusView {
  transport: 'gmail' | 'console';
  sender: string;
  fromName: string;
  lastSentAt: string | null;
  failedLast24h: number;
}

/** Live jobs the requeue sweeper must leave alone. */
const LIVE_STATES = new Set(['waiting', 'delayed', 'active', 'prioritized', 'waiting-children']);

/** This many failed emails within an hour means something is wrong with the setup. */
export const FAILURE_ALERT_THRESHOLD = 5;

/** Lower-cased, trimmed, de-duplicated, empty ones dropped. */
export function cleanAddresses(list: readonly string[]): string[] {
  return [...new Set(list.map((a) => a.trim().toLowerCase()).filter((a) => a.includes('@')))];
}

/**
 * Email: render, record (EmailLog) and queue; the email processor sends. An EmailLog row is
 * always written BEFORE the job is added, so a Redis outage never loses an email (the requeue
 * sweeper re-adds QUEUED rows that have no live job).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    @InjectQueue(QUEUES.EMAIL) private readonly queue: Queue<EmailJobData>,
    @Inject(mailConfig.KEY) private readonly config: ConfigType<typeof mailConfig>,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    private readonly logs: EmailLogService,
    private readonly emitter: EventEmitter2,
    private readonly settings: SettingsService,
    @Optional()
    @Inject(queueConfig.KEY)
    private readonly queueSettings?: ConfigType<typeof queueConfig>,
  ) {}

  context(): RenderContext {
    return {
      brand: this.config.fromName,
      appBaseUrl: this.config.appBaseUrl,
      transport: this.config.transport,
      timeZone: this.settings.get('companyTimezone'),
      today: toIsoDate(todayInTimezone(this.settings.get('companyTimezone'))),
    };
  }

  /**
   * Who an email about `person` is from. With MAIL_SEND_AS_DOMAIN set and the person's address in
   * that domain, it is sent from their own mailbox; otherwise (or if Google cannot send as them)
   * from the shared sender as "<name> via LeaveApp" with Reply-To set to the person.
   */
  identity(person: { name: string; email: string }, label?: string): SenderIdentity {
    const name = label ?? person.name;
    return {
      fromName: this.via(name),
      sendAs: this.allowedSendAs({ address: person.email, name }),
    };
  }

  /** A sensitive email waiting longer than the reset-link lifetime can no longer be useful. */
  private isStale(queuedAt: Date): boolean {
    const minutes = this.settings.get('passwordResetTokenMinutes');
    return Date.now() - queuedAt.getTime() > minutes * 60_000;
  }

  /** Only addresses in the configured domain may be sent as (never an arbitrary address). */
  private allowedSendAs(sendAs: SendAs | null | undefined): SendAs | null {
    const domain = this.config.sendAsDomain;
    if (!sendAs || !domain) return null;
    const address = sendAs.address.trim().toLowerCase();
    return address.endsWith(`@${domain}`) && address !== this.config.sender.toLowerCase()
      ? { address, name: sendAs.name }
      : null;
  }

  /** "<name> via LeaveApp" */
  via(name: string): string {
    return `${name} via ${this.config.fromName}`;
  }

  render<K extends TemplateName>(template: K, data: TemplateDataMap[K]): RenderedEmail {
    return renderTemplate(template, data, this.context());
  }

  /** Records and queues one email. Returns null when there is nobody to send to. */
  async enqueue<K extends TemplateName>(input: EnqueueInput<K>): Promise<EmailLog | null> {
    const to = cleanAddresses(input.to);
    const bcc = cleanAddresses(input.bcc ?? []).filter((a) => !to.includes(a));
    if (to.length === 0 && bcc.length === 0) return null;
    const rendered = this.render(input.template, input.data);
    const payload: StoredPayload<K> = {
      data: input.data,
      replyTo: input.replyTo ?? null,
      fromName: input.fromName ?? this.config.fromName,
      sendAs: this.allowedSendAs(input.sendAs),
    };
    const log = await this.logs.create({
      template: input.template,
      to,
      bcc,
      subject: rendered.subject,
      payload,
      requestId: input.requestId,
      planId: input.planId,
    });
    await this.addJob(log.id);
    return log;
  }

  /**
   * Records several emails in ONE transaction, then queues them: either every batch of an
   * announcement is recorded or none is, so a retried fan-out job can tell it already ran.
   */
  async enqueueBatch<K extends TemplateName>(inputs: EnqueueInput<K>[]): Promise<EmailLog[]> {
    const prepared = inputs
      .map((input) => {
        const to = cleanAddresses(input.to);
        const bcc = cleanAddresses(input.bcc ?? []).filter((a) => !to.includes(a));
        return { input, to, bcc };
      })
      .filter((p) => p.to.length + p.bcc.length > 0);
    if (prepared.length === 0) return [];
    const logs = await this.logs.createMany(
      prepared.map(({ input, to, bcc }) => ({
        template: input.template,
        to,
        bcc,
        subject: this.render(input.template, input.data).subject,
        payload: {
          data: input.data,
          replyTo: input.replyTo ?? null,
          fromName: input.fromName ?? this.config.fromName,
          sendAs: this.allowedSendAs(input.sendAs),
        },
        requestId: input.requestId,
        planId: input.planId,
      })),
    );
    for (const log of logs) await this.addJob(log.id);
    return logs;
  }

  /** The configured sender mailbox (announcements are addressed To it, recipients in BCC). */
  get senderAddress(): string {
    return this.config.sender;
  }

  private async addJob(id: string): Promise<void> {
    if (process.env.VERCEL === '1' && this.queueSettings && !this.queueSettings.runWorkers) {
      try {
        await this.deliver(id, true);
      } catch (error) {
        this.logger.warn(`Inline email ${id} failed: ${(error as Error).message}`);
      }
      return;
    }
    try {
      await withTimeout(
        this.queue.add(JOBS.EMAIL_SEND, { emailLogId: id }, { jobId: JOB_IDS.email(id) }),
        QUEUE_ADD_TIMEOUT_MS,
      );
    } catch (error) {
      // The row stays QUEUED; requeue-stuck-emails adds the job once Redis is back.
      this.logger.warn(`Email ${id} recorded but not queued yet: ${(error as Error).message}`);
    }
  }

  /**
   * Sends one logged email. Shared by the queue processor and "send test email". Idempotent: an
   * email already SENT is never sent again.
   */
  async deliver(id: string, finalAttempt: boolean): Promise<DeliveryOutcome> {
    const log = await this.logs.claim(id);
    if (!log) return { status: 'already-sent' };
    try {
      if (!isTemplateName(log.template))
        throw new BadRequestException(`Unknown template ${log.template}`);
      if (isRedacted(log.payload)) {
        throw new BadRequestException('This email held a secret link and can no longer be sent');
      }
      const sensitive = isSensitiveTemplate(log.template);
      if (sensitive && this.isStale(log.queuedAt)) {
        // A reset link that expired while the email waited in the queue is useless: never send it.
        throw new BadRequestException('The link in this email has already expired');
      }
      const payload = log.payload as unknown as StoredPayload;
      const rendered = renderStoredTemplate(log.template, payload.data, this.context());
      const send = (person: SendAs | null) =>
        this.transport.send({
          // From the person: their own mailbox, no Reply-To needed. Otherwise the shared sender.
          fromName: person ? person.name : payload.fromName,
          fromAddress: person ? person.address : this.config.sender,
          to: log.toAddresses,
          bcc: log.bccAddresses,
          replyTo: person ? null : payload.replyTo,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          sensitive,
        });
      const person = this.allowedSendAs(payload.sendAs);
      let result;
      if (person) {
        try {
          result = await send(person);
        } catch (error) {
          // Network trouble and rate limits are retried as the person. Anything else (the person
          // has no mailbox, is suspended, ...) must not lose the email: send it from the shared
          // sender instead ("<name> via LeaveApp", Reply-To the person).
          if (classifyFailure(error) === 'retry') throw error;
          this.logger.warn(
            `Could not send as ${person.address} (${describeFailure(error)}); using the shared sender`,
          );
          result = await send(null);
        }
      } else {
        result = await send(null);
      }
      const sent = await this.logs.markSent(id, result.messageId);
      if (sensitive) await this.logs.redactPayload(id);
      return { status: 'sent', log: sent };
    } catch (error) {
      const kind = error instanceof BadRequestException ? 'permanent' : classifyFailure(error);
      const description = describeFailure(error);
      const final = finalAttempt || kind !== 'retry';
      await this.logs.markError(id, description, final);
      if (final && isSensitiveTemplate(log.template)) await this.logs.redactPayload(id);
      this.logger.warn(
        `Email ${id} (${log.template}) ${final ? 'failed' : 'will retry'}: ${description}`,
      );
      if (kind === 'auth')
        await this.reportProblem('Google rejected the service account or delegation');
      else if (final) await this.alertOnManyFailures();
      return { status: 'failed', kind, error: description, final };
    }
  }

  private async alertOnManyFailures(): Promise<void> {
    const failures = await this.logs.failuresSince(new Date(Date.now() - 60 * 60_000));
    if (failures >= FAILURE_ALERT_THRESHOLD) {
      await this.reportProblem(`${failures} emails failed in the last hour`);
    }
  }

  /** Awaited so callers (and tests) know the Admins were told; listeners never throw here. */
  private async reportProblem(reason: string): Promise<void> {
    try {
      await this.emitter.emitAsync(MAIL_EVENTS.SETUP_PROBLEM, new MailSetupProblemEvent(reason));
    } catch (error) {
      this.logger.error(`Reporting the email problem failed: ${(error as Error).message}`);
    }
  }

  /** Admin "Send test email": records it and sends right away (works without workers). */
  async sendTest(to: string, requestedBy: string): Promise<EmailLogView> {
    const address = cleanAddresses([to])[0];
    if (!address) throw new BadRequestException('Enter a valid email address');
    const data = {
      requestedBy,
      sentAt: fmtDateTime(new Date(), this.settings.get('companyTimezone')),
    };
    const rendered = this.render('test-email', data);
    const log = await this.logs.create({
      template: 'test-email',
      to: [address],
      bcc: [],
      subject: rendered.subject,
      payload: { data, replyTo: null, fromName: this.config.fromName },
    });
    await this.deliver(log.id, true);
    const stored = await this.logs.find(log.id);
    return toEmailLogView(stored ?? log);
  }

  /** Admin retry of a FAILED email: back to QUEUED with a fresh job. */
  async retry(id: string): Promise<EmailLogView> {
    const current = await this.logs.find(id);
    if (current?.status === 'SENT') throw new BadRequestException('This email was already sent');
    if (current && isRedacted(current.payload)) {
      throw new BadRequestException(
        'This email held a secret link, which is no longer stored. Ask the person to request a new link.',
      );
    }
    const log = await this.logs.requeue(id);
    await this.replaceJob(id);
    return toEmailLogView(log);
  }

  /** The job's state, or null when it does not exist. Time-limited: never hangs while Redis is down. */
  private async jobState(
    id: string,
  ): Promise<{ state: string; remove: () => Promise<void> } | null> {
    const job = await withTimeout(this.queue.getJob(JOB_IDS.email(id)), QUEUE_ADD_TIMEOUT_MS);
    if (!job) return null;
    const state = await withTimeout(job.getState(), QUEUE_ADD_TIMEOUT_MS);
    return { state, remove: () => withTimeout(job.remove(), QUEUE_ADD_TIMEOUT_MS) };
  }

  private async replaceJob(id: string): Promise<void> {
    try {
      const job = await this.jobState(id);
      if (job && LIVE_STATES.has(job.state)) return;
      await job?.remove();
    } catch (error) {
      // Redis is down: the row stays QUEUED and requeue-stuck-emails adds the job later.
      this.logger.warn(`Could not inspect job for email ${id}: ${(error as Error).message}`);
      return;
    }
    await this.addJob(id);
  }

  /** requeue-stuck-emails: QUEUED rows older than 5 minutes with no live job are queued again. */
  async requeueStuck(now: Date = new Date()): Promise<number> {
    const stuck = await this.logs.stuck(5, now);
    let requeued = 0;
    for (const log of stuck) {
      const job = await this.jobState(log.id);
      if (job && LIVE_STATES.has(job.state)) continue;
      if (log.status === 'SENDING') {
        await this.logs.markError(log.id, log.lastError ?? 'Interrupted while sending', false);
      }
      await this.replaceJob(log.id);
      requeued += 1;
    }
    if (requeued > 0) this.logger.log(`Requeued ${requeued} stuck email(s)`);
    return requeued;
  }

  async status(): Promise<EmailStatusView> {
    const last = await this.logs.lastSent();
    return {
      transport: this.config.transport,
      sender: this.config.sender,
      fromName: this.config.fromName,
      lastSentAt: last?.sentAt ? last.sentAt.toISOString() : null,
      failedLast24h: await this.logs.failuresSince(new Date(Date.now() - 86_400_000)),
    };
  }
}
