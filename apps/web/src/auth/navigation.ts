import {
  CalendarCheck2,
  CalendarDays,
  CalendarPlus,
  Clock3,
  LayoutDashboard,
  Mail,
  Settings,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Permission } from '@/lib/types';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** shown when the user holds ANY of these */
  anyOf: Permission[];
}

/**
 * The single source for navigation. The sidebar, bottom bar, page guards and the landing page
 * all derive from the user's permissions, so custom roles work automatically:
 *   Employee: Dashboard, Apply Leave
 *   HR:       Dashboard, Approvals, Holidays
 *   Admin:    Dashboard, Approvals, Holidays, Users, Roles, Settings, Email log
 * The navigation only hides links; the API is the real protection.
 * (Presence has no menu entry: it is opened from dashboard numbers.)
 */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, anyOf: ['dashboard.view'] },
  { href: '/apply', label: 'Apply Leave', icon: CalendarPlus, anyOf: ['leave.apply'] },
  { href: '/approvals', label: 'Approvals', icon: CalendarCheck2, anyOf: ['approvals.manage'] },
  {
    href: '/attendance',
    label: 'Attendance',
    icon: Clock3,
    anyOf: ['attendance.mark', 'attendance.view_all'],
  },
  { href: '/holidays', label: 'Holidays', icon: CalendarDays, anyOf: ['holidays.manage'] },
  { href: '/admin/users', label: 'Users', icon: Users, anyOf: ['users.manage'] },
  { href: '/admin/roles', label: 'Roles', icon: ShieldCheck, anyOf: ['roles.manage'] },
  { href: '/admin/settings', label: 'Settings', icon: Settings, anyOf: ['settings.manage'] },
  { href: '/admin/email', label: 'Email log', icon: Mail, anyOf: ['settings.manage'] },
];

export function navFor(permissions: readonly Permission[]): NavItem[] {
  return NAV_ITEMS.filter((item) => item.anyOf.some((p) => permissions.includes(p)));
}

/** Bottom tab bar: at most 5 slots; with more items, 4 + "More". */
export function splitForBottomBar(items: NavItem[]): { primary: NavItem[]; more: NavItem[] } {
  if (items.length <= 5) return { primary: items, more: [] };
  return { primary: items.slice(0, 4), more: items.slice(4) };
}

/** Where to send a user after login: the first page they may open. */
export function homePath(permissions: readonly Permission[]): string {
  return navFor(permissions)[0]?.href ?? '/no-access';
}

/** True when `pathname` is `href` or below it (for the active nav item). */
export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Only same-site, absolute paths are accepted as a post-login destination, so a crafted
 * ?next=https://evil.example cannot redirect users off the portal.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return null;
  if (next.startsWith('/login') || next.startsWith('/api')) return null;
  return next;
}
