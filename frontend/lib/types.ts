// Shared domain types for the AgentOps platform.

export type ModelTier = 'haiku' | 'sonnet' | 'opus'

export type TaskStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'awaiting_review'
  | 'failed'

export type Priority = 'p1' | 'p2' | 'p3' | 'p4'

export type Domain =
  | 'incident'
  | 'observability'
  | 'support'
  | 'engineering'
  | 'sales'

export type SignalSource =
  | 'pagerduty'
  | 'datadog'
  | 'slack'
  | 'jira'
  | 'salesforce'

export interface Task {
  id: string
  source: SignalSource
  domain: Domain
  priority: Priority
  status: TaskStatus
  modelTier: ModelTier
  /** 0 - 1 model confidence for the generated action */
  confidence: number
  /** end-to-end latency in milliseconds */
  latencyMs: number
  /** estimated cost of this task in USD */
  costUsd: number
  summary: string
  createdAt: string // ISO timestamp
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
}
