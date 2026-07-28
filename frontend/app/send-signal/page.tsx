'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Loader2, SendHorizontal, Sparkles } from 'lucide-react'
import { fetchTask, submitSignal } from '@/lib/api'
import {
  DOMAIN_LABELS,
  PRIORITY_LABELS,
  SOURCE_LABELS,
} from '@/lib/mock-data'
import { formatLatency } from '@/lib/format'
import type {
  Domain,
  Priority,
  SignalPayload,
  SignalSource,
  Task,
  TaskStatus,
} from '@/lib/types'
import { PageHeader } from '@/components/page-header'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  ConfidenceBadge,
  StatusBadge,
  TierBadge,
} from '@/components/badges'
import { cn } from '@/lib/utils'

const SOURCES: SignalSource[] = [
  'pagerduty',
  'datadog',
  'slack',
  'jira',
  'salesforce',
]
const DOMAINS = (Object.keys(DOMAIN_LABELS) as Domain[]).filter(
  (d) => d !== 'unknown',
)
const PRIORITIES = Object.keys(PRIORITY_LABELS) as Priority[]

const SAMPLE: SignalPayload = {
  source: 'pagerduty',
  domain: 'incident_management',
  priority: 'critical',
  title: 'Checkout service returning elevated 5xx errors',
  body: 'Error rate on checkout-api jumped from 0.2% to 7.4% in the last 5 minutes. Multiple customers reporting failed payments. Suspect the recent deploy to us-east-1.',
}

const STAGES: { key: TaskStatus; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'processing', label: 'Processing' },
  { key: 'completed', label: 'Resolved' },
]

type Phase = 'idle' | 'submitting' | 'polling' | 'done' | 'error'

export default function SendSignalPage() {
  const [form, setForm] = useState<SignalPayload>(SAMPLE)
  const [phase, setPhase] = useState<Phase>('idle')
  const [taskId, setTaskId] = useState<string | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  useEffect(() => clearTimer, [])

  const poll = useCallback(async (id: string) => {
    try {
      const t = await fetchTask(id)
      setTask(t)
      if (
        t.status === 'completed' ||
        t.status === 'awaiting_human_review' ||
        t.status === 'failed'
      ) {
        setPhase('done')
        clearTimer()
        return
      }
      timer.current = setTimeout(() => poll(id), 900)
    } catch {
      setError('Failed to fetch task status.')
      setPhase('error')
      clearTimer()
    }
  }, [])

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      clearTimer()
      setPhase('submitting')
      setTask(null)
      setTaskId(null)
      setError(null)
      try {
        const res = await submitSignal(form)
        setTaskId(res.taskId)
        setPhase('polling')
        poll(res.taskId)
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to submit signal. Check the intake endpoint.',
        )
        setPhase('error')
      }
    },
    [form, poll],
  )

  const update = <K extends keyof SignalPayload>(
    key: K,
    value: SignalPayload[K],
  ) => setForm((f) => ({ ...f, [key]: value }))

  const busy = phase === 'submitting' || phase === 'polling'
  const currentStage: TaskStatus = task?.status ?? 'pending'
  const stageIndex =
    currentStage === 'processing'
      ? 1
      : currentStage === 'pending'
        ? 0
        : 2

  return (
    <div>
      <PageHeader
        title="Send a Signal"
        description="Submit an operational signal to the intake pipeline and watch it get classified, routed, and resolved in real time."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        {/* Form */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Signal payload</CardTitle>
              <CardDescription>POST to the intake endpoint</CardDescription>
            </div>
            <button
              type="button"
              onClick={() => setForm(SAMPLE)}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Sample
            </button>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Source">
                  <Select
                    value={form.source}
                    onChange={(v) => update('source', v as SignalSource)}
                    options={SOURCES.map((s) => ({
                      value: s,
                      label: SOURCE_LABELS[s],
                    }))}
                  />
                </Field>
                <Field label="Domain">
                  <Select
                    value={form.domain}
                    onChange={(v) => update('domain', v as Domain)}
                    options={DOMAINS.map((d) => ({
                      value: d,
                      label: DOMAIN_LABELS[d],
                    }))}
                  />
                </Field>
                <Field label="Priority">
                  <Select
                    value={form.priority}
                    onChange={(v) => update('priority', v as Priority)}
                    options={PRIORITIES.map((p) => ({
                      value: p,
                      label: PRIORITY_LABELS[p],
                    }))}
                  />
                </Field>
              </div>

              <Field label="Title">
                <input
                  value={form.title}
                  onChange={(e) => update('title', e.target.value)}
                  required
                  placeholder="Short summary of the signal"
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/20"
                />
              </Field>

              <Field label="Description">
                <textarea
                  value={form.body}
                  onChange={(e) => update('body', e.target.value)}
                  rows={5}
                  placeholder="Full context for the signal…"
                  className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/20"
                />
              </Field>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <SendHorizontal className="h-4 w-4" />
                )}
                {busy ? 'Processing…' : 'Submit signal'}
              </button>
            </form>
          </CardContent>
        </Card>

        {/* Result */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>Pipeline result</CardTitle>
              <CardDescription>
                Live status from intake to resolution
              </CardDescription>
            </div>
            {taskId ? (
              <span className="rounded-full bg-muted px-2.5 py-1 font-mono text-xs font-medium">
                {taskId}
              </span>
            ) : null}
          </CardHeader>

          <CardContent>
            {phase === 'idle' ? (
              <IdleState />
            ) : (
              <div className="space-y-6">
                <Stepper index={stageIndex} done={phase === 'done'} />

                {error ? (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    {error}
                  </div>
                ) : null}

                {task && phase === 'done' ? (
                  <ResultDetails task={task} />
                ) : (
                  <ProcessingState />
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  )
}

function Select({
  value,
  onChange,
  options,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/20"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

function Stepper({ index, done }: { index: number; done: boolean }) {
  return (
    <div className="flex items-center">
      {STAGES.map((stage, i) => {
        const active = i === index
        const complete = i < index || (done && i <= index)
        return (
          <div key={stage.key} className="flex flex-1 items-center last:flex-none">
            <div className="flex flex-col items-center gap-1.5">
              <span
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-full border text-xs font-medium transition-colors',
                  complete
                    ? 'border-success bg-success text-success-foreground'
                    : active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-muted text-muted-foreground',
                )}
              >
                {complete ? (
                  <Check className="h-4 w-4" />
                ) : active ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={cn(
                  'text-[11px] font-medium',
                  complete || active
                    ? 'text-foreground'
                    : 'text-muted-foreground',
                )}
              >
                {stage.label}
              </span>
            </div>
            {i < STAGES.length - 1 ? (
              <div
                className={cn(
                  'mx-2 h-0.5 flex-1 rounded-full transition-colors',
                  i < index ? 'bg-success' : 'bg-border',
                )}
              />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function ProcessingState() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border py-10 text-center">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <div>
        <p className="text-sm font-medium">Running the pipeline</p>
        <p className="text-xs text-muted-foreground">
          Classifying, routing to a model tier, enriching, and gating on
          confidence…
        </p>
      </div>
    </div>
  )
}

function ResultDetails({ task }: { task: Task }) {
  const isReview = task.status === 'awaiting_human_review'
  const isFailed = task.status === 'failed'
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric label="Status">
          <StatusBadge status={task.status} />
        </Metric>
        <Metric label="Model tier">
          <TierBadge tier={task.modelTier} />
        </Metric>
        <Metric label="Confidence">
          <ConfidenceBadge value={task.confidence} />
        </Metric>
        <Metric label="Latency">
          <span className="font-mono text-sm tabular-nums">
            {task.latencyMs > 0 ? formatLatency(task.latencyMs) : '—'}
          </span>
        </Metric>
      </div>

      <div
        className={cn(
          'rounded-lg border px-4 py-3 text-sm',
          isFailed
            ? 'border-destructive/30 bg-destructive/10 text-destructive'
            : isReview
              ? 'border-warning/30 bg-warning/10 text-warning-foreground'
              : 'border-success/30 bg-success/10 text-success',
        )}
      >
        {isFailed
          ? task.error || 'Pipeline failed while processing this signal.'
          : isReview
            ? 'Confidence fell below the auto-approval threshold — routed to the HITL queue for human review.'
            : 'Confidence cleared the gate — the generated action was auto-approved.'}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">
          Generated output
        </p>
        <pre className="overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">
          {task.actionOutput?.trim()
            ? task.actionOutput
            : JSON.stringify(
                {
                  task_id: task.id,
                  domain: task.domain,
                  priority: task.priority,
                  model_tier: task.modelTier,
                  confidence: Number(task.confidence.toFixed(2)),
                  status: task.status,
                  summary: task.summary,
                },
                null,
                2,
              )}
        </pre>
      </div>
    </div>
  )
}

function Metric({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <p className="mb-1 text-[11px] text-muted-foreground">{label}</p>
      {children}
    </div>
  )
}

function IdleState() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border py-14 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
        <SendHorizontal className="h-5 w-5" />
      </span>
      <div>
        <p className="text-sm font-medium">No signal submitted yet</p>
        <p className="mx-auto mt-0.5 max-w-xs text-xs text-muted-foreground text-pretty">
          Fill out the payload and submit to see the task ID, live processing
          stages, and the final routed result.
        </p>
      </div>
    </div>
  )
}
