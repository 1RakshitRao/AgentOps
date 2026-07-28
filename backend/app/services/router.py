"""
AgentOps — Intelligence Router
Takes a ClassificationResult and resolves the correct model tier.
This is where token cost optimization lives.

Logic:
1. Start with tier from complexity score
2. Apply domain floor overrides (some domains never go below Sonnet)
3. Apply budget cap if org is near monthly limit
4. Return resolved model ID + tier + cost estimate
"""

from app.config import get_settings
from app.models.schemas import ClassificationResult, ModelTier, Domain
from app.services.model_client import resolve_model

import structlog

log = structlog.get_logger()
settings = get_settings()


# ── Cost Table (per million tokens, averaged input+output) ────────────────────

TIER_COSTS = {
    ModelTier.HAIKU:  {"input": 0.80,  "output": 4.00},
    ModelTier.SONNET: {"input": 3.00,  "output": 15.00},
    ModelTier.OPUS:   {"input": 15.00, "output": 75.00},
}

# Average cost per token for savings calculation
TIER_AVG_PER_TOKEN = {
    ModelTier.HAIKU:  (0.80  + 4.00)  / 2 / 1_000_000,
    ModelTier.SONNET: (3.00  + 15.00) / 2 / 1_000_000,
    ModelTier.OPUS:   (15.00 + 75.00) / 2 / 1_000_000,
}


# ── Domain Floor Overrides ────────────────────────────────────────────────────
# These domains should never be handled below Sonnet
# regardless of how low the complexity score is.
# Reason: quality and accuracy matter more than cost in these domains.

DOMAIN_TIER_FLOOR = {
    Domain.RFP:        ModelTier.SONNET,  # proposals need quality output
    Domain.COMPLIANCE: ModelTier.SONNET,  # regulatory risk — no shortcuts
    Domain.VENDOR:     ModelTier.SONNET,  # risk scoring needs reasoning
}


# ── Tier Ordering ─────────────────────────────────────────────────────────────

TIER_ORDER = [ModelTier.HAIKU, ModelTier.SONNET, ModelTier.OPUS]


def _max_tier(a: ModelTier, b: ModelTier) -> ModelTier:
    """Return the higher-capability tier of the two."""
    return TIER_ORDER[max(TIER_ORDER.index(a), TIER_ORDER.index(b))]


def _min_tier(a: ModelTier, b: ModelTier) -> ModelTier:
    """Return the lower-capability tier of the two."""
    return TIER_ORDER[min(TIER_ORDER.index(a), TIER_ORDER.index(b))]


# ── Tier From Complexity ──────────────────────────────────────────────────────

def tier_from_complexity(complexity_score: float) -> ModelTier:
    """
    Map a complexity score to a model tier.
    Thresholds come from settings so they're configurable per deployment.
    """
    if complexity_score <= settings.complexity_haiku_max:
        return ModelTier.HAIKU
    elif complexity_score <= settings.complexity_sonnet_max:
        return ModelTier.SONNET
    else:
        return ModelTier.OPUS


# ── Main Router ───────────────────────────────────────────────────────────────

def resolve_tier(
    classification: ClassificationResult,
    budget_tier_cap: ModelTier | None = None,
) -> ModelTier:
    """
    Resolve the final model tier for a classified task.

    Steps:
    1. Start from complexity score
    2. Apply domain floor (never go below minimum for sensitive domains)
    3. Apply budget cap (never go above cap if org is near budget limit)

    Args:
        classification:  The ClassificationResult from the classifier agent
        budget_tier_cap: Optional cap from cost_context (Phase 3)
                         If org is near budget, this downgrades the tier

    Returns:
        Final ModelTier to use for this task
    """
    # Step 1 — base tier from complexity
    tier = tier_from_complexity(classification.complexity_score)

    # Step 2 — apply domain floor
    domain_floor = DOMAIN_TIER_FLOOR.get(classification.domain)
    if domain_floor:
        tier = _max_tier(tier, domain_floor)

    # Step 3 — apply budget cap (never exceed cap)
    if budget_tier_cap:
        tier = _min_tier(tier, budget_tier_cap)

    log.info(
        "router.resolved",
        task_id=classification.task_id,
        domain=classification.domain,
        complexity=classification.complexity_score,
        base_tier=tier_from_complexity(classification.complexity_score),
        domain_floor=domain_floor,
        budget_cap=budget_tier_cap,
        final_tier=tier,
    )

    return tier


def resolve_model_for_task(
    classification: ClassificationResult,
    budget_tier_cap: ModelTier | None = None,
) -> tuple[str, ModelTier]:
    """
    Resolve both the model ID string and tier for a task.

    Returns:
        (model_id, tier) — model_id is the actual string passed to the API
    """
    tier = resolve_tier(classification, budget_tier_cap)
    model_id = resolve_model(tier)
    return model_id, tier


# ── Cost Estimation ───────────────────────────────────────────────────────────

def estimate_task_cost(tier: ModelTier, estimated_tokens: int = 500) -> float:
    """
    Estimate cost for a task given tier and approximate token count.
    Default 500 tokens covers most AgentOps tasks.
    """
    avg_cost_per_token = TIER_AVG_PER_TOKEN[tier]
    return round(avg_cost_per_token * estimated_tokens, 6)


def estimate_savings(
    classification: ClassificationResult,
    estimated_tokens: int = 500,
) -> dict:
    """
    Calculate cost savings vs always using Opus.
    Used by the observability dashboard to show cost reduction.

    Returns dict with:
    - tier_used: the resolved tier
    - cost_with_routing: estimated cost using AgentOps routing
    - cost_if_always_opus: estimated cost if Opus was always used
    - savings_usd: dollar amount saved
    - savings_pct: percentage saved
    """
    resolved_tier, _ = resolve_tier(classification), None
    resolved_tier = resolve_tier(classification)

    cost_routed = estimate_task_cost(resolved_tier, estimated_tokens)
    cost_opus   = estimate_task_cost(ModelTier.OPUS,  estimated_tokens)

    savings_usd = round(cost_opus - cost_routed, 6)
    savings_pct = round((savings_usd / cost_opus) * 100, 1) if cost_opus > 0 else 0.0

    return {
        "tier_used":           resolved_tier,
        "cost_with_routing":   cost_routed,
        "cost_if_always_opus": cost_opus,
        "savings_usd":         savings_usd,
        "savings_pct":         savings_pct,
    }


# ── Platform-Wide Savings Summary ─────────────────────────────────────────────

def platform_savings_summary(tasks: list) -> dict:
    """
    Aggregate savings across all completed tasks.
    Called by observability.py for the dashboard.

    Args:
        tasks: list of AgentTask objects from task_store
    """
    total_actual_cost  = 0.0
    total_opus_cost    = 0.0
    tier_counts        = {t: 0 for t in ModelTier}

    for task in tasks:
        if not task.classification:
            continue

        actual = task.total_cost_usd
        opus   = estimate_task_cost(ModelTier.OPUS, task.total_tokens or 500)

        total_actual_cost += actual
        total_opus_cost   += opus
        tier_counts[task.classification.model_tier] += 1

    total_tasks    = sum(tier_counts.values())
    total_saved    = round(total_opus_cost - total_actual_cost, 4)
    savings_pct    = round(
        (total_saved / total_opus_cost * 100) if total_opus_cost > 0 else 0.0, 1
    )

    return {
        "total_tasks":         total_tasks,
        "total_actual_cost":   round(total_actual_cost, 4),
        "total_opus_cost":     round(total_opus_cost, 4),
        "total_saved_usd":     total_saved,
        "savings_pct":         savings_pct,
        "tier_distribution":   {t.value: tier_counts[t] for t in ModelTier},
    }