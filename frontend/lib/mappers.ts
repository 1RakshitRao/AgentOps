import { DOMAIN_LABELS, TIER_COST, TIER_LABELS } from './mock-data'
import type {
  Domain,
  DomainDatum,
  HitlTask,
  IntakeResponse,
  Metrics,
  ModelTier,
  Priority,
  RoutingDatum,
  Task,
  TaskStatus,
} from './types'

const DOMAINS: Domain[] = [
  'incident_management',
  'knowledge_qa',
  'sales_intelligence',
  'rfp_response',
  'compliance_monitoring',
  'customer_support',
  'hr_policy',
  'vendor_risk',
  'unknown',
]

const TIERS: ModelTier[] = ['haiku', 'sonnet', 'opus']

const PRIORITIES: Priority[] = ['critical', 'high', 'medium', 'low']

const STATUSES: TaskStatus[] = [
  'pending',
  'processing',
  'awaiting_human_review',
  'completed',
  'failed',
]

export function asDomain(value: unknown): Domain {
  return DOMAINS.includes(value as Domain) ? (value as Domain) : 'unknown'
}

export function asPriority(value: unknown): Priority {
  return PRIORITIES.includes(value as Priority)
    ? (value as Priority)
    : 'medium'
}

export function asTier(value: unknown): ModelTier {
  return TIERS.includes(value as ModelTier) ? (value as ModelTier) : 'sonnet'
}

export function asStatus(value: unknown): TaskStatus {
  return STATUSES.includes(value as TaskStatus)
    ? (value as TaskStatus)
    : 'pending'
}

function latencyMs(
  createdAt?: string | null,
  completedAt?: string | null,
): number {
  if (!createdAt || !completedAt) return 0
  const start = Date.parse(createdAt)
  const end = Date.parse(completedAt)
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 0
  return end - start
}

function summaryFrom(raw?: string | null, action?: string | null): string {
  const text = (raw || action || '').trim()
  if (!text) return 'Incoming signal'
  return text.length > 120 ? `${text.slice(0, 117)}…` : text
}

/** Map a backend task list item (recent / HITL / status) into UI Task. */
export function mapBackendTask(raw: Record<string, unknown>): Task {
  const tier = asTier(raw.model_tier)
  const createdAt =
    typeof raw.created_at === 'string'
      ? raw.created_at
      : new Date().toISOString()
  const completedAt =
    typeof raw.completed_at === 'string' ? raw.completed_at : null

  return {
    id: String(raw.task_id ?? ''),
    source: String(raw.source ?? 'api'),
    domain: asDomain(raw.domain),
    priority: asPriority(raw.priority),
    status: asStatus(raw.status),
    modelTier: tier,
    confidence: Number(raw.confidence ?? 0),
    latencyMs: latencyMs(createdAt, completedAt),
    costUsd: Number(raw.total_cost_usd ?? 0),
    summary: summaryFrom(
      typeof raw.raw_content === 'string' ? raw.raw_content : null,
      typeof raw.action_output === 'string' ? raw.action_output : null,
    ),
    createdAt,
    actionOutput:
      typeof raw.action_output === 'string' ? raw.action_output : null,
    totalTokens: Number(raw.total_tokens ?? 0),
    error: typeof raw.error === 'string' ? raw.error : null,
  }
}

export function mapHitlTask(raw: Record<string, unknown>): HitlTask {
  const base = mapBackendTask({
    ...raw,
    status: 'awaiting_human_review',
  })
  return {
    ...base,
    reviewReason:
      typeof raw.reasoning === 'string' && raw.reasoning
        ? raw.reasoning
        : 'Confidence below auto-approval threshold',
    extractedOutput:
      typeof raw.action_output === 'string' && raw.action_output
        ? raw.action_output
        : JSON.stringify(
            {
              task_id: base.id,
              domain: base.domain,
              priority: base.priority,
              confidence: base.confidence,
              raw_content: raw.raw_content ?? base.summary,
            },
            null,
            2,
          ),
  }
}

export function mapIntakeResponse(raw: Record<string, unknown>): IntakeResponse {
  return {
    taskId: String(raw.task_id ?? ''),
    status: asStatus(raw.status),
    message: typeof raw.message === 'string' ? raw.message : undefined,
  }
}

interface SummaryPayload {
  total_tasks?: number
  total_cost_usd?: number
  hitl_count?: number
  status_distribution?: Record<string, number>
  cache_stats?: { hit_rate_pct?: number }
  savings?: {
    total_saved_usd?: number
    total_opus_cost?: number
    total_actual_cost?: number
  }
}

interface RoutingPayload {
  distribution?: Array<{
    tier?: string
    count?: number
    label?: string
  }>
}

interface DomainsPayload {
  domains?: Array<{
    domain?: string
    tasks?: number
    avg_confidence?: number
  }>
}

interface CostPayload {
  total_actual_cost_usd?: number
  total_if_always_opus_usd?: number
  total_saved_usd?: number
  by_tier?: Record<
    string,
    { tasks?: number; actual_cost?: number }
  >
}

/** Compose dashboard Metrics from parallel backend metric endpoints. */
export function mapMetricsBundle(parts: {
  summary: SummaryPayload
  routing: RoutingPayload
  domains: DomainsPayload
  cost: CostPayload
}): Metrics {
  const { summary, routing, domains, cost } = parts
  const totalTasks = summary.total_tasks ?? 0
  const status = summary.status_distribution ?? {}
  const completed = status.completed ?? 0
  const autoResolveRate = totalTasks > 0 ? completed / totalTasks : 0

  const domainRows = domains.domains ?? []
  const avgConfidence =
    domainRows.length > 0
      ? domainRows.reduce((s, d) => s + (d.avg_confidence ?? 0), 0) /
        domainRows.length
      : 0

  const routingData: RoutingDatum[] = TIERS.map((tier) => {
    const fromApi = (routing.distribution ?? []).find((d) => d.tier === tier)
    const fromCost = cost.by_tier?.[tier]
    const count = fromApi?.count ?? fromCost?.tasks ?? 0
    const avgCost =
      fromCost && count > 0
        ? (fromCost.actual_cost ?? 0) / count
        : TIER_COST[tier]
    return {
      tier,
      label: fromApi?.label ?? TIER_LABELS[tier],
      count,
      avgCost,
    }
  })

  const domainData: DomainDatum[] = (domains.domains ?? []).map((d) => {
    const domain = asDomain(d.domain)
    return {
      domain,
      label: DOMAIN_LABELS[domain],
      count: d.tasks ?? 0,
    }
  })

  // Ensure all known domains appear (charts look better with zeros).
  for (const domain of DOMAINS) {
    if (domain === 'unknown') continue
    if (!domainData.some((d) => d.domain === domain)) {
      domainData.push({ domain, label: DOMAIN_LABELS[domain], count: 0 })
    }
  }

  return {
    totalTasks,
    totalCostUsd:
      cost.total_actual_cost_usd ??
      summary.savings?.total_actual_cost ??
      summary.total_cost_usd ??
      0,
    opusOnlyCostUsd:
      cost.total_if_always_opus_usd ?? summary.savings?.total_opus_cost ?? 0,
    estimatedSavingsUsd:
      cost.total_saved_usd ?? summary.savings?.total_saved_usd ?? 0,
    hitlBacklog: summary.hitl_count ?? 0,
    avgConfidence,
    avgLatencyMs: 0,
    autoResolveRate,
    cacheHitRate: (summary.cache_stats?.hit_rate_pct ?? 0) / 100,
    routing: routingData,
    domains: domainData.filter((d) => d.count > 0).length
      ? domainData.filter((d) => d.count > 0)
      : domainData.slice(0, 5),
  }
}
