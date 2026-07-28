import {
  computeMetrics,
  generateHitlTasks,
  generateTasks,
  TIER_COST,
} from './mock-data'
import {
  mapBackendTask,
  mapHitlTask,
  mapIntakeResponse,
  mapMetricsBundle,
} from './mappers'
import type {
  HitlTask,
  IntakeResponse,
  Metrics,
  ModelTier,
  SignalPayload,
  Task,
  TaskStatus,
} from './types'

// ---------------------------------------------------------------------------
// Configuration — update endpoints in ONE place.
// Set NEXT_PUBLIC_API_BASE_URL to point at the real AgentOps backend.
// Mock fallback runs ONLY when the base URL is unset.
// When the base URL is set, request failures throw so wiring issues are visible.
// ---------------------------------------------------------------------------

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? ''

export const ENDPOINTS = {
  summary: () => `/metrics/summary`,
  costBreakdown: () => `/metrics/cost/breakdown`,
  routing: () => `/metrics/routing/distribution`,
  domains: () => `/metrics/domains`,
  recentTasks: () => `/metrics/tasks/recent`,
  hitlTasks: () => `/metrics/tasks/pending-hitl`,
  intake: () => `/intake/`,
  task: (id: string) => `/intake/task/${id}`,
  review: (id: string) => `/intake/task/${id}/review`,
} as const

/** Whether a live backend is configured. */
export const isLiveBackend = Boolean(API_BASE)

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_BASE) throw new Error('no-backend')
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: 'no-store',
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(
      `Request failed: ${res.status}${detail ? ` — ${detail}` : ''}`,
    )
  }
  return (await res.json()) as T
}

// ---------------------------------------------------------------------------
// Read endpoints
// ---------------------------------------------------------------------------

export async function fetchMetrics(): Promise<Metrics> {
  if (!API_BASE) {
    return computeMetrics(generateTasks(240, dayseed()))
  }

  const [summary, routing, domains, cost] = await Promise.all([
    request<Record<string, unknown>>(ENDPOINTS.summary()),
    request<Record<string, unknown>>(ENDPOINTS.routing()),
    request<Record<string, unknown>>(ENDPOINTS.domains()),
    request<Record<string, unknown>>(ENDPOINTS.costBreakdown()),
  ])

  return mapMetricsBundle({
    summary: summary as never,
    routing: routing as never,
    domains: domains as never,
    cost: cost as never,
  })
}

export async function fetchRecentTasks(limit = 12): Promise<Task[]> {
  if (!API_BASE) {
    return generateTasks(limit, jitterSeed()).sort(
      (a, b) => +new Date(b.createdAt) - +new Date(a.createdAt),
    )
  }

  const data = await request<{ tasks?: Record<string, unknown>[] }>(
    `${ENDPOINTS.recentTasks()}?limit=${limit}`,
  )
  return (data.tasks ?? []).map(mapBackendTask)
}

export async function fetchHitlTasks(): Promise<HitlTask[]> {
  if (!API_BASE) {
    return generateHitlTasks(dayseed())
  }

  const data = await request<{ tasks?: Record<string, unknown>[] }>(
    ENDPOINTS.hitlTasks(),
  )
  return (data.tasks ?? []).map(mapHitlTask)
}

export async function reviewTask(
  id: string,
  decision: 'approve' | 'reject',
): Promise<{ ok: boolean }> {
  if (!API_BASE) {
    await delay(450)
    return { ok: true }
  }

  await request(ENDPOINTS.review(id), {
    method: 'POST',
    body: JSON.stringify({
      task_id: id,
      reviewer_id: 'ui-reviewer',
      approved: decision === 'approve',
      notes: decision === 'approve' ? 'Approved from UI' : 'Rejected from UI',
    }),
  })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Intake + polling
// ---------------------------------------------------------------------------

export async function submitSignal(
  payload: SignalPayload,
): Promise<IntakeResponse> {
  if (!API_BASE) {
    return simulateIntake(payload)
  }

  const raw_content = [payload.title, payload.body]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n')

  const data = await request<Record<string, unknown>>(ENDPOINTS.intake(), {
    method: 'POST',
    body: JSON.stringify({
      source: payload.source,
      org_id: 'demo-org',
      raw_content,
      metadata: {
        ui_domain_hint: payload.domain,
        ui_priority_hint: payload.priority,
        title: payload.title,
      },
    }),
  })
  return mapIntakeResponse(data)
}

export async function fetchTask(id: string): Promise<Task> {
  if (!API_BASE) {
    return simulateTaskProgress(id)
  }

  const data = await request<Record<string, unknown>>(ENDPOINTS.task(id))
  return mapBackendTask(data)
}

// ---------------------------------------------------------------------------
// Simulated pipeline — used only when NEXT_PUBLIC_API_BASE_URL is unset
// ---------------------------------------------------------------------------

interface SimRecord {
  submittedAt: number
  payload: SignalPayload
  tier: ModelTier
  confidence: number
  latencyMs: number
  final: TaskStatus
}

const sim = new Map<string, SimRecord>()

function simulateIntake(payload: SignalPayload): IntakeResponse {
  const id = `TSK-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const tier: ModelTier =
    payload.priority === 'critical'
      ? 'opus'
      : payload.priority === 'high'
        ? 'sonnet'
        : 'haiku'
  const confidence =
    tier === 'opus' ? 0.94 : tier === 'sonnet' ? 0.88 : 0.8
  const rolledConfidence =
    Math.random() > 0.75 ? Math.min(confidence, 0.68) : confidence
  sim.set(id, {
    submittedAt: Date.now(),
    payload,
    tier,
    confidence: rolledConfidence,
    latencyMs: tier === 'opus' ? 2800 : tier === 'sonnet' ? 1500 : 700,
    final:
      rolledConfidence < 0.72 ? 'awaiting_human_review' : 'completed',
  })
  return { taskId: id, status: 'pending' }
}

function simulateTaskProgress(id: string): Task {
  const rec = sim.get(id)
  const now = Date.now()
  const elapsed = rec ? now - rec.submittedAt : 9999
  const tier = rec?.tier ?? 'sonnet'
  const confidence = rec?.confidence ?? 0.88

  let status: TaskStatus = 'pending'
  if (elapsed > 4200) status = rec?.final ?? 'completed'
  else if (elapsed > 1400) status = 'processing'

  return {
    id,
    source: rec?.payload.source ?? 'slack',
    domain: rec?.payload.domain ?? 'customer_support',
    priority: rec?.payload.priority ?? 'medium',
    status,
    modelTier: tier,
    confidence:
      status === 'completed' || status === 'awaiting_human_review'
        ? confidence
        : 0,
    latencyMs: status === 'pending' ? 0 : (rec?.latencyMs ?? 1500),
    costUsd: TIER_COST[tier],
    summary: rec?.payload.title ?? 'Incoming signal',
    createdAt: new Date(rec?.submittedAt ?? now).toISOString(),
    actionOutput:
      status === 'completed' || status === 'awaiting_human_review'
        ? `Simulated action for: ${rec?.payload.title ?? id}`
        : null,
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

function dayseed() {
  return Math.floor(Date.now() / (1000 * 60 * 60 * 24))
}

function jitterSeed() {
  return Math.floor(Date.now() / (1000 * 30))
}
