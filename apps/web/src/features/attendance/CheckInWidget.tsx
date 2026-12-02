'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock3, Loader2, LogIn, LogOut, MapPin } from 'lucide-react';
import { useRef, useState } from 'react';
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
import { api, errorMessage, errorStatus } from '@/lib/api';
import { qk, useCompanyTimeZone } from '@/lib/queries';
import { formatMinutes, formatTime, syncServerClock } from '@/lib/time';
import type { AttendanceRecordView, LocationStatus, TodayAttendanceView } from '@/lib/types';
import { LocationBadge } from './AttendancePage';
import { CheckoutConfirmDialog } from './CheckoutConfirmDialog';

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

/** "Checked out at 6:45 PM · Worked 8h 12m · 12 min extra" */
function checkoutMessage(record: AttendanceRecordView, zone: string): string {
  const parts = [
    `Checked out at ${record.checkOutAt ? formatTime(record.checkOutAt, zone) : 'now'}`,
  ];
  if (record.workedMinutes !== null) parts.push(`Worked ${formatMinutes(record.workedMinutes)}`);
  const variance = record.varianceMinutes ?? 0;
  if (record.durationStatus === 'EXTRA' && variance > 0) parts.push(`${variance} min extra`);
  if (record.durationStatus === 'SHORT' && variance < 0) parts.push(`${-variance} min short`);
  return parts.join(' · ');
}

export function CheckInWidget({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();
  const zone = useCompanyTimeZone();
  const [consentOpen, setConsentOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  // Set at once on the first click: a quick double click can never send two check-outs.
  const checkoutInFlight = useRef(false);
  const checkoutButton = useRef<HTMLButtonElement>(null);

  const today = useQuery({
    queryKey: qk.attendanceToday,
    queryFn: async () => {
      const data = (await api.get<TodayAttendanceView>('/attendance/today')).data;
      // The server's clock, to the millisecond: "now" on this page is measured from it.
      syncServerClock(Date.parse(data.serverNow));
      return data;
    },
    retry: false,
  });

  const stamp = useMutation({
    mutationFn: async (opts: { action: 'check-in' | 'check-out'; consent?: boolean }) => {
      const policy = today.data?.locationPolicy ?? 'OFF';
      const geo = await readBrowserLocation(policy);
      return (
        await api.post<AttendanceRecordView>(`/attendance/${opts.action}`, {
          ...geo,
          ...(opts.consent ? { consent: true } : {}),
        })
      ).data;
    },
    onSuccess: (record, vars) => {
      if (vars.action === 'check-in') toast.success('Checked in for today');
      else toast.success(checkoutMessage(record, zone));
      setConsentOpen(false);
      setCheckoutOpen(false);
      // The attendance state, the monthly table and summary, and the calendar.
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
    },
    onError: (err, vars) => {
      if (vars.action === 'check-out' && errorStatus(err) === 409) {
        // Already checked out (say, on another device): show what the server has.
        setCheckoutOpen(false);
        void queryClient.invalidateQueries({ queryKey: ['attendance'] });
        void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
        toast.info(errorMessage(err));
        return;
      }
      // The dialog stays open and the buttons come back, so the person can try again.
      toast.error(errorMessage(err));
    },
    onSettled: (_data, _err, vars) => {
      if (vars.action === 'check-out') checkoutInFlight.current = false;
    },
  });

  const confirmCheckout = () => {
    if (checkoutInFlight.current || stamp.isPending) return;
    checkoutInFlight.current = true;
    stamp.mutate({ action: 'check-out' });
  };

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
                  <>Checked in at {formatTime(rec.checkInAt, zone)}</>
                )}
                {checkedOut && rec?.checkOutAt && (
                  <>
                    Checked in {formatTime(rec.checkInAt, zone)} · Checked out{' '}
                    {formatTime(rec.checkOutAt, zone)}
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
                ref={checkoutButton}
                onClick={() => setCheckoutOpen(true)}
              >
                <LogOut /> Check out
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {rec && (
        <CheckoutConfirmDialog
          open={checkoutOpen}
          checkInAt={rec.checkInAt}
          requiredMinutes={data.requiredMinutes}
          pending={stamp.isPending}
          returnFocusTo={checkoutButton}
          onConfirm={confirmCheckout}
          onCancel={() => setCheckoutOpen(false)}
        />
      )}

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
