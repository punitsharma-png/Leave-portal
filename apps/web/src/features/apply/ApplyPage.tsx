'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/page';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TeamCalendar } from '@/features/calendar/TeamCalendar';
import { CompOffClaimPanel } from '@/features/comp-off/CompOffClaimPanel';
import { MyPlans } from '@/features/plans/MyPlans';
import { PlanBuilder } from '@/features/plans/PlanBuilder';
import { useSettings } from '@/lib/queries';
import type { MyRequestView } from '@/lib/types';
import { useUrlFilters } from '@/lib/url';
import { ApplyForm } from './ApplyForm';
import { MyRequests } from './MyRequests';

/**
 * Employees only (the route redirects HR / Admin staff accounts away). Two tabs: a single
 * request, or a planned leave mixing Leave / WFH / Office days (when the setting allows it).
 */
export function ApplyPage() {
  const [editing, setEditing] = useState<MyRequestView | null>(null);
  const settings = useSettings();
  const { values, set } = useUrlFilters(['tab'] as const);
  const plansEnabled = settings.data?.plannedLeaveEnabled ?? false;
  const compOffEnabled = settings.data?.compOffEnabled ?? false;
  const tab =
    compOffEnabled && values.tab === 'comp-off'
      ? 'comp-off'
      : plansEnabled && values.tab === 'plan'
        ? 'plan'
        : 'single';

  return (
    <>
      <PageHeader
        title="Apply leave / WFH"
        description="Sick, Casual or Unpaid leave, work from home or a half day. Check your balance and track your requests."
      />
      {(plansEnabled || compOffEnabled) && (
        <Tabs
          value={tab}
          onValueChange={(v) => set({ tab: v === 'single' ? null : v })}
          className="mb-4"
        >
          <TabsList className="h-11 w-full max-w-full justify-start overflow-x-auto sm:w-auto">
            <TabsTrigger value="single" className="flex-1 px-2 text-[13px] sm:px-4 sm:text-sm">
              Single request
            </TabsTrigger>
            {plansEnabled && (
              <TabsTrigger value="plan" className="flex-1 px-2 text-[13px] sm:px-4 sm:text-sm">
                Planned leave
              </TabsTrigger>
            )}
            {compOffEnabled && (
              <TabsTrigger value="comp-off" className="flex-1 px-2 text-[13px] sm:px-4 sm:text-sm">
                Comp-off
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      )}
      {tab === 'comp-off' ? (
        <CompOffClaimPanel />
      ) : tab === 'plan' ? (
        <div className="space-y-5">
          <PlanBuilder />
          <MyPlans />
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <ApplyForm editing={editing} onDone={() => setEditing(null)} />
          <MyRequests
            onEdit={(r) => {
              setEditing(r);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </div>
      )}
      <div className="mt-5">
        <TeamCalendar title="Team calendar" />
      </div>
    </>
  );
}
