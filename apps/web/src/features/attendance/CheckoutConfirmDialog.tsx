'use client';

import { Loader2, TriangleAlert } from 'lucide-react';
import { type RefObject, useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { formatMinutes, serverNowMs } from '@/lib/time';

/** Minutes between two instants, by the SERVER's clock (never this computer's date). */
export function workedSoFarMinutes(checkInAt: string, nowMs: number = serverNowMs()): number {
  return Math.max(0, Math.floor((nowMs - Date.parse(checkInAt)) / 60_000));
}

const REFRESH_MS = 15_000;

/**
 * The one confirmation shown before EVERY check-out. It sends nothing itself: the caller decides
 * what happens on `onConfirm`. While `pending` it cannot be closed (Escape and outside clicks are
 * ignored) and both buttons are disabled.
 */
export function CheckoutConfirmDialog({
  open,
  checkInAt,
  requiredMinutes,
  pending,
  returnFocusTo,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  checkInAt: string;
  /** Today's requirement: already halved on an approved half-day leave. */
  requiredMinutes: number;
  pending: boolean;
  /** The button that opened the dialog: it gets the focus back when the dialog closes. */
  returnFocusTo?: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  // Re-read the server-based clock while the dialog is open, so the text never goes stale.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(id);
  }, [open]);

  const worked = workedSoFarMinutes(checkInAt);
  const short = requiredMinutes - worked;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onCancel();
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Check out now?</AlertDialogTitle>
          <AlertDialogDescription>
            You have worked {formatMinutes(worked)} so far. You can&apos;t check in again today.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {requiredMinutes > 0 && short > 0 && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-md bg-pending-tint px-3 py-2 text-sm text-pending-text"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              This is {formatMinutes(short)} less than the required {formatMinutes(requiredMinutes)}
              .
            </span>
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11" disabled={pending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            className="h-11"
            disabled={pending}
            onClick={(event) => {
              // Keep the dialog open until the request has finished.
              event.preventDefault();
              if (!pending) onConfirm();
            }}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {pending ? 'Checking out…' : 'Check out'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
