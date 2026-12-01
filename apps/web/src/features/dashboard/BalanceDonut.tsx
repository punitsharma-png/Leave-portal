'use client';

import { Label, Pie, PieChart } from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { formatNumber } from '@/lib/utils';
import { type BalanceSummary, REMAINING_COLOR, SERIES_COLORS } from './types';

/**
 * Paid leave this year: days used per type (Sick, Casual) plus what is left, with the total
 * remaining in the centre. Pending days count as taken. A table repeats every number, so the
 * chart is never colour-only.
 */
export function BalanceDonut({ balances, year }: { balances: BalanceSummary[]; year: number }) {
  const paid = balances.filter((b) => b.isPaid);
  const total = paid.reduce((t, b) => t + b.allocated + b.carriedForward, 0);
  const remaining = Math.max(
    0,
    paid.reduce((t, b) => t + b.remaining, 0),
  );
  const slices = [
    ...paid.map((b, i) => ({
      key: `type-${b.leaveTypeId}`,
      name: `${b.name} used`,
      value: b.used + b.pending,
      fill: SERIES_COLORS[i] ?? '#9CA3AF',
    })),
    { key: 'remaining', name: 'Remaining', value: remaining, fill: REMAINING_COLOR },
  ];
  const config = Object.fromEntries(
    slices.map((s) => [s.key, { label: s.name, color: s.fill }]),
  ) satisfies ChartConfig;
  const visible = slices.filter((s) => s.value > 0);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-base">Paid leave {year}</CardTitle>
        <CardDescription>
          {formatNumber(remaining)} of {formatNumber(total)} days remaining (pending counts as
          taken)
        </CardDescription>
      </CardHeader>
      <CardContent className="grid items-center gap-4 sm:grid-cols-[180px_1fr]">
        <ChartContainer
          config={config}
          className="mx-auto aspect-square h-44"
          role="img"
          aria-label={`Paid leave: ${formatNumber(remaining)} of ${formatNumber(total)} days remaining`}
        >
          <PieChart>
            <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="key" />} />
            <Pie
              data={visible.length > 0 ? visible : [{ ...slices[slices.length - 1], value: 1 }]}
              dataKey="value"
              nameKey="key"
              innerRadius={54}
              outerRadius={80}
              stroke="#ffffff"
              strokeWidth={2}
              isAnimationActive={false}
            >
              <Label
                content={({ viewBox }) =>
                  viewBox && 'cx' in viewBox && 'cy' in viewBox ? (
                    <text
                      x={viewBox.cx}
                      y={viewBox.cy}
                      textAnchor="middle"
                      dominantBaseline="middle"
                    >
                      <tspan
                        x={viewBox.cx}
                        y={(viewBox.cy ?? 0) - 6}
                        className="fill-ink text-2xl font-semibold"
                      >
                        {formatNumber(remaining)}
                      </tspan>
                      <tspan
                        x={viewBox.cx}
                        y={(viewBox.cy ?? 0) + 16}
                        className="fill-muted-foreground text-xs"
                      >
                        days left
                      </tspan>
                    </text>
                  ) : null
                }
              />
            </Pie>
          </PieChart>
        </ChartContainer>

        <table className="w-full text-sm" aria-label="Paid leave breakdown">
          <tbody>
            {slices.map((s) => (
              <tr key={s.key} className="border-b last:border-0">
                <td className="py-1.5 pr-2">
                  <span className="flex items-center gap-2 text-ink">
                    <span
                      className="size-3 shrink-0 rounded-sm border"
                      style={{ background: s.fill }}
                      aria-hidden
                    />
                    {s.name}
                  </span>
                </td>
                <td className="py-1.5 text-right tabular">{formatNumber(s.value)} days</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
