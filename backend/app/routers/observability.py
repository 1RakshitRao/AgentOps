"""
AgentOps — Observability Router
Read-only metrics endpoints. Every dashboard chart reads from here.
All data comes from task_store — no external calls.

Endpoints:
    GET /metrics/summary              → platform-wide snapshot
    GET /metrics/cost/breakdown       → cost by tier + savings vs Opus
    GET /metrics/routing/distribution → tier distribution percentages
    GET /metrics/tasks/pending-hitl   → human review queue
    GET /metrics/tasks/recent         → newest tasks for live feed
    GET /metrics/org/{org_id}         → per-tenant breakdown
    GET /metrics/cache                → query cache performance
"""

from fastapi import APIRouter, Query
from collections import defaultdict

from app.services.task_store import task_store
from app.services.router import (
    estimate_task_cost,
    TIER_AVG_PER_TOKEN,
    platform_savings_summary,
)
from app.models.schemas import TaskStatus, ModelTier, Domain

router = APIRouter(prefix="/metrics", tags=["Observability"])


# ── Helpers ───────────────────────────────────────────────────────────────────

def _opus_cost_for_task(tokens: int) -> float:
    """What this task would have cost if always using Opus."""
    return round(TIER_AVG_PER_TOKEN[ModelTier.OPUS] * max(tokens, 500), 6)


# ── Summary ───────────────────────────────────────────────────────────────────

@router.get("/summary")
async def get_summary():
    """
    Platform-wide metrics snapshot.
    Called by the main dashboard page on load and on interval.
    """
    stats = task_store.stats()

    # Add savings vs Opus on top of base stats
    all_tasks = task_store.all()
    savings   = platform_savings_summary(all_tasks)

    return {
        **stats,
        "savings": {
            "total_saved_usd":   savings["total_saved_usd"],
            "savings_pct":       savings["savings_pct"],
            "total_actual_cost": savings["total_actual_cost"],
            "total_opus_cost":   savings["total_opus_cost"],
        }
    }


# ── Cost Breakdown ────────────────────────────────────────────────────────────

@router.get("/cost/breakdown")
async def get_cost_breakdown():
    """
    Cost breakdown by model tier with savings vs always-Opus.
    Powers the CostCard and SavingsCounter components.
    """
    all_tasks = task_store.all()

    if not all_tasks:
        return {
            "total_actual_cost_usd":   0.0,
            "total_if_always_opus_usd": 0.0,
            "total_saved_usd":         0.0,
            "savings_pct":             0.0,
            "by_tier":                 {},
            "by_domain":               {},
        }

    # Per-tier aggregation
    tier_data = defaultdict(lambda: {
        "tasks": 0, "tokens": 0, "actual_cost": 0.0, "opus_cost": 0.0
    })

    # Per-domain aggregation
    domain_data = defaultdict(lambda: {
        "tasks": 0, "tokens": 0, "actual_cost": 0.0
    })

    total_actual = 0.0
    total_opus   = 0.0

    for task in all_tasks:
        tokens      = task.total_tokens or 500
        actual_cost = task.total_cost_usd
        opus_cost   = _opus_cost_for_task(tokens)

        total_actual += actual_cost
        total_opus   += opus_cost

        if task.classification:
            tier   = task.classification.model_tier.value
            domain = task.classification.domain.value

            tier_data[tier]["tasks"]       += 1
            tier_data[tier]["tokens"]      += tokens
            tier_data[tier]["actual_cost"] += actual_cost
            tier_data[tier]["opus_cost"]   += opus_cost

            domain_data[domain]["tasks"]       += 1
            domain_data[domain]["tokens"]      += tokens
            domain_data[domain]["actual_cost"] += actual_cost

    total_saved  = round(total_opus - total_actual, 6)
    savings_pct  = round(
        (total_saved / total_opus * 100) if total_opus > 0 else 0.0, 1
    )

    return {
        "total_actual_cost_usd":    round(total_actual, 6),
        "total_if_always_opus_usd": round(total_opus, 6),
        "total_saved_usd":          total_saved,
        "savings_pct":              savings_pct,
        "by_tier": {
            tier: {
                "tasks":       d["tasks"],
                "tokens":      d["tokens"],
                "actual_cost": round(d["actual_cost"], 6),
                "opus_cost":   round(d["opus_cost"],   6),
                "saved":       round(d["opus_cost"] - d["actual_cost"], 6),
            }
            for tier, d in tier_data.items()
        },
        "by_domain": {
            domain: {
                "tasks":       d["tasks"],
                "tokens":      d["tokens"],
                "actual_cost": round(d["actual_cost"], 6),
            }
            for domain, d in domain_data.items()
        },
    }


# ── Routing Distribution ──────────────────────────────────────────────────────

@router.get("/routing/distribution")
async def get_routing_distribution():
    """
    Model tier routing distribution.
    Powers the RoutingChart pie chart in the dashboard.
    Shows what percentage of tasks each tier handled.
    """
    all_tasks   = task_store.all()
    total       = len(all_tasks)

    if total == 0:
        return {
            "total_tasks": 0,
            "distribution": [],
        }

    tier_counts = defaultdict(int)
    for task in all_tasks:
        if task.classification:
            tier_counts[task.classification.model_tier.value] += 1

    distribution = []
    for tier in ["haiku", "sonnet", "opus"]:
        count = tier_counts.get(tier, 0)
        distribution.append({
            "tier":      tier,
            "count":     count,
            "pct":       round(count / total * 100, 1) if total > 0 else 0.0,
            "label":     {
                "haiku":  "Haiku (Fast)",
                "sonnet": "Sonnet (Balanced)",
                "opus":   "Opus (Powerful)",
            }.get(tier, tier),
        })

    return {
        "total_tasks":  total,
        "distribution": distribution,
    }


# ── HITL Queue ────────────────────────────────────────────────────────────────

@router.get("/tasks/pending-hitl")
async def get_pending_hitl():
    """
    All tasks currently awaiting human review.
    Powers the HITLReviewPanel and ReviewQueue components.
    """
    pending = task_store.list_pending_hitl()

    return {
        "count": len(pending),
        "tasks": [
            {
                "task_id":      t.task_id,
                "org_id":       t.org_id,
                "source":       t.source,
                "domain":       t.classification.domain.value
                                if t.classification else "unknown",
                "priority":     t.classification.priority.value
                                if t.classification else "unknown",
                "confidence":   t.classification.confidence
                                if t.classification else 0.0,
                "reasoning":    t.classification.reasoning
                                if t.classification else "",
                "action_output": t.action_output,
                "created_at":   t.created_at.isoformat(),
                "raw_content":  t.raw_content[:300],
            }
            for t in pending
        ],
    }


# ── Recent Tasks ──────────────────────────────────────────────────────────────

@router.get("/tasks/recent")
async def get_recent_tasks(limit: int = Query(default=12, ge=1, le=100)):
    """
    Newest tasks for the live feed on the operations dashboard.
    """
    all_tasks = task_store.all()
    sorted_tasks = sorted(
        all_tasks,
        key=lambda t: t.created_at,
        reverse=True,
    )[:limit]

    return {
        "count": len(sorted_tasks),
        "tasks": [
            {
                "task_id":       t.task_id,
                "org_id":        t.org_id,
                "source":        t.source,
                "status":        t.status.value,
                "domain":        t.classification.domain.value
                                 if t.classification else "unknown",
                "priority":      t.classification.priority.value
                                 if t.classification else "unknown",
                "model_tier":    t.classification.model_tier.value
                                 if t.classification else None,
                "confidence":    t.classification.confidence
                                 if t.classification else 0.0,
                "total_cost_usd": t.total_cost_usd,
                "total_tokens":  t.total_tokens,
                "action_output": t.action_output,
                "created_at":    t.created_at.isoformat(),
                "completed_at":  t.completed_at.isoformat()
                                 if t.completed_at else None,
                "raw_content":   t.raw_content[:300],
            }
            for t in sorted_tasks
        ],
    }


# ── Per-Org Breakdown ─────────────────────────────────────────────────────────

@router.get("/org/{org_id}")
async def get_org_metrics(org_id: str):
    """
    Per-tenant metrics breakdown.
    Used for multi-org deployments and per-customer billing.
    """
    tasks = task_store.list_by_org(org_id)

    if not tasks:
        return {
            "org_id":   org_id,
            "message":  "No tasks found for this org.",
            "total_tasks": 0,
        }

    status_counts = defaultdict(int)
    domain_counts = defaultdict(int)
    tier_counts   = defaultdict(int)
    total_cost    = 0.0
    total_tokens  = 0

    for t in tasks:
        status_counts[t.status.value] += 1
        total_cost   += t.total_cost_usd
        total_tokens += t.total_tokens

        if t.classification:
            domain_counts[t.classification.domain.value]     += 1
            tier_counts[t.classification.model_tier.value]   += 1

    # Savings vs Opus
    savings   = platform_savings_summary(tasks)
    hitl_tasks = [t for t in tasks if t.status == TaskStatus.HITL]

    return {
        "org_id":               org_id,
        "total_tasks":          len(tasks),
        "total_cost_usd":       round(total_cost, 6),
        "total_tokens":         total_tokens,
        "avg_cost_per_task":    round(total_cost / len(tasks), 6),
        "status_distribution":  dict(status_counts),
        "domain_distribution":  dict(domain_counts),
        "tier_distribution":    dict(tier_counts),
        "hitl_count":           len(hitl_tasks),
        "savings": {
            "total_saved_usd": savings["total_saved_usd"],
            "savings_pct":     savings["savings_pct"],
        },
    }


# ── Cache Performance ─────────────────────────────────────────────────────────

@router.get("/cache")
async def get_cache_stats():
    """
    Query cache performance metrics.
    Shows hit rate, misses, and token savings from cache hits.
    """
    stats = task_store.cache.stats

    # Estimate tokens saved by cache hits
    # Each cache hit skips the act node — average act node uses ~600 tokens
    AVG_ACT_TOKENS = 600
    estimated_tokens_saved = stats["hits"] * AVG_ACT_TOKENS

    # Estimate cost saved (using Sonnet pricing as baseline)
    sonnet_cost_per_token = TIER_AVG_PER_TOKEN[ModelTier.SONNET]
    estimated_cost_saved  = round(
        estimated_tokens_saved * sonnet_cost_per_token, 6
    )

    return {
        **stats,
        "estimated_tokens_saved": estimated_tokens_saved,
        "estimated_cost_saved_usd": estimated_cost_saved,
        "avg_act_tokens_assumed": AVG_ACT_TOKENS,
    }


# ── Domain Breakdown ──────────────────────────────────────────────────────────

@router.get("/domains")
async def get_domain_breakdown():
    """
    Full domain breakdown with performance metrics per domain.
    Powers the DomainBreakdown bar chart.
    """
    all_tasks = task_store.all()

    if not all_tasks:
        return {"domains": []}

    domain_stats = defaultdict(lambda: {
        "tasks": 0,
        "completed": 0,
        "failed": 0,
        "hitl": 0,
        "total_tokens": 0,
        "total_cost": 0.0,
        "avg_confidence": 0.0,
        "confidence_sum": 0.0,
    })

    for task in all_tasks:
        if not task.classification:
            continue

        domain = task.classification.domain.value
        d      = domain_stats[domain]

        d["tasks"]          += 1
        d["total_tokens"]   += task.total_tokens
        d["total_cost"]     += task.total_cost_usd
        d["confidence_sum"] += task.classification.confidence

        if task.status == TaskStatus.COMPLETED:
            d["completed"] += 1
        elif task.status == TaskStatus.FAILED:
            d["failed"] += 1
        elif task.status == TaskStatus.HITL:
            d["hitl"] += 1

    domains = []
    for domain, d in domain_stats.items():
        tasks = d["tasks"]
        domains.append({
            "domain":          domain,
            "tasks":           tasks,
            "completed":       d["completed"],
            "failed":          d["failed"],
            "hitl":            d["hitl"],
            "success_rate_pct": round(d["completed"] / tasks * 100, 1)
                                if tasks > 0 else 0.0,
            "avg_tokens":      round(d["total_tokens"] / tasks)
                                if tasks > 0 else 0,
            "avg_cost_usd":    round(d["total_cost"] / tasks, 6)
                                if tasks > 0 else 0.0,
            "avg_confidence":  round(d["confidence_sum"] / tasks, 2)
                                if tasks > 0 else 0.0,
        })

    # Sort by task count descending
    domains.sort(key=lambda x: x["tasks"], reverse=True)

    return {"domains": domains}