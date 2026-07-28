import type {
  Domain,
  HitlTask,
  Metrics,
  ModelTier,
  Priority,
  SignalSource,
  Task,
  TaskStatus,
} from './types'

// ---------------------------------------------------------------------------
// Static label + cost tables
// ---------------------------------------------------------------------------

export const DOMAIN_LABELS: Record<Domain, string> = {
  incident: 'Incident',
  observability: 'Observability',
  support: 'Support',
  engineering: 'Engineering',
  sales: 'Sales',
}

export const SOURCE_LABELS: Record<SignalSource, string> = {
  pagerduty: 'PagerDuty',
  datadog: 'Datadog',
  slack: 'Slack',
  jira: 'Jira',
  salesforce: 'Salesforce',
}

export const TIER_LABELS: Record<ModelTier, string> = {
  haiku: 'Haiku',
  sonnet: 'Sonnet',
  opus: 'Opus',
}

// approximate blended $/task by tier
export const TIER_COST: Record<ModelTier, number> = {
  haiku: 0.004,
  sonnet: 0.028,
  opus: 0.11,
}

export const PRIORITY_LABELS: Record<Priority, string> = {
  p1: 'P1 · Critical',
  p2: 'P2 · High',
  p3: 'P3 · Medium',
  p4: 'P4 · Low',
}

const DOMAINS: Domain[] = [
  'incident',
  'observability',
  'support',
  'engineering',
  'sales',
]
const SOURCES: SignalSource[] = [
  'pagerduty',
  'datadog',
  'slack',
  'jira',
  'salesforce',
]
const PRIORITIES: Priority[] = ['p1', 'p2', 'p3', 'p4']

const SUMMARIES: Record<Domain, string[]> = {
  incident: [
    'API gateway latency breaching SLO in us-east-1',
    'Elevated 5xx rate on checkout service',
    'Database connection pool exhausted on primary',
    'Payment webhook delivery failures spiking',
  ],
  observability: [
    'Memory saturation on ingestion workers',
    'Anomalous traffic pattern detected on edge',
    'Disk utilization trending toward capacity',
    'p99 latency regression after latest deploy',
  ],
  support: [
    'Customer unable to reset MFA device',
    'Bulk export stuck in pending for enterprise tenant',
    'Billing discrepancy reported on annual plan',
    'SSO login loop affecting multiple users',
  ],
  engineering: [
    'Flaky integration test blocking release train',
    'Dependency CVE flagged in build pipeline',
    'Feature flag rollout stuck at 50 percent',
    'Migration script timing out on large table',
  ],
  sales: [
    'Expansion opportunity flagged on strategic account',
    'Trial account hit usage ceiling, upsell signal',
    'Renewal risk detected from support sentiment',
    'Lead routing misconfiguration in territory rules',
  ],
}

const REVIEW_REASONS = [
  'Confidence below auto-approval threshold',
  'High-impact action requires human sign-off',
  'Ambiguous classification across two domains',
  'Proposed action touches production infrastructure',
  'Customer-facing communication needs approval',
]

// ---------------------------------------------------------------------------
// Deterministic-ish PRNG so refreshes look "live" but stable per seed
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  return function () {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(rng: () => number, arr: T[]): T {
  return arr[Math.floor(rng() * arr.length)]
}

// Route to a tier weighted toward cheaper models, biased by priority.
function routeTier(rng: () => number, priority: Priority): ModelTier {
  const r = rng()
  if (priority === 'p1') {
    if (r < 0.15) return 'haiku'
    if (r < 0.55) return 'sonnet'
    return 'opus'
  }
  if (priority === 'p2') {
    if (r < 0.4) return 'haiku'
    if (r < 0.85) return 'sonnet'
    return 'opus'
  }
  if (r < 0.7) return 'haiku'
  if (r < 0.95) return 'sonnet'
  return 'opus'
}

function makeTask(rng: () => number, index: number, now: number): Task {
  const domain = pick(rng, DOMAINS)
  const priority = pick(rng, PRIORITIES)
  const tier = routeTier(rng, priority)
  const baseConfidence =
    tier === 'opus' ? 0.9 : tier === 'sonnet' ? 0.86 : 0.82
  const confidence = Math.min(
    0.99,
    Math.max(0.55, baseConfidence + (rng() - 0.5) * 0.28),
  )
  const latencyMs = Math.round(
    (tier === 'opus' ? 2600 : tier === 'sonnet' ? 1400 : 620) +
      rng() * 900,
  )
  const statusRoll = rng()
  let status: TaskStatus = 'completed'
  if (confidence < 0.72) status = 'awaiting_review'
  else if (statusRoll > 0.93) status = 'processing'
  else if (statusRoll > 0.9) status = 'queued'

  return {
    id: `TSK-${(48210 + index).toString(36).toUpperCase()}`,
    source: pick(rng, SOURCES),
    domain,
    priority,
    status,
    modelTier: tier,
    confidence,
    latencyMs,
    costUsd: TIER_COST[tier] * (0.8 + rng() * 0.6),
    summary: pick(rng, SUMMARIES[domain]),
    createdAt: new Date(now - index * (45000 + rng() * 120000)).toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Public generators
// ---------------------------------------------------------------------------

export function generateTasks(count = 40, seed = 7): Task[] {
  const rng = mulberry32(seed)
  const now = Date.now()
  return Array.from({ length: count }, (_, i) => makeTask(rng, i, now))
}

export function generateHitlTasks(seed = 21): HitlTask[] {
  const rng = mulberry32(seed)
  const now = Date.now()
  const count = 4 + Math.floor(rng() * 4)
  return Array.from({ length: count }, (_, i) => {
    const base = makeTask(rng, i, now)
    base.status = 'awaiting_review'
    base.confidence = Math.min(0.71, 0.5 + rng() * 0.2)
    return {
      ...base,
      reviewReason: pick(rng, REVIEW_REASONS),
      extractedOutput: buildExtractedOutput(base),
    }
  })
}

function buildExtractedOutput(task: Task): string {
  const actions: Record<Domain, string> = {
    incident: 'Page on-call SRE and roll back the most recent deploy.',
    observability: 'Scale ingestion workers +2 and open a tracking incident.',
    support: 'Reset the affected authentication factor and notify the customer.',
    engineering: 'Quarantine the flaky test and file a follow-up ticket.',
    sales: 'Draft an expansion outreach email to the account owner.',
  }
  return JSON.stringify(
    {
      intent: `${DOMAIN_LABELS[task.domain]} response`,
      proposed_action: actions[task.domain],
      severity: task.priority.toUpperCase(),
      confidence: Number(task.confidence.toFixed(2)),
    },
    null,
    2,
  )
}

export function computeMetrics(tasks: Task[]): Metrics {
  const totalTasks = tasks.length
  const totalCostUsd = tasks.reduce((s, t) => s + t.costUsd, 0)
  const opusOnlyCostUsd = totalTasks * TIER_COST.opus
  const estimatedSavingsUsd = Math.max(0, opusOnlyCostUsd - totalCostUsd)
  const hitlBacklog = tasks.filter((t) => t.status === 'awaiting_review').length
  const avgConfidence =
    tasks.reduce((s, t) => s + t.confidence, 0) / (totalTasks || 1)
  const avgLatencyMs =
    tasks.reduce((s, t) => s + t.latencyMs, 0) / (totalTasks || 1)
  const autoResolved = tasks.filter((t) => t.status === 'completed').length
  const autoResolveRate = autoResolved / (totalTasks || 1)

  const tiers: ModelTier[] = ['haiku', 'sonnet', 'opus']
  const routing = tiers.map((tier) => {
    const inTier = tasks.filter((t) => t.modelTier === tier)
    const avgCost =
      inTier.reduce((s, t) => s + t.costUsd, 0) / (inTier.length || 1)
    return {
      tier,
      label: TIER_LABELS[tier],
      count: inTier.length,
      avgCost,
    }
  })

  const domains: Domain[] = [
    'incident',
    'observability',
    'support',
    'engineering',
    'sales',
  ]
  const domainData = domains.map((domain) => ({
    domain,
    label: DOMAIN_LABELS[domain],
    count: tasks.filter((t) => t.domain === domain).length,
  }))

  return {
    totalTasks,
    totalCostUsd,
    opusOnlyCostUsd,
    estimatedSavingsUsd,
    hitlBacklog,
    avgConfidence,
    avgLatencyMs,
    autoResolveRate,
    routing,
    domains: domainData,
  }
}
