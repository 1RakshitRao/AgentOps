'use client'

import { useState } from 'react'
import { AlertTriangle, Check, Loader2, X } from 'lucide-react'
import { DOMAIN_LABELS, SOURCE_LABELS } from '@/lib/mock-data'
import { timeAgo } from '@/lib/format'
import type { HitlTask } from '@/lib/types'
import { Card } from '@/components/ui/card'
import {
  ConfidenceBadge,
  PriorityBadgeFull,
  TierBadge,
} from '@/components/badges'

interface ReviewCardProps {
  task: HitlTask
  onDecision: (id: string, decision: 'approve' | 'reject') => Promise<void>
}

export function ReviewCard({ task, onDecision }: ReviewCardProps) {
  const [pending, setPending] = useState<null | 'approve' | 'reject'>(null)

  async function handle(decision: 'approve' | 'reject') {
    setPending(decision)
    try {
      await onDecision(task.id, decision)
    } finally {
      setPending(null)
    }
  }

  const busy = pending !== null

  return (
    <Card className="flex flex-col p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-medium text-muted-foreground">
              {task.id}
            </span>
            <span className="text-xs text-muted-foreground">
              {SOURCE_LABELS[task.source]} · {timeAgo(task.createdAt)}
            </span>
          </div>
          <p className="mt-1.5 text-sm font-medium text-foreground text-pretty">
            {task.summary}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium">
            {DOMAIN_LABELS[task.domain]}
          </span>
          <PriorityBadgeFull priority={task.priority} />
        </div>
      </div>

      {/* Meta row */}
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Model</span>
          <TierBadge tier={task.modelTier} />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Confidence</span>
          <ConfidenceBadge value={task.confidence} />
        </div>
      </div>

      {/* Reason */}
      <div className="mt-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-foreground" />
        <div>
          <p className="text-xs font-medium text-warning-foreground">
            Routed for review
          </p>
          <p className="text-xs text-warning-foreground/80">
            {task.reviewReason}
          </p>
        </div>
      </div>

      {/* Extracted output preview */}
      <div className="mt-3">
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">
          Extracted output preview
        </p>
        <pre className="max-h-44 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed text-foreground">
          {task.extractedOutput}
        </pre>
      </div>

      {/* Actions */}
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => handle('approve')}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-success px-3 py-2 text-sm font-medium text-success-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {pending === 'approve' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => handle('reject')}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
        >
          {pending === 'reject' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <X className="h-4 w-4" />
          )}
          Reject
        </button>
      </div>
    </Card>
  )
}
