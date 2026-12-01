'use client';

import { Building2, Home, Plane, SunMedium } from 'lucide-react';
import { Tag, leaveIcon } from '@/components/status';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { sessionLabel } from '@/lib/dates';
import { initials } from '@/lib/utils';
import type { PresencePerson } from '@/features/dashboard/types';

export type PresenceKind = 'inOffice' | 'wfh' | 'onLeave';

export const KIND_META: Record<
  PresenceKind,
  { label: string; icon: typeof Building2; empty: string }
> = {
  inOffice: { label: 'In office', icon: Building2, empty: 'Nobody matches in office.' },
  wfh: { label: 'WFH', icon: Home, empty: 'Nobody is working from home.' },
  onLeave: { label: 'On leave', icon: Plane, empty: 'Nobody is on leave.' },
};

/** Status shown as an icon + word, never colour alone; half days carry an AM/PM tag. */
export function PresenceTags({ person, kind }: { person: PresencePerson; kind: PresenceKind }) {
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {kind === 'inOffice' && (
        <Tag icon={Building2} className="border-approved/40 bg-approved-tint text-approved-text">
          In office
        </Tag>
      )}
      {kind === 'wfh' && (
        <Tag icon={Home} className="border-wfh/30 bg-wfh-tint text-wfh-text">
          WFH
        </Tag>
      )}
      {kind === 'onLeave' && (
        <Tag
          icon={leaveIcon(person.leaveType)}
          className="border-leave/30 bg-leave-tint text-leave-text"
        >
          {person.leaveType ?? 'Leave'}
        </Tag>
      )}
      {person.isHalfDay && (
        <Tag icon={SunMedium} className="border-border bg-white text-ink">
          {sessionLabel(person.halfDaySession ?? null)}
        </Tag>
      )}
    </span>
  );
}

export function PeopleList({ people, kind }: { people: PresencePerson[]; kind: PresenceKind }) {
  if (people.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">{KIND_META[kind].empty}</p>
    );
  }
  return (
    <ul className="max-h-80 divide-y overflow-y-auto">
      {people.map((p) => (
        <li key={`${p.id}-${kind}`} className="flex min-h-12 items-center gap-3 py-2">
          <Avatar className="size-9">
            <AvatarFallback className="text-xs font-semibold">{initials(p.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink">{p.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {p.empCode}
              {p.department ? ` · ${p.department}` : ''}
            </p>
          </div>
          <PresenceTags person={p} kind={kind} />
        </li>
      ))}
    </ul>
  );
}

/** Case-insensitive name / code search plus a department filter. */
export function filterPeople(
  people: PresencePerson[],
  search: string,
  department: string,
): PresencePerson[] {
  const q = search.trim().toLowerCase();
  return people.filter(
    (p) =>
      (!department || p.department === department) &&
      (!q || p.name.toLowerCase().includes(q) || p.empCode.toLowerCase().includes(q)),
  );
}
