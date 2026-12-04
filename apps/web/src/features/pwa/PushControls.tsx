'use client';

import { BellRing, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { errorMessage } from '@/lib/api';
import { isSnoozed, isStandalone, snooze } from './device';
import {
  disablePush,
  enablePush,
  fetchPublicKey,
  getPushState,
  type PushState,
  syncPush,
} from './push';

export const NOTIFY_SNOOZE_KEY = 'portal.notifyPromptSnoozedAt';

/** This device's push state, plus turning it on (from a tap) and off. */
export function usePushDevice() {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      let key: string | null = null;
      try {
        key = await fetchPublicKey();
      } catch {
        key = null;
      }
      const next = await getPushState(key);
      if (!alive) return;
      setPublicKey(key);
      setState(next);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const turnOn = useCallback(async (): Promise<PushState> => {
    if (!publicKey) return 'server-off';
    setBusy(true);
    try {
      const next = await enablePush(publicKey);
      setState(next);
      if (next === 'on') toast.success('Notifications are on for this device');
      else if (next === 'denied') toast.error('Notifications are blocked for this site');
      return next;
    } catch (error) {
      toast.error(errorMessage(error, 'Could not turn notifications on'));
      return 'off';
    } finally {
      setBusy(false);
    }
  }, [publicKey]);

  const turnOff = useCallback(async () => {
    setBusy(true);
    try {
      await disablePush();
      setState('off');
      toast.success('Notifications are off for this device');
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, turnOn, turnOff };
}

const STATUS: Record<PushState, string> = {
  on: 'On for this device. You get notifications even when the app is closed.',
  off: 'Off for this device. Turn it on to get notifications even when the app is closed.',
  denied:
    'Blocked in this browser. Allow notifications for this site in the browser or phone settings, then come back here.',
  'needs-install':
    'On iPhone and iPad, first add Leave Portal to your Home Screen (Share, then Add to Home Screen), open it from there and turn this on.',
  unsupported: 'This browser cannot show notifications. Try Chrome, Edge, Firefox or Safari.',
  'server-off': 'Phone notifications are not set up on the server yet.',
};

/** Profile card: this device's switch and a plain status line. */
export function PhoneNotificationsCard() {
  const { state, busy, turnOn, turnOff } = usePushDevice();
  const id = useId();
  const canToggle = state === 'on' || state === 'off';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BellRing className="size-4" aria-hidden /> Phone notifications
        </CardTitle>
        <CardDescription>
          Requests, approvals and announcements on this device, like a chat app. Each phone or
          browser is turned on separately.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <label htmlFor={id} className="text-sm font-medium text-ink">
              Notifications on this device
            </label>
            <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
              {state === null ? 'Checking this device…' : STATUS[state]}
            </p>
          </div>
          <div className="flex h-11 shrink-0 items-center gap-2">
            {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}
            <Switch
              id={id}
              checked={state === 'on'}
              disabled={!canToggle || busy}
              onCheckedChange={(next) => void (next ? turnOn() : turnOff())}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Inside the installed app only: a one-time card asking to turn notifications on (a real tap,
 * which iPhone requires). "Not now" hides it for 30 days. Same place as the install card, which
 * never shows inside the installed app, so the two never overlap.
 */
export function NotificationPrompt() {
  const { state, busy, turnOn } = usePushDevice();
  const [hidden, setHidden] = useState(true);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    setHidden(!isStandalone() || isSnoozed(NOTIFY_SNOOZE_KEY));
  }, []);

  if (hidden || state !== 'off') return null;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={textId}
      className="fixed inset-x-3 bottom-[calc(57px+env(safe-area-inset-bottom)+0.75rem)] z-40 rounded-xl border border-primary/20 bg-white p-4 shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:w-80"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
          <BellRing className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-sm font-semibold text-ink">
            Get notified on this phone
          </h2>
          <p id={textId} className="mt-0.5 text-sm text-muted-foreground">
            Hear about approvals and requests even when the app is closed.
          </p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button
          variant="outline"
          className="h-11"
          onClick={() => {
            snooze(NOTIFY_SNOOZE_KEY);
            setHidden(true);
          }}
        >
          Not now
        </Button>
        <Button
          className="h-11"
          disabled={busy}
          onClick={() =>
            void turnOn().then((next) => {
              if (next !== 'off') setHidden(true);
            })
          }
        >
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <BellRing aria-hidden />}
          Turn on
        </Button>
      </div>
    </section>
  );
}

/** App start: keep the server's copy of this device's subscription current. Renders nothing. */
export function PushSync() {
  useEffect(() => {
    void syncPush();
  }, []);
  return null;
}
