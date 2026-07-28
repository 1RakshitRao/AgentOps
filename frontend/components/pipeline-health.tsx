import { CheckCheck, Cpu, Gauge, ShieldCheck } from 'lucide-react'
import { formatLatency, formatPercent } from '@/lib/format'
import type { Metrics } from '@/lib/types'

function HealthRow({
  icon: Icon,
  label,
  value,
  ratio,
  tone,
}: {
  icon: typeof Gauge
  label: string
  value: string
  ratio: number
  tone: string
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon className="h-4 w-4" />
          {label}
        </span>
        <span className="font-mono text-sm font-medium tabular-nums">
          {value}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${Math.min(100, ratio * 100)}%`, backgroundColor: tone }}
        />
      </div>
    </div>
  )
}

export function PipelineHealth({ metrics }: { metrics: Metrics }) {
  // normalize latency to a 0-1 scale where lower is "fuller/healthier"
  const latencyHealth = Math.max(0, 1 - metrics.avgLatencyMs / 4000)
  const cacheHitRate = metrics.cacheHitRate ?? 0

  return (
    <div className="space-y-4">
      <HealthRow
        icon={CheckCheck}
        label="Auto-resolve rate"
        value={formatPercent(metrics.autoResolveRate)}
        ratio={metrics.autoResolveRate}
        tone="var(--success)"
      />
      <HealthRow
        icon={ShieldCheck}
        label="Avg confidence"
        value={formatPercent(metrics.avgConfidence)}
        ratio={metrics.avgConfidence}
        tone="var(--primary)"
      />
      <HealthRow
        icon={Gauge}
        label="Avg latency"
        value={
          metrics.avgLatencyMs > 0
            ? formatLatency(metrics.avgLatencyMs)
            : '—'
        }
        ratio={metrics.avgLatencyMs > 0 ? latencyHealth : 0}
        tone="var(--chart-1)"
      />
      <HealthRow
        icon={Cpu}
        label="Cache hit rate"
        value={formatPercent(cacheHitRate)}
        ratio={cacheHitRate}
        tone="var(--chart-2)"
      />
    </div>
  )
}
