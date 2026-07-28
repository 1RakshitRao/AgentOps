// Shared domain types aligned with the AgentOps FastAPI backend.

export type ModelTier = 'haiku' | 'sonnet' | 'opus'

export type TaskStatus =
  | 'pending'
  | 'processing'
  | 'awaiting_human_review'
  | 'completed'
  | 'failed'

export type Priority = 'critical' | 'high' | 'medium' | 'low'

export type Domain =
  | 'incident_management'
  | 'knowledge_qa'
  | 'sales_intelligence'
  | 'rfp_response'
  | 'compliance_monitoring'
  | 'customer_support'
  | 'hr_policy'
  | 'vendor_risk'
  | 'unknown'

export type SignalSource =
  | 'pagerduty'
  | 'datadog'
  | 'slack'
  | 'jira'
  | 'salesforce'
  | 'api'
  | 'email'
  | 'webhook'

export interface Task {
  id: string
  source: SignalSource | string
  domain: Domain
  priority: Priority
  status: TaskStatus
  modelTier: ModelTier
  /** 0 - 1 model confidence for the generated action */
  confidence: number
  /** end-to-end latency in milliseconds when known */
  latencyMs: number
  /** estimated cost of this task in USD */
  costUsd: number
  summary: string
  createdAt: string // ISO timestamp
  actionOutput?: string | null
  totalTokens?: number
  error?: string | null
}

export interface HitlTask extends Task {
  /** why the task was routed to a human */
  reviewReason: string
  /** the model's extracted / proposed output shown to the reviewer */
  extractedOutput: string
}

export interface RoutingDatum {
  tier: ModelTier
  label: string
  count: number
  /** avg cost per task in this tier, USD */
  avgCost: number
}

export interface DomainDatum {
  domain: Domain
  label: string
  count: number
}

export interface Metrics {
  totalTasks: number
  totalCostUsd: number
  /** what it would have cost to always route to Opus */
  opusOnlyCostUsd: number
  /** totalCost saved vs Opus-only */
  estimatedSavingsUsd: number
  hitlBacklog: number
  avgConfidence: number
  avgLatencyMs: number
  /** share of tasks auto-resolved without human review, 0-1 */
  autoResolveRate: number
  /** query cache hit rate 0-1 when available */
  cacheHitRate: number
  routing: RoutingDatum[]
  domains: DomainDatum[]
}

export interface SignalPayload {
  source: SignalSource
  domain: Domain
  priority: Priority
  title: string
  body: string
}

export interface IntakeResponse {
  taskId: string
  status: TaskStatus
  message?: string
}
