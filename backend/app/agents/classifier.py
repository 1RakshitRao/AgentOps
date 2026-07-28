"""
AgentOps — Classifier Agent
First node in every pipeline run. Always uses the FAST tier (Haiku/phi4-mini).
Classifies every incoming signal by domain, priority, complexity, and confidence.
Cheap and fast — this runs on 100% of tasks.
"""

import json
import structlog

from app.models.schemas import (
    AgentTask, ClassificationResult,
    Domain, Priority, ModelTier, TaskStatus
)
from app.services.model_client import call_model
from app.services.prompt_manager import get_prompt
from app.services.router import tier_from_complexity
from app.config import get_settings

log = structlog.get_logger()
settings = get_settings()


# ── JSON Parser ───────────────────────────────────────────────────────────────

def _parse_classification(raw: str, task_id: str) -> dict:
    """
    Parse classifier JSON output robustly.
    Handles common model quirks:
    - Markdown code fences (```json ... ```)
    - Leading/trailing whitespace
    - Partial JSON with missing fields
    """
    text = raw.strip()

    # Strip markdown code fences if present
    if text.startswith("```"):
        lines = text.split("\n")
        # Remove first line (```json or ```) and last line (```)
        lines = [l for l in lines if not l.startswith("```")]
        text = "\n".join(lines).strip()

    # Find the first { and last } to extract JSON
    start = text.find("{")
    end   = text.rfind("}") + 1
    if start != -1 and end > start:
        text = text[start:end]

    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        log.warning(
            "classifier.parse_error",
            task_id=task_id,
            error=str(e),
            raw_preview=raw[:200],
        )
        return {}


# ── Fallback Result ───────────────────────────────────────────────────────────

def _fallback_result(task: AgentTask, reason: str) -> ClassificationResult:
    """
    Return a safe fallback when classification fails.
    Routes to HITL so a human can review.
    """
    log.warning(
        "classifier.fallback",
        task_id=task.task_id,
        reason=reason,
    )
    return ClassificationResult(
        task_id=task.task_id,
        domain=Domain.UNKNOWN,
        priority=Priority.MEDIUM,
        complexity_score=0.5,
        model_tier=ModelTier.SONNET,
        confidence=0.0,
        requires_hitl=True,
        reasoning=f"Fallback — {reason}",
        extracted_entities={},
        tokens_used=0,
        cost_usd=0.0,
    )


# ── Classifier ────────────────────────────────────────────────────────────────

async def classify_task(task: AgentTask) -> ClassificationResult:
    """
    Classify an incoming AgentTask.

    Always uses FAST tier (Haiku in prod, phi4-mini locally).
    Returns ClassificationResult with domain, priority,
    complexity score, confidence, and extracted entities.

    On any failure — returns a fallback result routed to HITL.
    Never raises — the graph continues regardless.
    """
    log.info(
        "classifier.start",
        task_id=task.task_id,
        org_id=task.org_id,
        source=task.source,
    )

    # Get classifier prompt — V1 by default
    # Switch to V2 by setting CLASSIFIER_VERSION=v2 in .env (Phase 3)
    prompt = get_prompt(domain=Domain.UNKNOWN, task="classify", version="v1")

    # Build user message
    user_message = f"""SOURCE: {task.source}
METADATA: {json.dumps(task.metadata, default=str)}
CONTENT:
{task.raw_content}"""

    # Call model — always HAIKU tier for classification
    try:
        response = await call_model(
            system=prompt.system,
            user=user_message,
            tier=ModelTier.HAIKU,
            max_tokens=prompt.max_tokens,
        )
    except RuntimeError as e:
        return _fallback_result(task, str(e))
    except Exception as e:
        log.error("classifier.call_error", task_id=task.task_id, error=str(e))
        return _fallback_result(task, f"Model call failed: {str(e)}")

    # Parse response
    data = _parse_classification(response.content, task.task_id)

    if not data:
        return _fallback_result(task, "Empty or unparseable response")

    # Extract fields with safe defaults
    try:
        domain_str   = data.get("domain", "unknown")
        priority_str = data.get("priority", "medium")
        complexity   = float(data.get("complexity_score", 0.5))
        confidence   = float(data.get("confidence", 0.5))
        reasoning    = data.get("reasoning", "")
        entities     = data.get("extracted_entities", {})

        # Clamp scores to valid range
        complexity = max(0.0, min(1.0, complexity))
        confidence = max(0.0, min(1.0, confidence))

        # Validate domain
        try:
            domain = Domain(domain_str)
        except ValueError:
            log.warning(
                "classifier.unknown_domain",
                task_id=task.task_id,
                domain_str=domain_str,
            )
            domain = Domain.UNKNOWN

        # Validate priority
        try:
            priority = Priority(priority_str)
        except ValueError:
            priority = Priority.MEDIUM

        # Resolve model tier from complexity
        model_tier = tier_from_complexity(complexity)

        # Determine if HITL required
        requires_hitl = confidence < settings.hitl_confidence_threshold

        result = ClassificationResult(
            task_id=task.task_id,
            domain=domain,
            priority=priority,
            complexity_score=complexity,
            model_tier=model_tier,
            confidence=confidence,
            requires_hitl=requires_hitl,
            reasoning=reasoning,
            extracted_entities=entities,
            tokens_used=response.total_tokens,
            cost_usd=response.cost_usd,
        )

        log.info(
            "classifier.complete",
            task_id=task.task_id,
            domain=domain.value,
            priority=priority.value,
            complexity=complexity,
            confidence=confidence,
            tier=model_tier.value,
            requires_hitl=requires_hitl,
            tokens=response.total_tokens,
            cost_usd=round(response.cost_usd, 6),
            latency_ms=response.latency_ms,
            provider=response.provider,
        )

        return result

    except Exception as e:
        log.error(
            "classifier.parse_fields_error",
            task_id=task.task_id,
            error=str(e),
            data=data,
        )
        return _fallback_result(task, f"Field extraction failed: {str(e)}")