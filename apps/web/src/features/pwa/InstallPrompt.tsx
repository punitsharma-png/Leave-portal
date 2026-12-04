'use client';

import { Download, Share } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { isAppleMobile, isSnoozed, isStandalone, snooze } from './device';

/** Chrome / Edge / Samsung Internet event: not in the TypeScript DOM library. */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const SNOOZE_KEY = 'portal.installPromptSnoozedAt';

export { isAppleMobile, isStandalone, SNOOZE_DAYS } from './device';

type Offer = { kind: 'prompt'; event: BeforeInstallPromptEvent } | { kind: 'apple' };

/**
 * "Install Leave Portal" card for signed-in pages. Android and desktop Chrome / Edge offer a real
 * install prompt (beforeinstallprompt); iPhone and iPad have none, so the card explains Safari's
 * Add to Home Screen. Never shown inside the installed app, and "Not now" hides it for 30 days.
 * Sits above the phone bottom bar (z-40: above the bar's z-30, below dialogs at z-50).
 */
export function InstallPrompt() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    if (isStandalone() || isSnoozed(SNOOZE_KEY)) return;
    if (isAppleMobile()) {
      setOffer({ kind: 'apple' });
      return;
    }
    const onPrompt = (event: Event) => {
      event.preventDefault(); // keep Chrome's own mini-bar away; we show our card instead
      setOffer({ kind: 'prompt', event: event as BeforeInstallPromptEvent });
    };
    const onInstalled = () => setOffer(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!offer) return null;

  const notNow = () => {
    snooze(SNOOZE_KEY);
    setOffer(null);
  };

  const install = async () => {
    if (offer.kind !== 'prompt') return;
    setBusy(true);
    try {
      await offer.event.prompt();
      const { outcome } = await offer.event.userChoice;
      // The event can be used once. Declined: don't ask again for a while.
      if (outcome === 'dismissed') snooze(SNOOZE_KEY);
      setOffer(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={textId}
      className="fixed inset-x-3 bottom-[calc(57px+env(safe-area-inset-bottom)+0.75rem)] z-40 rounded-xl border border-primary/20 bg-white p-4 shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:w-80"
    >
      <div className="flex items-start gap-3">
        <img src="/icon-192.png" alt="" width={40} height={40} className="size-10 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-sm font-semibold text-ink">
            Install Leave Portal
          </h2>
          <p id={textId} className="mt-0.5 text-sm text-muted-foreground">
            {offer.kind === 'apple' ? (
              <>
                Tap the Share button{' '}
                <Share className="inline size-4 align-text-bottom" aria-label="Share" /> in Safari,
                then choose <strong className="font-medium text-ink">Add to Home Screen</strong>.
              </>
            ) : (
              'Add it to your home screen to open it like an app.'
            )}
          </p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" className="h-11" onClick={notNow}>
          Not now
        </Button>
        {offer.kind === 'prompt' && (
          <Button className="h-11" disabled={busy} onClick={() => void install()}>
            <Download aria-hidden /> Install
          </Button>
        )}
      </div>
    </section>
  );
}
