'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Clock3, Loader2, LogIn, LogOut, MapPin } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { LocationStatus, TodayAttendanceView } from '@/lib/types';
import { LocationBadge } from './AttendancePage';

interface GeolocationResult {
  locationStatus: LocationStatus;
  lat?: number;
  lng?: number;
  accuracyM?: number;
}

function readBrowserLocation(policy: 'FLAG' | 'REQUIRE' | 'OFF'): Promise<GeolocationResult> {
  if (policy === 'OFF' || typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ locationStatus: 'UNAVAILABLE' });
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          locationStatus: 'OK',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
        }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) resolve({ locationStatus: 'DENIED' });
        else if (err.code === err.TIMEOUT) resolve({ locationStatus: 'TIMEOUT' });
        else resolve({ locationStatus: 'UNAVAILABLE' });
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function CheckInWidget({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();
  const [consentOpen, setConsentOpen] = useState(false);

  const today = useQuery({
    queryKey: qk.attendanceToday,
    queryFn: async () => (await api.get<TodayAttendanceView>('/attendance/today')).data,
    retry: false,
  });

  const stamp = useMutation({
    mutationFn: async (opts: { action: 'check-in' | 'check-out'; consent?: boolean }) => {
      const policy = today.data?.locationPolicy ?? 'OFF';
      const geo = await readBrowserLocation(policy);
      return (
        await api.post(`/attendance/${opts.action}`, {
          ...geo,
          ...(opts.consent ? { consent: true } : {}),
        })
      ).data;
    },
    onSuccess: (_, vars) => {
      toast.success(vars.action === 'check-in' ? 'Checked in for today' : 'Checked out for today');
      setConsentOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (today.isPending) {
    return compact ? null : <Skeleton className="h-32 rounded-xl" />;
  }
  if (today.isError || !today.data) {
    return compact ? null : (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Today&apos;s attendance</CardTitle>
          <CardDescription>{errorMessage(today.error)}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const data = today.data;
  if (!data.enabled) return null;

  const rec = data.record;
  const checkedIn = Boolean(rec);
  const checkedOut = Boolean(rec?.checkOutAt);

  const handleCheckIn = () => {
    if (data.consentRequired) {
      setConsentOpen(true);
      return;
    }
    stamp.mutate({ action: 'check-in' });
  };

  return (
    <>
      <Card className={compact ? 'mt-5' : undefined}>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
              <Clock3 className="size-5" aria-hidden />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-ink">Today&apos;s attendance</h2>
                <Badge variant="outline">{data.dayType}</Badge>
                {data.dayType === 'WFH' && data.wfhRequiresCheckIn && !checkedIn && (
                  <Badge className="bg-pending-tint text-pending-text hover:bg-pending-tint">
                    Check-in required for WFH
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {!checkedIn && `Target: ${formatMinutes(data.requiredMinutes)} today`}
                {checkedIn && !checkedOut && rec && (
                  <>Checked in at {format(parseISO(rec.checkInAt), 'h:mm a')}</>
                )}
                {checkedOut && rec?.checkOutAt && (
                  <>
                    Checked in {format(parseISO(rec.checkInAt), 'h:mm a')} · Checked out{' '}
                    {format(parseISO(rec.checkOutAt), 'h:mm a')}
                    {rec.workedMinutes !== null && ` (${formatMinutes(rec.workedMinutes)})`}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {rec && (
              <LocationBadge
                status={rec.checkInLocationStatus}
                lat={rec.checkInLat}
                lng={rec.checkInLng}
                accuracyM={rec.checkInAccuracyM}
              />
            )}
            {rec?.durationStatus && (
              <Badge
                variant="outline"
                className={
                  rec.durationStatus === 'EXACT'
                    ? 'border-approved/40 bg-approved-tint text-approved-text'
                    : rec.durationStatus === 'EXTRA'
                      ? 'border-wfh/40 bg-wfh-tint text-wfh-text'
                      : 'border-pending/40 bg-pending-tint text-pending-text'
                }
              >
                {rec.durationStatus}
              </Badge>
            )}
            {!checkedIn && (
              <Button className="h-11" disabled={stamp.isPending} onClick={handleCheckIn}>
                {stamp.isPending ? <Loader2 className="animate-spin" /> : <LogIn />} Check in
              </Button>
            )}
            {checkedIn && !checkedOut && (
              <Button
                variant="outline"
                className="h-11"
                disabled={stamp.isPending}
                onClick={() => stamp.mutate({ action: 'check-out' })}
              >
                {stamp.isPending ? <Loader2 className="animate-spin" /> : <LogOut />} Check out
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog open={consentOpen} onOpenChange={setConsentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="size-5 text-primary" aria-hidden /> Location notice
            </DialogTitle>
            <DialogDescription>
              Your location is recorded only at check-in and check-out per company policy (
              {data.locationPolicy}). Coordinates are automatically cleared after the retention
              window while keeping your attendance timestamps.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={() => setConsentOpen(false)}>
              Cancel
            </Button>
            <Button
              className="h-11"
              disabled={stamp.isPending}
              onClick={() => stamp.mutate({ action: 'check-in', consent: true })}
            >
              {stamp.isPending ? <Loader2 className="animate-spin" /> : <LogIn />} Agree &amp; check
              in
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
