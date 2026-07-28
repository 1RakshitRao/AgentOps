import { cn } from '@/lib/utils'
import { TIER_LABELS, PRIORITY_LABELS } from '@/lib/mock-data'
import type { ModelTier, Priority, TaskStatus } from '@/lib/types'

function Pill({
  children,
  className,
  dot,
}: {
  children: React.ReactNode
  className?: string
  dot?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        className,
      )}
    >
      {dot ? <span className={cn('h-1.5 w-1.5 rounded-full', dot)} /> : null}
      {children}
    </span>
  )
}

const STATUS_META: Record<
  TaskStatus,
  { label: string; className: string; dot: string }
> = {
  pending: {
    label: 'Pending',
    className: 'border-border bg-muted text-muted-foreground',
    dot: 'bg-muted-foreground',
  },
  processing: {
    label: 'Processing',
    className: 'border-primary/20 bg-primary/10 text-primary',
    dot: 'bg-primary animate-pulse',
  },
  completed: {
    label: 'Completed',
    className: 'border-success/25 bg-success/10 text-success',
    dot: 'bg-success',
  },
  awaiting_human_review: {
    label: 'Awaiting review',
    className: 'border-warning/30 bg-warning/15 text-warning-foreground',
    dot: 'bg-warning',
  },
  failed: {
    label: 'Failed',
    className: 'border-destructive/25 bg-destructive/10 text-destructive',
    dot: 'bg-destructive',
  },
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  const meta = STATUS_META[status]
  return (
    <Pill className={meta.className} dot={meta.dot}>
      {meta.label}
    </Pill>
  )
}

const PRIORITY_META: Record<Priority, string> = {
  critical: 'border-destructive/30 bg-destructive/10 text-destructive',
  high: 'border-warning/30 bg-warning/15 text-warning-foreground',
  medium: 'border-primary/20 bg-primary/10 text-primary',
  low: 'border-border bg-muted text-muted-foreground',
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <Pill className={PRIORITY_META[priority]}>
      {priority.toUpperCase()}
    </Pill>
  )
}

export function PriorityBadgeFull({ priority }: { priority: Priority }) {
  return (
    <Pill className={PRIORITY_META[priority]}>{PRIORITY_LABELS[priority]}</Pill>
  )
}

const TIER_META: Record<ModelTier, string> = {
  haiku: 'border-chart-1/30 bg-chart-1/10 text-chart-1',
  sonnet: 'border-chart-2/30 bg-chart-2/10 text-chart-2',
  opus: 'border-chart-3/40 bg-chart-3/15 text-chart-3',
}

const TIER_DOT: Record<ModelTier, string> = {
  haiku: 'bg-chart-1',
  sonnet: 'bg-chart-2',
  opus: 'bg-chart-3',
}

export function TierBadge({ tier }: { tier: ModelTier }) {
  return (
    <Pill className={TIER_META[tier]} dot={TIER_DOT[tier]}>
      {TIER_LABELS[tier]}
    </Pill>
  )
}

export function ConfidenceBadge({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  const tone =
    value >= 0.85
      ? 'text-success'
      : value >= 0.72
        ? 'text-primary'
        : 'text-warning-foreground'
  return (
    <span className={cn('font-mono text-sm font-medium tabular-nums', tone)}>
      {value > 0 ? `${pct}%` : '—'}
    </span>
  )
}
