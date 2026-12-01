/** Events the mail module emits for others (it never imports the notifications module). */
export const MAIL_EVENTS = {
  /** delivery is broken: auth / delegation failure or many failures; Admins must be told */
  SETUP_PROBLEM: 'mail.setup_problem',
} as const;

export class MailSetupProblemEvent {
  constructor(
    /** short, safe description (never a key or a message body) */
    readonly reason: string,
    readonly occurredAt: Date = new Date(),
  ) {}
}
