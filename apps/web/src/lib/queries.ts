import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { getCompanyTimeZone, setCompanyTimeZone } from './time';
import type { AttendanceCalendar, CalendarMonth, LeaveType, Settings } from './types';

/** Query keys in one place so mutations can invalidate precisely. */
export const qk = {
  settings: ['settings'] as const,
  leaveTypes: (includeInactive = false) => ['leave-types', { includeInactive }] as const,
  calendar: (month: string) => ['calendar', month] as const,
  calendarAll: ['calendar'] as const,
  attendanceCalendar: (month: string) => ['attendance', 'calendar', month] as const,
  summary: ['dashboard', 'summary'] as const,
  presence: (date?: string) => ['dashboard', 'presence', date ?? 'today'] as const,
  dashboard: ['dashboard'] as const,
  myRequests: ['requests', 'mine'] as const,
  approvals: ['approvals'] as const,
  holidays: (year: number) => ['holidays', year] as const,
  holidaysAll: ['holidays'] as const,
  users: ['users'] as const,
  roles: ['roles'] as const,
  attendanceToday: ['attendance', 'today'] as const,
  attendanceMine: (month: string) => ['attendance', 'mine', month] as const,
  attendanceTeam: (date: string) => ['attendance', 'team', date] as const,
  myBalances: (year: number) => ['balances', 'mine', year] as const,
  myCompOff: ['comp-off', 'mine'] as const,
  compOffApprovals: (status: string) => ['comp-off', 'approvals', status] as const,
  profile: ['auth', 'profile'] as const,
};

const get = async <T>(url: string): Promise<T> => (await api.get<T>(url)).data;

/** The company time zone from the settings (IST until they load); re-renders when it arrives. */
export function useCompanyTimeZone(): string {
  const { data } = useSettings();
  return data?.companyTimezone ?? getCompanyTimeZone();
}

export function useSettings() {
  return useQuery({
    queryKey: qk.settings,
    queryFn: async () => {
      const settings = await get<Settings>('/settings');
      setCompanyTimeZone(settings.companyTimezone);
      return settings;
    },
    // Short: an Admin's change should reach open screens within about half a minute.
    staleTime: 30_000,
  });
}

export function useLeaveTypes(includeInactive = false) {
  return useQuery({
    queryKey: qk.leaveTypes(includeInactive),
    queryFn: () =>
      get<LeaveType[]>(`/leave-types${includeInactive ? '?includeInactive=true' : ''}`),
    staleTime: 5 * 60_000,
  });
}

/** My own attendance marks. Under the ['attendance'] key, so a check-in or check-out refreshes it. */
export function useAttendanceCalendar(month: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.attendanceCalendar(month),
    queryFn: () => get<AttendanceCalendar>(`/attendance/calendar?month=${month}`),
    enabled,
    placeholderData: (previous) => previous,
  });
}

export function useCalendar(month: string) {
  return useQuery({
    queryKey: qk.calendar(month),
    queryFn: () => get<CalendarMonth>(`/calendar?month=${month}`),
    placeholderData: (previous) => previous,
  });
}
