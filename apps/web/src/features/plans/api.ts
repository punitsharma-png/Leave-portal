import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { MyPlanView, PlanAction, PlanPreview, PlanView } from '@/lib/types';

export const planKeys = {
  mine: ['leave-plans', 'mine'] as const,
  preview: (body: PlanDraft | null) => ['leave-plans', 'preview', body] as const,
};

export interface PlanDayChoice {
  action: PlanAction;
  leaveTypeId?: number;
  halfDay?: 'FIRST_HALF' | 'SECOND_HALF';
}

export interface PlanDraft {
  startDate: string;
  endDate: string;
  reason?: string;
  days: ({ date: string } & PlanDayChoice)[];
}

/** The draft the API receives: only Leave / WFH days (missing working days count as Office). */
export function toDraft(
  startDate: string,
  endDate: string,
  choices: Record<string, PlanDayChoice>,
  reason?: string,
): PlanDraft {
  return {
    startDate,
    endDate,
    ...(reason?.trim() ? { reason: reason.trim() } : {}),
    days: Object.entries(choices)
      .filter(([date, c]) => date >= startDate && date <= endDate && c.action !== 'OFFICE')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, c]) => ({
        date,
        action: c.action,
        ...(c.action === 'LEAVE' && c.leaveTypeId ? { leaveTypeId: c.leaveTypeId } : {}),
        ...(c.halfDay ? { halfDay: c.halfDay } : {}),
      })),
  };
}

/** Live preview of the draft (segments, totals, warnings, auto-approval time). */
export function usePlanPreview(draft: PlanDraft | null) {
  return useQuery({
    queryKey: planKeys.preview(draft),
    queryFn: async () => (await api.post<PlanPreview>('/leave-plans/preview', draft)).data,
    enabled: draft !== null,
    placeholderData: (previous) => previous,
    staleTime: 10_000,
  });
}

export function useMyPlans(enabled = true) {
  return useQuery({
    queryKey: planKeys.mine,
    queryFn: async () => (await api.get<MyPlanView[]>('/leave-plans/mine')).data,
    enabled,
  });
}

/** Everything a plan change can affect on screen. */
export function useInvalidatePlans() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ['leave-plans'] });
    void client.invalidateQueries({ queryKey: qk.approvals });
    void client.invalidateQueries({ queryKey: qk.calendarAll });
    void client.invalidateQueries({ queryKey: qk.dashboard });
    void client.invalidateQueries({ queryKey: ['balances'] });
  };
}

export function useSubmitPlan() {
  const invalidate = useInvalidatePlans();
  return useMutation({
    mutationFn: async (draft: PlanDraft) => (await api.post<PlanView>('/leave-plans', draft)).data,
    onSuccess: invalidate,
  });
}

export type PlanDecision = 'approve' | 'reject' | 'cancel';

export function useDecidePlan() {
  const invalidate = useInvalidatePlans();
  return useMutation({
    mutationFn: async ({
      id,
      action,
      comment,
    }: {
      id: string;
      action: PlanDecision;
      comment?: string;
    }) =>
      (await api.post<PlanView>(`/leave-plans/${id}/${action}`, comment ? { comment } : {})).data,
    onSettled: invalidate,
  });
}
