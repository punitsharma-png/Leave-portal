'use client';

import { useQuery } from '@tanstack/react-query';
import { endOfMonth, format, subMonths } from 'date-fns';
import { BarChart3 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { EmptyState } from '@/components/page';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { toDate } from '@/lib/dates';
import { companyDay } from '@/lib/time';
import { useLeaveTypes } from '@/lib/queries';
import { hrefWith } from '@/lib/url';
import { formatNumber } from '@/lib/utils';
import { TREND_COLORS, type Trend } from './staff-types';

type Preset = '3' | '6' | '12' | 'year' | 'custom';
const PRESETS: { value: Preset; label: string }[] = [
  { value: '3', label: 'Last 3 months' },
  { value: '6', label: 'Last 6 months' },
  { value: '12', label: 'Last 12 months' },
  { value: 'year', label: 'This year' },
  { value: 'custom', label: 'Custom' },
];

const month = (d: Date): string => format(d, 'yyyy-MM');

/** `now` defaults to the company's current day (the server's date, not this computer's). */
export function rangeFor(preset: Preset, now: Date = toDate(companyDay())): { from: string; to: string } {
  if (preset === 'year') return { from: `${now.getFullYear()}-01`, to: month(now) };
  const n = preset === '3' ? 3 : preset === '12' ? 12 : 6;
  return { from: month(subMonths(now, n - 1)), to: month(now) };
}

/** Stable key for a series name, safe as a CSS custom property ("--color-<key>"). */
const keyOf = (series: string): string => `s${series.replace(/[^A-Za-z0-9]/g, '')}`;

/** Approved absence per month, stacked by type. Default: the last 6 months. */
export function TrendChart() {
  const router = useRouter();
  const [preset, setPreset] = useState<Preset>('6');
  const [custom, setCustom] = useState(() => rangeFor('6'));
  const range = preset === 'custom' ? custom : rangeFor(preset);
  const leaveTypes = useLeaveTypes();
  const invalidCustom = preset === 'custom' && custom.from > custom.to;
  const { data, isPending, isError } = useQuery({
    queryKey: ['dashboard', 'staff', 'trend', range.from, range.to],
    queryFn: async () =>
      (await api.get<Trend>(`/dashboard/staff/trend?from=${range.from}&to=${range.to}`)).data,
    placeholderData: (previous) => previous,
    enabled: !invalidCustom,
  });

  const config = useMemo<ChartConfig>(
    () =>
      Object.fromEntries(
        (data?.series ?? []).map((s, i) => [
          keyOf(s),
          { label: s, color: TREND_COLORS[i] ?? '#9CA3AF' },
        ]),
      ),
    [data?.series],
  );
  const rows = useMemo(
    () =>
      (data?.months ?? []).map((m) => ({
        month: m.month,
        label: format(toDate(`${m.month}-01`), 'MMM yy'),
        ...Object.fromEntries(Object.entries(m.values).map(([s, v]) => [keyOf(s), v])),
      })),
    [data?.months],
  );

  /** The approvals list behind one bar segment: approved requests of that type in that month. */
  const linkFor = (series: string, m: string): string => {
    const first = toDate(`${m}-01`);
    const q: Record<string, string> = {
      status: 'APPROVED',
      from: `${m}-01`,
      to: format(endOfMonth(first), 'yyyy-MM-dd'),
    };
    if (series === 'WFH') q.type = 'WFH';
    else {
      q.type = 'LEAVE';
      const id = leaveTypes.data?.find((t) => t.name === series)?.id;
      if (id) q.leaveTypeId = String(id);
    }
    return hrefWith('/approvals', q);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Absence by month</CardTitle>
        <CardDescription>
          Approved leave and WFH days (half day = 0.5). Click a bar to see the requests.
        </CardDescription>
        <CardAction>
          <Select value={preset} onValueChange={(v) => setPreset(v as Preset)}>
            <SelectTrigger className="h-11 w-40" aria-label="Date range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {PRESETS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {preset === 'custom' && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="trend-from">From</Label>
              <Input
                id="trend-from"
                type="month"
                className="h-11 w-44"
                value={custom.from}
                onChange={(e) =>
                  e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="trend-to">To</Label>
              <Input
                id="trend-to"
                type="month"
                className="h-11 w-44"
                value={custom.to}
                onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))}
              />
            </div>
            {invalidCustom && (
              <p className="text-sm text-destructive">“From” must be before “To”.</p>
            )}
          </div>
        )}

        {isPending ? (
          <Skeleton className="h-72 w-full" />
        ) : isError || !data ? (
          <EmptyState icon={BarChart3} title="Could not load the trend" />
        ) : (
          <>
            {/* Scrolls sideways on narrow screens instead of squeezing the bars. */}
            <div className="overflow-x-auto">
              <ChartContainer
                config={config}
                className="h-72 min-w-[560px] w-full"
                role="img"
                aria-label={`Absence by month, ${data.from} to ${data.to}`}
              >
                <BarChart data={rows} margin={{ left: -12, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
                  <YAxis tickLine={false} axisLine={false} allowDecimals={false} width={40} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  {data.series.map((s, i) => (
                    <Bar
                      key={s}
                      dataKey={keyOf(s)}
                      name={s}
                      stackId="absence"
                      fill={`var(--color-${keyOf(s)})`}
                      stroke="#ffffff"
                      strokeWidth={2}
                      radius={i === data.series.length - 1 ? [4, 4, 0, 0] : 0}
                      className="cursor-pointer"
                      onClick={(entry: { payload?: { month?: string } }) => {
                        const m = entry.payload?.month;
                        if (m) router.push(linkFor(s, m));
                      }}
                    />
                  ))}
                </BarChart>
              </ChartContainer>
            </div>

            <details className="rounded-md border">
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                Show as table
              </summary>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Approved absence days by month and type</caption>
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th scope="col" className="px-3 py-2 font-medium">
                        Month
                      </th>
                      {data.series.map((s) => (
                        <th key={s} scope="col" className="px-3 py-2 text-right font-medium">
                          {s}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.months.map((m) => (
                      <tr key={m.month} className="border-b last:border-0">
                        <th scope="row" className="px-3 py-2 text-left font-medium">
                          {format(toDate(`${m.month}-01`), 'MMMM yyyy')}
                        </th>
                        {data.series.map((s) => (
                          <td key={s} className="px-3 py-2 text-right tabular">
                            {(m.values[s] ?? 0) > 0 ? (
                              <Link
                                className="inline-flex min-h-11 min-w-11 items-center justify-end underline-offset-2 hover:underline"
                                href={linkFor(s, m.month)}
                              >
                                {formatNumber(m.values[s] ?? 0)}
                              </Link>
                            ) : (
                              '0'
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}
