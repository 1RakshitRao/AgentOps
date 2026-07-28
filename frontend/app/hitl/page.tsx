'use client'

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, UserCheck } from 'lucide-react'
import { fetchHitlTasks, reviewTask } from '@/lib/api'
import type { HitlTask } from '@/lib/types'
import { PageHeader } from '@/components/page-header'
import { ReviewCard } from '@/components/review-card'

export default function HitlPage() {
  const [tasks, setTasks] = useState<HitlTask[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reviewed, setReviewed] = useState({ approved: 0, rejected: 0 })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchHitlTasks()
      setTasks(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load HITL queue')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleDecision = useCallback(
    async (id: string, decision: 'approve' | 'reject') => {
      try {
        await reviewTask(id, decision)
        setTasks((prev) => (prev ? prev.filter((t) => t.id !== id) : prev))
        setReviewed((r) => ({
          approved: r.approved + (decision === 'approve' ? 1 : 0),
          rejected: r.rejected + (decision === 'reject' ? 1 : 0),
        }))
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to submit review',
        )
      }
    },
    [],
  )

  const count = tasks?.length ?? 0

  return (
    <div>
      <PageHeader
        title="HITL Review Queue"
        description="Tasks the confidence gate escalated for human oversight before any action is taken."
      >
        <div className="hidden items-center gap-4 rounded-lg border border-border bg-card px-4 py-1.5 text-xs sm:flex">
          <span className="text-muted-foreground">
            Approved{' '}
            <span className="font-mono font-medium text-success">
              {reviewed.approved}
            </span>
          </span>
          <span className="text-muted-foreground">
            Rejected{' '}
            <span className="font-mono font-medium text-destructive">
              {reviewed.rejected}
            </span>
          </span>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium transition-colors hover:bg-muted"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </PageHeader>

      {error ? (
        <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {loading && !tasks ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-72 animate-pulse rounded-xl border border-border bg-muted/50"
            />
          ))}
        </div>
      ) : count === 0 ? (
        <EmptyState />
      ) : (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{count}</span> task
            {count === 1 ? '' : 's'} awaiting review
          </p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {tasks!.map((task) => (
              <ReviewCard
                key={task.id}
                task={task}
                onDecision={handleDecision}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-6 py-20 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success">
        <UserCheck className="h-6 w-6" />
      </span>
      <h2 className="mt-4 text-base font-semibold">Queue is clear</h2>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground text-pretty">
        No tasks are awaiting human review. The confidence gate is
        auto-resolving signals within threshold. New escalations will appear
        here automatically.
      </p>
    </div>
  )
}
