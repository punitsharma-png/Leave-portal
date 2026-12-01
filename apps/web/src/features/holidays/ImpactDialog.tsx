'use client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { fmtRange } from '@/lib/dates';
import type { HolidayImpact } from '@/lib/types';
import { days } from '@/lib/utils';

/** Notice after a holiday change: what was recalculated and which approved requests were left as-is. */
export function ImpactDialog({
  impact,
  onClose,
}: {
  impact: HolidayImpact | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={impact !== null} onOpenChange={(o) => !o && onClose()}>
      {impact && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Requests affected by this change</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            {impact.recalculated.length > 0 && (
              <section>
                <h3 className="mb-1 font-semibold">
                  Pending requests recalculated ({impact.recalculated.length})
                </h3>
                <ul className="space-y-1">
                  {impact.recalculated.map((r) => (
                    <li key={r.requestId} className="rounded-md bg-muted px-2.5 py-1.5">
                      <span className="font-medium text-ink">{r.employee.name}</span> ·{' '}
                      {fmtRange(r.startDate, r.endDate)}: {days(r.fromDays)} →{' '}
                      <strong>{days(r.toDays)}</strong>
                      {r.toDays === 0 && (
                        <span className="text-primary">
                          {' '}
                          (no working days left, consider rejecting)
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {impact.approvedUnchanged.length > 0 && (
              <section>
                <h3 className="mb-1 font-semibold">
                  Approved requests kept as they were ({impact.approvedUnchanged.length})
                </h3>
                <p className="mb-1 text-muted-foreground">
                  These keep their original day count. Reverse and re-apply on the Approvals page if
                  they should change.
                </p>
                <ul className="space-y-1">
                  {impact.approvedUnchanged.map((r) => (
                    <li key={r.requestId} className="rounded-md bg-muted px-2.5 py-1.5">
                      <span className="font-medium text-ink">{r.employee.name}</span> ·{' '}
                      {r.type === 'WFH' ? 'WFH' : 'Leave'} · {fmtRange(r.startDate, r.endDate)}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <DialogFooter>
            <Button className="h-11" onClick={onClose}>
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
