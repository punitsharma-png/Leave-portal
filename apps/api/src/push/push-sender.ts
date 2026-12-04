import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { sendNotification, WebPushError } from 'web-push';
import { pushConfig } from '../config/push.config';

/** One device, as the browser described it when subscribing. */
export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushSendOptions {
  /** how long the push service keeps the message for a phone that is offline */
  ttlSeconds: number;
  /** "high" wakes a sleeping phone at once; "normal" may wait for the next wake-up */
  urgency: 'normal' | 'high';
}

export type PushSendResult =
  | { ok: true }
  | {
      ok: false;
      /** the device unsubscribed or the subscription expired: delete it */
      gone: boolean;
      /** worth trying again later (rate limit, push service down, network) */
      retryable: boolean;
      status: number | null;
      error: string;
    };

/** Sends one encrypted message to one device. Never throws. */
export interface PushSender {
  send(target: PushTarget, payload: string, options: PushSendOptions): Promise<PushSendResult>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

const SEND_TIMEOUT_MS = 10_000;

/** The real sender: the `web-push` library (VAPID-signed, payload encrypted for the device). */
@Injectable()
export class WebPushSender implements PushSender {
  constructor(@Inject(pushConfig.KEY) private readonly config: ConfigType<typeof pushConfig>) {}

  async send(
    target: PushTarget,
    payload: string,
    options: PushSendOptions,
  ): Promise<PushSendResult> {
    const { publicKey, privateKey, subject } = this.config;
    if (!publicKey || !privateKey) {
      return { ok: false, gone: false, retryable: false, status: null, error: 'push is off' };
    }
    try {
      await sendNotification(target, payload, {
        TTL: options.ttlSeconds,
        urgency: options.urgency,
        timeout: SEND_TIMEOUT_MS,
        vapidDetails: { subject, publicKey, privateKey },
      });
      return { ok: true };
    } catch (error) {
      if (error instanceof WebPushError) {
        const status = error.statusCode;
        return {
          ok: false,
          gone: status === 404 || status === 410,
          retryable: status === 429 || status >= 500,
          status,
          error: `${status} ${error.body || error.message}`.trim().slice(0, 300),
        };
      }
      // network error or timeout
      return {
        ok: false,
        gone: false,
        retryable: true,
        status: null,
        error: (error as Error).message,
      };
    }
  }
}
