'use client'

import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts'
import type { RoutingDatum } from '@/lib/types'
import { formatUsd } from '@/lib/format'

const TIER_COLORS: Record<string, string> = {
  haiku: 'var(--chart-1)',
  sonnet: 'var(--chart-2)',
  opus: 'var(--chart-3)',
}

export function RoutingChart({ data }: { data: RoutingDatum[] }) {
  const total = data.reduce((s, d) => s + d.count, 0) || 1

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-6">
      <div className="relative h-40 w-40 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="count"
              nameKey="tier"
              innerRadius={52}
              outerRadius={78}
              paddingAngle={2}
              strokeWidth={0}
              startAngle={90}
              endAngle={-270}
            >
              {data.map((d) => (
                <Cell key={d.tier} fill={TIER_COLORS[d.tier]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums">{total}</span>
          <span className="text-[11px] text-muted-foreground">tasks routed</span>
        </div>
      </div>

      <ul className="flex-1 space-y-2.5">
        {data.map((d) => {
          const pct = Math.round((d.count / total) * 100)
          return (
            <li key={d.tier} className="flex items-center gap-3">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-sm"
                style={{ backgroundColor: TIER_COLORS[d.tier] }}
                aria-hidden
              />
              <span className="w-16 text-sm font-medium">{d.label}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: TIER_COLORS[d.tier],
                  }}
                />
              </div>
              <span className="w-9 text-right text-sm font-medium tabular-nums">
                {pct}%
              </span>
              <span className="w-16 text-right font-mono text-xs text-muted-foreground tabular-nums">
                {formatUsd(d.avgCost)}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
