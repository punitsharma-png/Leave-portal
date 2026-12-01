'use client';

import { CalendarRange, Check, Loader2, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Tag } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { fmtRange } from '@/lib/dates';
import type { ApprovalPlanItem } from '@/lib/types';
import { type PlanDecision, useDecidePlan } from './api';
import { totalsLine } from './format';
import { PlanDetails } from './PlanCard';

const TEXT: Record<
  PlanDecision,
  { title: string; confirm: string; requireComment: boolean; done: string; note: string }
> = {
  approve: {
    title: 'Approve the whole plan',
    confirm: 'Approve all',
    requireComment: false,
    done: 'Plan approved',
    note: 'Every Leave and WFH day in the plan is approved; leave days move from pending to used.',
  },
  reject: {
    title: 'Reject the whole plan',
    confirm: 'Reject all',
    requireComment: true,
    done: 'Plan rejected',
    note: 'The employee sees your comment. Reserved leave is released.',
  },
  cancel: {
    title: 'Cancel the approved plan',
    confirm: 'Cancel and refund',
    requireComment: true,
    done: 'Plan cancelled and leave refunded',
    note: 'Every day in the plan is cancelled and the used leave is refunded.',
  },
};

/** A planned leave on the Approvals page: one card, one decision for every day in it. */
export function PlanApprovalCard({ item }: { item: ApprovalPlanItem }) {
  const [acting, setActing] = useState<PlanDecision | null>(null);
  return (
    <li>
      <Card className="flex h-full flex-col gap-3">
        <CardContent className="space-y-2 pt-0">
          <PlanDetails
            plan={item}
            header={
              <>
                <p className="truncate font-semibold text-ink">{item.employee.name}</p>
                <p className="mb-1.5 text-xs text-muted-foreground">
                  {item.employee.empCode}
                  {item.employee.department ? ` · ${item.employee.department}` : ''}
                </p>
                <Tag
                  icon={CalendarRange}
                  className="mb-1.5 border-wfh/30 bg-wfh-tint text-wfh-text"
                >
                  Planned leave
                </Tag>
              </>
            }
          />
          {item.selfApproval && (
            <Tag icon={ShieldAlert} className="border-pending/40 bg-pending-tint text-pending-text">
              Your own plan (no other approver)
            </Tag>
          )}
        </CardContent>
        <CardFooter className="mt-auto">
          {item.status === 'PENDING' && (
            <div className="grid w-full grid-cols-2 gap-2">
              <Button
                variant="outline"
                className="h-11 border-primary/40 text-primary hover:bg-secondary"
                onClick={() => setActing('reject')}
              >
                <X /> Reject all
              </Button>
              <Button
                className="h-11 bg-approved text-white hover:bg-approved-text"
                onClick={() => setActing('approve')}
              >
                <Check /> Approve all
              </Button>
            </div>
          )}
          {item.status === 'APPROVED' && (
            <Button variant="outline" className="h-11 w-full" onClick={() => setActing('cancel')}>
              <RotateCcw /> Cancel approved plan
            </Button>
          )}
        </CardFooter>
      </Card>
      <PlanDecisionDialog item={item} action={acting} onClose={() => setActing(null)} />
    </li>
  );
}

function PlanDecisionDialog({
  item,
  action,
  onClose,
}: {
  item: ApprovalPlanItem;
  action: PlanDecision | null;
  onClose: () => void;
}) {
  const decide = useDecidePlan();
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const text = action ? TEXT[action] : null;
  const commentError =
    text?.requireComment && comment.trim().length === 0 ? 'A comment is required' : undefined;
  const close = () => {
    setComment('');
    setTouched(false);
    onClose();
  };

  return (
    <Dialog open={action !== null} onOpenChange={(o) => !o && close()}>
      {action && text && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>
              {item.employee.name} · {fmtRange(item.startDate, item.endDate)} ·{' '}
              {totalsLine(item.totals)}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-body">{text.note}</p>
          <div className="space-y-1.5">
            <Label htmlFor="planComment">
              Comment{text.requireComment && <span className="text-primary"> *</span>}
            </Label>
            <Textarea
              id="planComment"
              rows={3}
              maxLength={500}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              aria-invalid={touched && commentError ? true : undefined}
              aria-describedby={touched && commentError ? 'planComment-error' : undefined}
              autoFocus
            />
            {touched && commentError ? (
              <p id="planComment-error" className="text-sm text-destructive">
                {commentError}
              </p>
            ) : (
              !text.requireComment && <p className="text-sm text-muted-foreground">Optional</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={close}>
              Back
            </Button>
            <Button
              className={
                action === 'approve' ? 'h-11 bg-approved text-white hover:bg-approved-text' : 'h-11'
              }
              disabled={decide.isPending}
              onClick={() => {
                setTouched(true);
                if (commentError) return;
                decide.mutate(
                  { id: item.id, action, comment: comment.trim() || undefined },
                  {
                    onSuccess: () => {
                      toast.success(text.done);
                      close();
                    },
                    onError: (e) => toast.error(errorMessage(e)),
                  },
                );
              }}
            >
              {decide.isPending && <Loader2 className="animate-spin" aria-hidden />}
              {text.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
