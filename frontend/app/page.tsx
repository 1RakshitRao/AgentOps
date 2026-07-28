'use client'

import { useCallback } from 'react'
import {
  CircleDollarSign,
  Inbox,
  Layers,
  RefreshCw,
  TrendingDown,
} from 'lucide-react'
import { fetchMetrics, fetchRecentTasks, isLiveBackend } from '@/lib/api'
import type { Metrics, Task } from '@/lib/types'
import { usePolling } from '@/hooks/use-polling'
import { formatNumber, formatPercent, formatUsd } from '@/lib/format'
import { PageHeader } from '@/components/page-header'
import { StatCard } from '@/components/stat-card'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { RoutingChart } from '@/components/charts/routing-chart'
import { DomainChart } from '@/components/charts/domain-chart'
import { PipelineHealth } from '@/components/pipeline-health'
import { TaskTable } from '@/components/task-table'

const loadDashboard = () =>
  Promise.all([fetchMetrics(), fetchRecentTasks(12)]).then(
    ([metrics, tasks]) => ({ metrics, tasks }),
  )

export default function DashboardPage() {
  const loader = useCallback(loadDashboard, [])
  const { data, ready, loading, refresh, error } = usePolling<{
    metrics: Metrics
    tasks: Task[]
  }>(loader, 8000)

  const metrics = data?.metrics
  const tasks = data?.tasks ?? []

  return (
    <div>
      <PageHeader
        title="Operations Dashboard"
        description="Real-time view of agentic signal processing, model routing, and cost efficiency."
      >
        <span className="hidden items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground sm:flex">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
          </span>
          {isLiveBackend ? 'Live backend' : 'Simulated data'}
        </span>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium transition-colors hover:bg-muted"
        >
          <RefreshCw
            className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
          />
          Refresh
        </button>
      </PageHeader>

      {error ? (
        <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Failed to load live metrics: {error.message}
        </div>
      ) : null}

      {/* Top stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total tasks processed"
          value={metrics ? formatNumber(metrics.totalTasks) : '—'}
          hint="Across all connected sources"
          icon={Layers}
          tone="primary"
          loading={!ready}
        />
        <StatCard
          label="Total cost"
          value={metrics ? formatUsd(metrics.totalCostUsd, { compact: true }) : '—'}
          hint={
            metrics
              ? `vs ${formatUsd(metrics.opusOnlyCostUsd, { compact: true })} Opus-only`
              : undefined
          }
          icon={CircleDollarSign}
          tone="neutral"
          loading={!ready}
        />
        <StatCard
          label="Estimated savings"
          value={
            metrics ? formatUsd(metrics.estimatedSavingsUsd, { compact: true }) : '—'
          }
          hint={
            metrics
              ? `${formatPercent(
                  metrics.estimatedSavingsUsd / (metrics.opusOnlyCostUsd || 1),
                )} saved vs always-Opus`
              : undefined
          }
          icon={TrendingDown}
          tone="success"
          loading={!ready}
        />
        <StatCard
          label="HITL backlog"
          value={metrics ? formatNumber(metrics.hitlBacklog) : '—'}
          hint="Awaiting human review"
          icon={Inbox}
          tone="warning"
          loading={!ready}
        />
      </div>

      {/* Charts row */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <div>
              <CardTitle>Model routing</CardTitle>
              <CardDescription>Distribution across model tiers</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {metrics ? (
              <RoutingChart data={metrics.routing} />
            ) : (
              <ChartSkeleton />
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader>
            <div>
              <CardTitle>Domain breakdown</CardTitle>
              <CardDescription>Tasks by operational domain</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {metrics ? <DomainChart data={metrics.domains} /> : <ChartSkeleton />}
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader>
            <div>
              <CardTitle>Pipeline health</CardTitle>
              <CardDescription>Classification → action → gating</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {metrics ? <PipelineHealth metrics={metrics} /> : <ChartSkeleton />}
          </CardContent>
        </Card>
      </div>

      {/* Live feed */}
      <Card className="mt-4">
        <CardHeader>
          <div>
            <CardTitle>Live task feed</CardTitle>
            <CardDescription>
              Most recent signals processed by the pipeline
            </CardDescription>
          </div>
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
            Auto-refresh · 8s
          </span>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {ready ? (
            <TaskTable tasks={tasks} />
          ) : (
            <div className="space-y-2 px-5 pb-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-12 animate-pulse rounded-md bg-muted"
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function ChartSkeleton() {
  return <div className="h-40 w-full animate-pulse rounded-lg bg-muted" />
}
