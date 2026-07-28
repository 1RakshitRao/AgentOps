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
  incident_management: 'Incident',
  knowledge_qa: 'Knowledge',
  sales_intelligence: 'Sales',
  rfp_response: 'RFP',
  compliance_monitoring: 'Compliance',
  customer_support: 'Support',
  hr_policy: 'HR',
  vendor_risk: 'Vendor',
  unknown: 'Unknown',
}

export const SOURCE_LABELS: Record<SignalSource, string> = {
  pagerduty: 'PagerDuty',
  datadog: 'Datadog',
  slack: 'Slack',
  jira: 'Jira',
  salesforce: 'Salesforce',
  api: 'API',
  email: 'Email',
  webhook: 'Webhook',
}

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source as SignalSource] ?? source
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
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  awaiting_human_review: 'Awaiting review',
  completed: 'Completed',
  failed: 'Failed',
}

const DOMAINS: Domain[] = [
  'incident_management',
  'knowledge_qa',
  'sales_intelligence',
  'rfp_response',
  'compliance_monitoring',
  'customer_support',
  'hr_policy',
  'vendor_risk',
]
const SOURCES: SignalSource[] = [
  'pagerduty',
  'datadog',
  'slack',
  'jira',
  'salesforce',
]
const PRIORITIES: Priority[] = ['critical', 'high', 'medium', 'low']

const SUMMARIES: Record<Domain, string[]> = {
  incident_management: [
    'API gateway latency breaching SLO in us-east-1',
    'Elevated 5xx rate on checkout service',
    'Database connection pool exhausted on primary',
    'Payment webhook delivery failures spiking',
  ],
  knowledge_qa: [
    'Employee asking for VPN setup steps',
    'Policy lookup for expense reimbursement',
    'How do I rotate API keys for staging?',
    'Where is the onboarding checklist?',
  ],
  sales_intelligence: [
    'Expansion opportunity flagged on strategic account',
    'Trial account hit usage ceiling, upsell signal',
    'Renewal risk detected from support sentiment',
    'Lead routing misconfiguration in territory rules',
  ],
  rfp_response: [
    'New RFP received from enterprise prospect',
    'Security questionnaire due in 5 business days',
    'Draft response needed for SOC2 section',
    'Pricing appendix incomplete for bid package',
  ],
  compliance_monitoring: [
    'Access review overdue for finance role',
    'Policy exception request for contractor laptop',
    'Audit evidence gap on encryption at rest',
    'Unusual privileged access spike overnight',
  ],
  customer_support: [
    'Customer unable to reset MFA device',
    'Bulk export stuck in pending for enterprise tenant',
    'Billing discrepancy reported on annual plan',
    'SSO login loop affecting multiple users',
  ],
  hr_policy: [
    'PTO balance question for manager approval',
    'Remote work policy clarification',
    'Benefits enrollment window reminder',
    'Leave of absence process inquiry',
  ],
  vendor_risk: [
    'New vendor security questionnaire incomplete',
    'Critical CVE disclosed for SaaS dependency',
    'Contract renewal with elevated data access',
    'Vendor SOC2 report expired last month',
  ],
  unknown: ['Unclassified operational signal'],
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

function routeTier(rng: () => number, priority: Priority): ModelTier {
  const r = rng()
  if (priority === 'critical') {
    if (r < 0.15) return 'haiku'
    if (r < 0.55) return 'sonnet'
    return 'opus'
  }
  if (priority === 'high') {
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
    (tier === 'opus' ? 2600 : tier === 'sonnet' ? 1400 : 620) + rng() * 900,
  )
  const statusRoll = rng()
  let status: TaskStatus = 'completed'
  if (confidence < 0.72) status = 'awaiting_human_review'
  else if (statusRoll > 0.93) status = 'processing'
  else if (statusRoll > 0.9) status = 'pending'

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
    base.status = 'awaiting_human_review'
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
    incident_management: 'Page on-call SRE and roll back the most recent deploy.',
    knowledge_qa: 'Return the relevant knowledge-base article and next steps.',
    sales_intelligence: 'Draft an expansion outreach email to the account owner.',
    rfp_response: 'Assemble a draft RFP response for security and pricing sections.',
    compliance_monitoring: 'Open a compliance review ticket and notify the owner.',
    customer_support: 'Reset the affected authentication factor and notify the customer.',
    hr_policy: 'Send the policy excerpt and escalate to HR if needed.',
    vendor_risk: 'Flag the vendor for risk review and request updated SOC2 evidence.',
    unknown: 'Escalate to a human operator for triage.',
  }
  return JSON.stringify(
    {
      intent: `${DOMAIN_LABELS[task.domain]} response`,
      proposed_action: actions[task.domain],
      severity: task.priority,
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
  const hitlBacklog = tasks.filter(
    (t) => t.status === 'awaiting_human_review',
  ).length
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

  const domainData = DOMAINS.map((domain) => ({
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
    cacheHitRate: 0.42,
    routing,
    domains: domainData,
  }
}
