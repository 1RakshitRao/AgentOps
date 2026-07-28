from pydantic import BaseModel, Field
from typing import Optional, Any
from datetime import datetime
from enum import Enum
import uuid


# ── Enums ─────────────────────────────────────────────────────────────────────

class Domain(str, Enum):
    INCIDENT    = "incident_management"
    KNOWLEDGE   = "knowledge_qa"
    SALES       = "sales_intelligence"
    RFP         = "rfp_response"
    COMPLIANCE  = "compliance_monitoring"
    SUPPORT     = "customer_support"
    HR          = "hr_policy"
    VENDOR      = "vendor_risk"
    UNKNOWN     = "unknown"


class Priority(str, Enum):
    CRITICAL = "critical"
    HIGH     = "high"
    MEDIUM   = "medium"
    LOW      = "low"


class ModelTier(str, Enum):
    HAIKU  = "haiku"
    SONNET = "sonnet"
    OPUS   = "opus"


class TaskStatus(str, Enum):
    PENDING    = "pending"
    PROCESSING = "processing"
    HITL       = "awaiting_human_review"
    COMPLETED  = "completed"
    FAILED     = "failed"


class ModelProvider(str, Enum):
    OLLAMA    = "ollama"
    ANTHROPIC = "anthropic"


# ── Core Models ───────────────────────────────────────────────────────────────

class IntakePayload(BaseModel):
    """Universal intake — every signal enters through this."""
    task_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    source: str = Field(..., description="pagerduty, slack, api, email, webhook")
    org_id: str = Field(..., description="Tenant identifier")
    raw_content: str = Field(..., description="The raw signal text")
    metadata: dict[str, Any] = Field(default_factory=dict)
    received_at: datetime = Field(default_factory=datetime.utcnow)

    class Config:
        json_schema_extra = {
            "example": {
                "source": "pagerduty",
                "org_id": "acme-corp",
                "raw_content": "CRITICAL: CPU at 98% on prod-api-03. Latency p99 > 5s.",
                "metadata": {"alert_id": "PD-8821", "service": "prod-api"}
            }
        }


class ClassificationResult(BaseModel):
    """Output of the classifier agent."""
    task_id: str
    domain: Domain
    priority: Priority
    complexity_score: float = Field(..., ge=0.0, le=1.0)
    model_tier: ModelTier
    confidence: float = Field(..., ge=0.0, le=1.0)
    requires_hitl: bool
    reasoning: str
    extracted_entities: dict[str, Any] = Field(default_factory=dict)
    classified_at: datetime = Field(default_factory=datetime.utcnow)
    tokens_used: int = 0
    cost_usd: float = 0.0


class AgentTask(BaseModel):
    """Internal state object — flows through the entire graph."""
    task_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    org_id: str
    source: str
    raw_content: str
    metadata: dict[str, Any] = Field(default_factory=dict)

    # Set by classifier
    classification: Optional[ClassificationResult] = None

    # Set by enrich node
    enriched_context: Optional[str] = None
    rag_results: list[dict] = Field(default_factory=list)

    # Set by act node
    action_output: Optional[str] = None
    mcp_actions_taken: list[str] = Field(default_factory=list)

    # Tracking
    status: TaskStatus = TaskStatus.PENDING
    total_tokens: int = 0
    total_cost_usd: float = 0.0
    created_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None
    error: Optional[str] = None


# ── API Response Models ───────────────────────────────────────────────────────

class IntakeResponse(BaseModel):
    task_id: str
    status: TaskStatus
    message: str
    domain: Optional[Domain] = None
    priority: Optional[Priority] = None
    model_tier: Optional[ModelTier] = None
    requires_hitl: bool = False


class TaskStatusResponse(BaseModel):
    task_id: str
    status: TaskStatus
    domain: Optional[Domain] = None
    priority: Optional[Priority] = None
    model_tier: Optional[ModelTier] = None
    confidence: Optional[float] = None
    action_output: Optional[str] = None
    mcp_actions_taken: list[str] = Field(default_factory=list)
    total_cost_usd: float = 0.0
    total_tokens: int = 0
    created_at: datetime
    completed_at: Optional[datetime] = None
    error: Optional[str] = None


# ── Audit + HITL ──────────────────────────────────────────────────────────────

class AuditLog(BaseModel):
    log_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    task_id: str
    org_id: str
    domain: str
    model_tier: str
    model_used: str
    tokens_used: int
    cost_usd: float
    confidence: float
    hitl_triggered: bool
    mcp_actions: list[str] = Field(default_factory=list)
    status: str
    duration_ms: int
    logged_at: datetime = Field(default_factory=datetime.utcnow)


class HITLReviewRequest(BaseModel):
    task_id: str
    reviewer_id: str
    approved: bool
    notes: Optional[str] = None
    override_action: Optional[str] = None


# ── MCP Models ────────────────────────────────────────────────────────────────

class ToolCallRequest(BaseModel):
    tool_name: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    task_id: str
    org_id: str


class ToolCallResult(BaseModel):
    tool_name: str
    success: bool
    result: Optional[Any] = None
    error: Optional[str] = None
    duration_ms: int = 0


# ── A2A Models ────────────────────────────────────────────────────────────────

class AgentSkill(BaseModel):
    id: str
    name: str
    description: str
    input_modes: list[str] = ["text"]
    output_modes: list[str] = ["text"]


class AgentCard(BaseModel):
    name: str
    description: str
    url: str
    version: str = "1.0.0"
    skills: list[AgentSkill] = Field(default_factory=list)
    streaming: bool = True


class A2ATask(BaseModel):
    task_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    skill_id: str
    input: dict[str, Any]
    org_id: str
    parent_task_id: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class A2AArtifact(BaseModel):
    task_id: str
    skill_id: str
    output: dict[str, Any]
    model_tier: Optional[ModelTier] = None
    tokens_used: int = 0
    cost_usd: float = 0.0
    completed_at: datetime = Field(default_factory=datetime.utcnow)


# Org + Cost Context

class OrgConfig(BaseModel):
    org_id: str
    active_domains: list[Domain] = Field(default_factory=list)
    integrations: dict[str, bool] = Field(default_factory=dict)
    hitl_threshold: float = 0.70
    model_tier_override: Optional[ModelTier] = None
    monthly_budget_usd: float = 100.0


class CostContext(BaseModel):
    org_id: str
    monthly_budget_usd: float
    spent_so_far_usd: float
    remaining_usd: float
    recommended_tier_cap: Optional[ModelTier] = None

    @property
    def budget_utilization_pct(self) -> float:
        if self.monthly_budget_usd == 0:
            return 0.0
        return round((self.spent_so_far_usd / self.monthly_budget_usd) * 100, 1)