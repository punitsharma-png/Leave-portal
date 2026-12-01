'use client';

import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Clock3, Download, MapPin } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { EmptyState, PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDay } from '@/lib/dates';
import { qk } from '@/lib/queries';
import type { LocationStatus, MyAttendanceView, TeamAttendanceView } from '@/lib/types';
import { CheckInWidget } from './CheckInWidget';

function fmtDuration(minutes: number | null): string {
  if (minutes === null) return '-';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function AttendancePage() {
  const { can } = useAuth();
  const canMark = can('attendance.mark');
  const canViewAll = can('attendance.view_all');
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [teamDate, setTeamDate] = useState(format(new Date(), 'yyyy-MM-dd'));

  const mine = useQuery({
    queryKey: qk.attendanceMine(month),
    queryFn: async () => (await api.get<MyAttendanceView>(`/attendance/mine?month=${month}`)).data,
    enabled: canMark,
  });

  const team = useQuery({
    queryKey: qk.attendanceTeam(teamDate),
    queryFn: async () =>
      (await api.get<TeamAttendanceView>(`/attendance/team?date=${teamDate}`)).data,
    enabled: canViewAll,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Attendance"
        description={
          canViewAll
            ? 'Monitor daily team check-ins and export monthly attendance summaries.'
            : 'Check in and out for the day and review your monthly worked hours.'
        }
        actions={
          canViewAll ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" className="h-11">
                <a href={`/api/reports/attendance?month=${month}&format=csv`} download>
                  <Download /> Export CSV
                </a>
              </Button>
              <Button asChild variant="outline" className="h-11">
                <a href={`/api/reports/attendance?month=${month}&format=xlsx`} download>
                  <Download /> Export Excel
                </a>
              </Button>
            </div>
          ) : undefined
        }
      />

      {canMark && <CheckInWidget />}

      {canMark && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">My monthly attendance</CardTitle>
              <CardDescription>Daily check-ins, check-outs, and worked hours</CardDescription>
            </div>
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="h-11 w-44"
              aria-label="Attendance month"
            />
          </CardHeader>
          <CardContent className="space-y-4">
            {mine.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : mine.data ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <Stat label="Worked" value={fmtDuration(mine.data.summary.workedMinutes)} />
                  <Stat label="Exact days" value={String(mine.data.summary.exactDays)} />
                  <Stat label="Extra days" value={String(mine.data.summary.extraDays)} />
                  <Stat label="Short days" value={String(mine.data.summary.shortDays)} />
                  <Stat label="Absent days" value={String(mine.data.summary.absentDays)} />
                </div>

                {mine.data.records.length === 0 ? (
                  <EmptyState icon={Clock3} title="No check-ins recorded for this month" />
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Day type</TableHead>
                          <TableHead>Check in</TableHead>
                          <TableHead>Check out</TableHead>
                          <TableHead>Worked</TableHead>
                          <TableHead>Location</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {mine.data.records.map((r) => (
                          <TableRow key={r.id}>
                            <TableCell className="font-medium">{fmtDay(r.date)}</TableCell>
                            <TableCell>{r.dayType}</TableCell>
                            <TableCell>{format(parseISO(r.checkInAt), 'h:mm a')}</TableCell>
                            <TableCell>
                              {r.checkOutAt ? format(parseISO(r.checkOutAt), 'h:mm a') : 'Active'}
                            </TableCell>
                            <TableCell className="tabular">
                              {fmtDuration(r.workedMinutes)}
                            </TableCell>
                            <TableCell>
                              <LocationBadge
                                status={r.checkInLocationStatus}
                                lat={r.checkInLat}
                                lng={r.checkInLng}
                                accuracyM={r.checkInAccuracyM}
                              />
                            </TableCell>
                            <TableCell>
                              {r.durationStatus ? (
                                <Badge variant="outline">{r.durationStatus}</Badge>
                              ) : (
                                '-'
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </>
            ) : null}
          </CardContent>
        </Card>
      )}

      {canViewAll && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Team attendance</CardTitle>
              <CardDescription>Daily check-in status for all active employees</CardDescription>
            </div>
            <Input
              type="date"
              value={teamDate}
              onChange={(e) => e.target.value && setTeamDate(e.target.value)}
              className="h-11 w-44"
              aria-label="Team attendance date"
            />
          </CardHeader>
          <CardContent>
            {team.isPending ? (
              <Skeleton className="h-40 w-full" />
            ) : team.data ? (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Check in</TableHead>
                      <TableHead>Check out</TableHead>
                      <TableHead>Worked</TableHead>
                      <TableHead>Location</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {team.data.rows.map((row) => (
                      <TableRow key={row.user.id}>
                        <TableCell>
                          <span className="font-medium text-ink">{row.user.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {row.user.empCode}
                          </span>
                        </TableCell>
                        <TableCell>{row.user.department ?? '-'}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{row.status.replace('_', ' ')}</Badge>
                        </TableCell>
                        <TableCell>
                          {row.record ? format(parseISO(row.record.checkInAt), 'h:mm a') : '-'}
                        </TableCell>
                        <TableCell>
                          {row.record?.checkOutAt
                            ? format(parseISO(row.record.checkOutAt), 'h:mm a')
                            : '-'}
                        </TableCell>
                        <TableCell className="tabular">
                          {fmtDuration(row.record?.workedMinutes ?? null)}
                        </TableCell>
                        <TableCell>
                          {row.record ? (
                            <LocationBadge
                              status={row.record.checkInLocationStatus}
                              lat={row.record.checkInLat}
                              lng={row.record.checkInLng}
                              accuracyM={row.record.checkInAccuracyM}
                            />
                          ) : (
                            '-'
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold text-ink tabular">{value}</p>
    </div>
  );
}

const LOCATION_STYLES: Record<LocationStatus, { label: string; className: string }> = {
  OK: { label: 'Location OK', className: 'border-approved/40 bg-approved-tint text-approved-text' },
  DENIED: { label: 'Location denied', className: 'border-primary/40 bg-secondary text-primary' },
  TIMEOUT: {
    label: 'Location timeout',
    className: 'border-pending/40 bg-pending-tint text-pending-text',
  },
  UNAVAILABLE: {
    label: 'Location unavailable',
    className: 'border-border bg-muted text-muted-foreground',
  },
};

export function LocationBadge({
  status,
  lat,
  lng,
  accuracyM,
}: {
  status: LocationStatus;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
}) {
  const style = LOCATION_STYLES[status];
  return (
    <div className="inline-flex flex-col items-start gap-0.5">
      <Badge variant="outline" className={style.className}>
        <MapPin className="size-3" aria-hidden />
        {style.label}
      </Badge>
      {lat !== null && lng !== null && (
        <span className="text-[11px] text-muted-foreground tabular">
          {lat.toFixed(4)}, {lng.toFixed(4)}
          {accuracyM !== null ? ` (±${Math.round(accuracyM)}m)` : ''}
        </span>
      )}
    </div>
  );
}
