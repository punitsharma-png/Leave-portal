'use client';

import { CalendarRange, Loader2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { fmtRange } from '@/lib/dates';
import type { MyPlanView } from '@/lib/types';
import { useDecidePlan, useMyPlans } from './api';
import { totalsLine } from './format';
import { PlanDetails } from './PlanCard';

export function MyPlans() {
  const plans = useMyPlans();
  const [cancelling, setCancelling] = useState<MyPlanView | null>(null);
  const decide = useDecidePlan();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">My plans</CardTitle>
      </CardHeader>
      <CardContent>
        {plans.isPending ? (
          <div className="space-y-3">
            {Array.from({ length: 2 }, (_, i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
        ) : plans.isError ? (
          <EmptyState icon={CalendarRange} title="Could not load your plans" />
        ) : (plans.data ?? []).length === 0 ? (
          <EmptyState
            icon={CalendarRange}
            title="No plans yet"
            description="A plan mixes Leave, WFH and Office days and is decided in one go."
            className="py-6"
          />
        ) : (
          <ul className="space-y-3">
            {(plans.data ?? []).map((p) => (
              <li key={p.id} className="rounded-md border p-3">
                <PlanDetails plan={p} />
                {p.canCancel && (
                  <Button
                    variant="outline"
                    className="mt-3 h-11 border-primary/40 text-primary hover:bg-secondary"
                    onClick={() => setCancelling(p)}
                  >
                    <XCircle /> Cancel plan
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog open={cancelling !== null} onOpenChange={(o) => !o && setCancelling(null)}>
        {cancelling && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Cancel this plan?</DialogTitle>
              <DialogDescription>
                {fmtRange(cancelling.startDate, cancelling.endDate)} ·{' '}
                {totalsLine(cancelling.totals)}. Every day in it is cancelled and reserved leave is
                released.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" className="h-11" onClick={() => setCancelling(null)}>
                Keep plan
              </Button>
              <Button
                className="h-11"
                disabled={decide.isPending}
                onClick={() =>
                  decide.mutate(
                    { id: cancelling.id, action: 'cancel' },
                    {
                      onSuccess: () => {
                        toast.success('Plan cancelled');
                        setCancelling(null);
                      },
                      onError: (e) => toast.error(errorMessage(e)),
                    },
                  )
                }
              >
                {decide.isPending && <Loader2 className="animate-spin" aria-hidden />}
                Cancel plan
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Card>
  );
}
