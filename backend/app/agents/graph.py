"""
AgentOps — LangGraph Orchestration Graph
The core pipeline. Every signal flows through this.

Nodes:
    classify  → Domain classifier (always Haiku/fast tier)
    enrich    → Context builder (RAG placeholder, Phase 2)
    act       → Action agent (domain-specific, resolved tier)
    gate      → Confidence gate (auto-complete or HITL)

Flow:
    classify → enrich → act → gate
    
    Error at any node → END (task marked FAILED)
    Low confidence at gate → HITL queue
    High confidence at gate → COMPLETED
"""

from typing import TypedDict, Optional
from datetime import datetime

from langgraph.graph import StateGraph, END
import structlog

from app.models.schemas import (
    AgentTask, TaskStatus, ModelTier, Domain
)
from app.agents.classifier import classify_task
from app.services.router import resolve_model_for_task
from app.services.model_client import call_model
from app.services.prompt_manager import get_prompt
from app.config import get_settings

log = structlog.get_logger()
settings = get_settings()


# ── Graph State ───────────────────────────────────────────────────────────────

class GraphState(TypedDict):
    task:       AgentTask
    model_id:   Optional[str]
    model_tier: Optional[ModelTier]
    error:      Optional[str]


# ── Node: Classify ────────────────────────────────────────────────────────────

async def node_classify(state: GraphState) -> GraphState:
    """
    Run domain classifier. Always first.
    Sets task.classification with domain, priority,
    complexity, confidence, and model tier.
    """
    task = state["task"]
    task.status = TaskStatus.PROCESSING

    log.info("graph.classify.start", task_id=task.task_id)

    try:
        classification = await classify_task(task)

        task.classification  = classification
        task.total_tokens   += classification.tokens_used
        task.total_cost_usd += classification.cost_usd

        model_id, tier = resolve_model_for_task(classification)

        log.info(
            "graph.classify.done",
            task_id=task.task_id,
            domain=classification.domain.value,
            tier=tier.value,
            model_id=model_id,
            complexity=classification.complexity_score,
            confidence=classification.confidence,
        )

        return {
            **state,
            "task":       task,
            "model_id":   model_id,
            "model_tier": tier,
            "error":      None,
        }

    except Exception as e:
        log.error("graph.classify.error", task_id=task.task_id, error=str(e))
        task.status = TaskStatus.FAILED
        task.error  = str(e)
        return {**state, "task": task, "error": str(e)}


# ── Node: Enrich ──────────────────────────────────────────────────────────────

async def node_enrich(state: GraphState) -> GraphState:
    """
    Build enrichment context for the action agent.

    Phase 1: Structured context from classification entities.
             Fast — no external calls.
    Phase 2: Supabase vector search injected here.
             Will pull relevant past incidents, policies,
             KB articles, or vendor records based on domain.

    Also checks query cache for Knowledge + HR domains.
    Cache hit = skip act node entirely, return cached output.
    """
    task  = state["task"]
    c     = task.classification

    if not c:
        log.warning("graph.enrich.no_classification", task_id=task.task_id)
        return state

    log.info("graph.enrich.start", task_id=task.task_id, domain=c.domain.value)

    try:
        # Check query cache for repeatable domains
        from app.services.task_store import task_store

        cached = task_store.cache.get(
            org_id=task.org_id,
            content=task.raw_content,
            domain=c.domain,
        )

        if cached:
            log.info(
                "graph.enrich.cache_hit",
                task_id=task.task_id,
                domain=c.domain.value,
            )
            # Inject cached output — gate node will complete the task
            task.action_output  = cached
            task.enriched_context = "CACHE HIT — skipped enrichment and act"
            return {**state, "task": task}

        # Build enrichment context from classifier entities
        entities    = c.extracted_entities
        key_terms   = entities.get("key_terms", [])
        systems     = entities.get("systems_mentioned", [])
        urgency     = entities.get("urgency_signals", [])

        enriched = f"""=== CLASSIFICATION ===
Domain:     {c.domain.value}
Priority:   {c.priority.value}
Complexity: {c.complexity_score}
Confidence: {c.confidence}
Reasoning:  {c.reasoning}

=== EXTRACTED ENTITIES ===
Key Terms:      {", ".join(key_terms)  if key_terms else "none"}
Systems:        {", ".join(systems)    if systems   else "none"}
Urgency:        {", ".join(urgency)    if urgency   else "none"}

=== RAG CONTEXT ===
[Phase 2 — Supabase vector search results will appear here]
Domain: {c.domain.value}
Query:  {task.raw_content[:200]}
"""

        task.enriched_context = enriched.strip()

        log.info(
            "graph.enrich.done",
            task_id=task.task_id,
            has_key_terms=bool(key_terms),
            has_systems=bool(systems),
            cache_miss=True,
        )

        return {**state, "task": task}

    except Exception as e:
        log.error("graph.enrich.error", task_id=task.task_id, error=str(e))
        # Enrichment failure is non-fatal
        # Continue with raw content only
        task.enriched_context = f"Enrichment unavailable: {str(e)}"
        return {**state, "task": task}


# ── Node: Act ─────────────────────────────────────────────────────────────────

async def node_act(state: GraphState) -> GraphState:
    """
    Action agent — generates the domain-specific output.
    Uses the model tier resolved by the router.

    If action_output is already set (cache hit from enrich),
    skips the model call entirely.

    Phase 2: MCP tool calls injected after model output.
             create_jira_ticket, send_slack_alert, etc.
    """
    task      = state["task"]
    model_id  = state.get("model_id")
    tier      = state.get("model_tier", ModelTier.SONNET)
    c         = task.classification

    # Cache hit — action_output already set by enrich node
    if task.action_output:
        log.info("graph.act.skipped_cache_hit", task_id=task.task_id)
        return state

    if not c:
        log.warning("graph.act.no_classification", task_id=task.task_id)
        return state

    log.info(
        "graph.act.start",
        task_id=task.task_id,
        domain=c.domain.value,
        tier=tier.value if tier else "unknown",
        model_id=model_id,
    )

    # Get domain-specific action prompt
    domain  = c.domain if c else Domain.UNKNOWN
    prompt  = get_prompt(domain=domain, task="act")

    # Build user message
    user_message = f"""TASK CONTENT:
{task.raw_content}

ENRICHMENT CONTEXT:
{task.enriched_context or "No enrichment available"}

SOURCE: {task.source}
ORG: {task.org_id}
PRIORITY: {c.priority.value if c else "unknown"}"""

    try:
        response = await call_model(
            system=prompt.system,
            user=user_message,
            tier=tier or ModelTier.SONNET,
            max_tokens=prompt.max_tokens,
        )

        task.action_output   = response.content
        task.total_tokens   += response.total_tokens
        task.total_cost_usd += response.cost_usd

        # Phase 2 — MCP tool calls go here
        # Based on domain + action_output, trigger:
        # - create_jira_ticket (incident, compliance, vendor)
        # - send_slack_alert (incident, critical priority)
        # - update_salesforce (sales)
        # - send_email_draft (rfp, support)
        # task.mcp_actions_taken.append("jira:created:AG-1234")

        log.info(
            "graph.act.done",
            task_id=task.task_id,
            domain=domain.value,
            tier=tier.value if tier else "unknown",
            tokens=response.total_tokens,
            cost_usd=round(response.cost_usd, 6),
            latency_ms=response.latency_ms,
            output_preview=response.content[:100],
        )

        return {**state, "task": task}

    except Exception as e:
        log.error("graph.act.error", task_id=task.task_id, error=str(e))
        task.error = str(e)
        return {**state, "task": task, "error": str(e)}


# ── Node: Gate ────────────────────────────────────────────────────────────────

async def node_gate(state: GraphState) -> GraphState:
    """
    Confidence gate — final decision node.

    confidence >= threshold → COMPLETED (auto)
    confidence <  threshold → HITL (human review queue)

    Also caches output for repeatable domain queries.
    """
    task = state["task"]
    c    = task.classification

    if not c:
        task.status       = TaskStatus.COMPLETED
        task.completed_at = datetime.utcnow()
        return {**state, "task": task}

    if c.requires_hitl:
        task.status = TaskStatus.HITL
        log.info(
            "graph.gate.hitl",
            task_id=task.task_id,
            confidence=c.confidence,
            threshold=settings.hitl_confidence_threshold,
            domain=c.domain.value,
        )
    else:
        task.status       = TaskStatus.COMPLETED
        task.completed_at = datetime.utcnow()

        # Cache output for repeatable domains
        if task.action_output:
            from app.services.task_store import task_store
            task_store.cache.set(
                org_id=task.org_id,
                content=task.raw_content,
                domain=c.domain,
                output=task.action_output,
            )

    return {**state, "task": task}


# ── Conditional Edges ─────────────────────────────────────────────────────────

def route_after_classify(state: GraphState) -> str:
    """After classify: fail fast on errors, else enrich."""
    if state.get("error") or state["task"].status == TaskStatus.FAILED:
        return "end"
    return "enrich"


def route_after_act(state: GraphState) -> str:
    """After act: always go to gate (gate handles errors too)."""
    return "gate"


# ── Build + Compile Graph ─────────────────────────────────────────────────────

def build_graph() -> StateGraph:
    graph = StateGraph(GraphState)

    # Register nodes
    graph.add_node("classify", node_classify)
    graph.add_node("enrich",   node_enrich)
    graph.add_node("act",      node_act)
    graph.add_node("gate",     node_gate)

    # Entry point
    graph.set_entry_point("classify")

    # Edges
    graph.add_conditional_edges(
        "classify",
        route_after_classify,
        {"enrich": "enrich", "end": END},
    )
    graph.add_edge("enrich", "act")
    graph.add_conditional_edges(
        "act",
        route_after_act,
        {"gate": "gate"},
    )
    graph.add_edge("gate", END)

    return graph.compile()


# Singleton
# Import this everywhere. One compiled graph per process.

agentops_graph = build_graph()