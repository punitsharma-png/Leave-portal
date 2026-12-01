'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarOff, PartyPopper, Search, Users } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@/components/page';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { KIND_META, PeopleList, type PresenceKind, filterPeople } from '@/features/presence/people';
import { api } from '@/lib/api';
import { fmtLong } from '@/lib/dates';
import { qk } from '@/lib/queries';
import type { Presence } from './types';

const ALL = '__all__';
const KINDS: PresenceKind[] = ['inOffice', 'wfh', 'onLeave'];

/** Today's presence: In office / WFH / On leave tabs, with search and a department filter. */
export function PresencePanel() {
  const { data, isPending, isError } = useQuery({
    queryKey: qk.presence(),
    queryFn: async () => (await api.get<Presence>('/dashboard/presence')).data,
  });
  const [tab, setTab] = useState<PresenceKind>('inOffice');
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState(ALL);
  const dept = department === ALL ? '' : department;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <CardTitle className="text-base">Today&apos;s presence</CardTitle>
        <CardDescription>{data ? fmtLong(data.date) : ' '}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : isError || !data ? (
          <EmptyState
            icon={Users}
            title="Could not load presence"
            description="Please refresh the page."
          />
        ) : data.status !== 'WORKING' ? (
          <EmptyState
            icon={data.status === 'HOLIDAY' ? PartyPopper : CalendarOff}
            title={data.status === 'HOLIDAY' ? `Holiday: ${data.holiday ?? ''}` : 'Weekend'}
            description="The office is closed today."
          />
        ) : (
          <Tabs value={tab} onValueChange={(v) => setTab(v as PresenceKind)}>
            <TabsList className="h-11 w-full justify-start overflow-x-auto sm:w-auto">
              {KINDS.map((k) => {
                const Icon = KIND_META[k].icon;
                return (
                  <TabsTrigger key={k} value={k} className="flex-none px-3 sm:flex-1">
                    <Icon className="size-4" aria-hidden /> {KIND_META[k].label} ({data[k].length})
                  </TabsTrigger>
                );
              })}
            </TabsList>

            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_190px]">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name or code"
                  aria-label="Search people"
                  className="h-11 pl-9"
                />
              </div>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger className="h-11 w-full" aria-label="Filter by department">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All departments</SelectItem>
                  {data.departments.map((d) => (
                    <SelectItem key={d} value={d}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {KINDS.map((k) => (
              <TabsContent key={k} value={k}>
                <PeopleList people={filterPeople(data[k], search, dept)} kind={k} />
              </TabsContent>
            ))}
          </Tabs>
        )}
      </CardContent>
    </Card>
  );
}
