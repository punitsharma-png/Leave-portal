import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  CircleDollarSign,
  HeartPulse,
  Home,
  type LucideIcon,
  Plane,
  SunMedium,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { sessionLabel } from '@/lib/dates';
import type { HalfDaySession, RequestStatus, RequestType } from '@/lib/types';
import { cn } from '@/lib/utils';

/** A badge with an icon and a word: status is never shown by colour alone. */
export function Tag({
  icon: Icon,
  className,
  children,
}: {
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Badge variant="outline" className={cn('gap-1 rounded-full font-medium', className)}>
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {children}
    </Badge>
  );
}

const STATUS: Record<RequestStatus, { label: string; icon: LucideIcon; className: string }> = {
  PENDING: {
    label: 'Pending',
    icon: Clock,
    className: 'border-pending/40 bg-pending-tint text-pending-text',
  },
  APPROVED: {
    label: 'Approved',
    icon: CheckCircle2,
    className: 'border-approved/40 bg-approved-tint text-approved-text',
  },
  REJECTED: {
    label: 'Rejected',
    icon: XCircle,
    className: 'border-gray-900 bg-gray-900 text-white',
  },
  CANCELLED: {
    label: 'Cancelled',
    icon: Ban,
    className: 'border-gray-300 bg-gray-100 text-gray-700',
  },
};

export function StatusBadge({ status }: { status: RequestStatus }) {
  const s = STATUS[status];
  return (
    <Tag icon={s.icon} className={s.className}>
      {s.label}
    </Tag>
  );
}

/** Icon per leave type (Sick / Casual / Unpaid), with a generic plane for anything else. */
export function leaveIcon(leaveType: string | null | undefined): LucideIcon {
  switch (leaveType) {
    case 'Sick':
      return HeartPulse;
    case 'Casual':
      return Plane;
    case 'Unpaid':
      return CircleDollarSign;
    default:
      return Plane;
  }
}

/** Sick / Casual / Unpaid / WFH, plus a "Half day AM/PM" tag. */
export function TypeBadge({
  type,
  leaveType,
  isHalfDay,
  halfDaySession,
}: {
  type: RequestType;
  leaveType?: string | null;
  isHalfDay?: boolean;
  halfDaySession?: HalfDaySession | null;
}) {
  const isLeave = type === 'LEAVE';
  const unpaid = isLeave && leaveType === 'Unpaid';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Tag
        icon={isLeave ? leaveIcon(leaveType) : Home}
        className={
          !isLeave
            ? 'border-wfh/30 bg-wfh-tint text-wfh-text'
            : unpaid
              ? 'border-gray-300 bg-gray-50 text-gray-700'
              : 'border-leave/30 bg-leave-tint text-leave-text'
        }
      >
        {isLeave ? (leaveType ?? 'Leave') : 'WFH'}
      </Tag>
      {isHalfDay && (
        <Tag icon={SunMedium} className="border-border bg-white text-ink">
          Half day {sessionLabel(halfDaySession ?? null)}
        </Tag>
      )}
    </span>
  );
}

/** Amber warning tag (WFH over the limit, over balance ...), always with an icon. */
export function WarningTag({ children }: { children: ReactNode }) {
  return (
    <Tag icon={AlertTriangle} className="border-pending/40 bg-pending-tint text-pending-text">
      {children}
    </Tag>
  );
}
