import {
  computeMetrics,
  generateHitlTasks,
  generateTasks,
  TIER_COST,
} from './mock-data'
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
// When unset (or a request fails) the layer transparently falls back to mock
// data so the product is always demoable.
// ---------------------------------------------------------------------------

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? ''

export const ENDPOINTS = {
  metrics: () => `/metrics`,
  recentTasks: () => `/tasks/recent`,
  hitlTasks: () => `/tasks/hitl`,
  intake: () => `/intake/`,
  task: (id: string) => `/tasks/${id}`,
  review: (id: string) => `/tasks/${id}/review`,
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
  if (!res.ok) throw new Error(`Request failed: ${res.status}`)
  return (await res.json()) as T
}

// ---------------------------------------------------------------------------
// Read endpoints (with mock fallback)
// ---------------------------------------------------------------------------

export async function fetchMetrics(): Promise<Metrics> {
  try {
    return await request<Metrics>(ENDPOINTS.metrics())
  } catch {
    return computeMetrics(generateTasks(240, dayseed()))
  }
}

export async function fetchRecentTasks(limit = 12): Promise<Task[]> {
  try {
    return await request<Task[]>(`${ENDPOINTS.recentTasks()}?limit=${limit}`)
  } catch {
    return generateTasks(limit, jitterSeed()).sort(
      (a, b) => +new Date(b.createdAt) - +new Date(a.createdAt),
    )
  }
}

export async function fetchHitlTasks(): Promise<HitlTask[]> {
  try {
    return await request<HitlTask[]>(ENDPOINTS.hitlTasks())
  } catch {
    return generateHitlTasks(dayseed())
  }
}

export async function reviewTask(
  id: string,
  decision: 'approve' | 'reject',
): Promise<{ ok: boolean }> {
  try {
    return await request<{ ok: boolean }>(ENDPOINTS.review(id), {
      method: 'POST',
      body: JSON.stringify({ decision }),
    })
  } catch {
    // Optimistically succeed in mock mode.
    await delay(450)
    return { ok: true }
  }
}

// ---------------------------------------------------------------------------
// Intake + polling (with simulated pipeline fallback)
// ---------------------------------------------------------------------------

export async function submitSignal(
  payload: SignalPayload,
): Promise<IntakeResponse> {
  try {
    return await request<IntakeResponse>(ENDPOINTS.intake(), {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  } catch {
    return simulateIntake(payload)
  }
}

export async function fetchTask(id: string): Promise<Task> {
  try {
    return await request<Task>(ENDPOINTS.task(id))
  } catch {
    return simulateTaskProgress(id)
  }
}

// ---------------------------------------------------------------------------
// Simulated pipeline — models the backend's stages over ~6s so the demo tool
// shows a realistic queued -> processing -> completed/awaiting_review flow.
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
    payload.priority === 'p1'
      ? 'opus'
      : payload.priority === 'p2'
        ? 'sonnet'
        : 'haiku'
  const confidence =
    tier === 'opus' ? 0.94 : tier === 'sonnet' ? 0.88 : 0.8
  // occasionally send low-confidence items to review
  const rolledConfidence =
    Math.random() > 0.75 ? Math.min(confidence, 0.68) : confidence
  sim.set(id, {
    submittedAt: Date.now(),
    payload,
    tier,
    confidence: rolledConfidence,
    latencyMs: tier === 'opus' ? 2800 : tier === 'sonnet' ? 1500 : 700,
    final: rolledConfidence < 0.72 ? 'awaiting_review' : 'completed',
  })
  return { taskId: id, status: 'queued' }
}

function simulateTaskProgress(id: string): Task {
  const rec = sim.get(id)
  const now = Date.now()
  const elapsed = rec ? now - rec.submittedAt : 9999
  const tier = rec?.tier ?? 'sonnet'
  const confidence = rec?.confidence ?? 0.88

  let status: TaskStatus = 'queued'
  if (elapsed > 4200) status = rec?.final ?? 'completed'
  else if (elapsed > 1400) status = 'processing'

  return {
    id,
    source: rec?.payload.source ?? 'slack',
    domain: rec?.payload.domain ?? 'support',
    priority: rec?.payload.priority ?? 'p3',
    status,
    modelTier: tier,
    confidence: status === 'completed' || status === 'awaiting_review' ? confidence : 0,
    latencyMs: status === 'queued' ? 0 : rec?.latencyMs ?? 1500,
    costUsd: TIER_COST[tier],
    summary: rec?.payload.title ?? 'Incoming signal',
    createdAt: new Date(rec?.submittedAt ?? now).toISOString(),
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

// stable per-day seed so aggregate metrics stay consistent across refreshes
function dayseed() {
  return Math.floor(Date.now() / (1000 * 60 * 60 * 24))
}

// changes each minute so the "live feed" gently rotates
function jitterSeed() {
  return Math.floor(Date.now() / (1000 * 30))
}
