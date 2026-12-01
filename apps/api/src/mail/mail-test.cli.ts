/**
 * npm run mail:test -- you@yourcompany.com
 *
 * Sends one test email right away with the configured transport (MAIL_TRANSPORT) and prints the
 * result. No workers are started; the email is recorded in the email log like any other.
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { MailService } from './mail.service';

async function main(): Promise<void> {
  const to = process.argv[2];
  if (!to) {
    console.error('Usage: npm run mail:test -- you@yourcompany.com');
    process.exitCode = 2;
    return;
  }
  // A one-off command: never pick up queued jobs from here.
  process.env.RUN_WORKERS = 'false';
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const result = await app.get(MailService).sendTest(to, 'the mail:test command');
    if (result.status === 'SENT') {
      new Logger('mail:test').log(`Sent to ${to} (message id ${result.providerMessageId ?? '?'})`);
    } else {
      console.error(`Not sent (${result.status}): ${result.lastError ?? 'unknown error'}`);
      console.error('See docs/google-workspace-setup.md -> Troubleshooting.');
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

void main();
