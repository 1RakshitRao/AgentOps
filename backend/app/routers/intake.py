"""
AgentOps — Intake Gateway
All external signals enter here. Every endpoint returns 202 immediately.
Processing happens async in the background via LangGraph.

Endpoints:
    POST /intake/              → universal signal intake
    POST /intake/webhook/pagerduty  → PagerDuty adapter
    POST /intake/webhook/datadog    → Datadog adapter
    POST /intake/webhook/slack      → Slack event adapter
    GET  /intake/task/{task_id}     → poll task status + result
    POST /intake/task/{task_id}/review → HITL review submission
"""

from fastapi import APIRouter, BackgroundTasks, HTTPException, Header
from fastapi.responses import JSONResponse
from typing import Optional
import structlog

from app.models.schemas import (
    IntakePayload, IntakeResponse, TaskStatusResponse,
    AgentTask, TaskStatus, HITLReviewRequest, Domain
)
from app.services.task_store import task_store
from app.agents.graph import agentops_graph

log = structlog.get_logger()
router = APIRouter(prefix="/intake", tags=["Intake"])


# ── Pipeline Runner ───────────────────────────────────────────────────────────

async def run_pipeline(task: AgentTask) -> None:
    """
    Run the full AgentOps graph in the background.
    Called via FastAPI BackgroundTasks — never blocks the HTTP response.
    """
    log.info("pipeline.start", task_id=task.task_id, org_id=task.org_id)

    try:
        result = await agentops_graph.ainvoke({
            "task":       task,
            "model_id":   None,
            "model_tier": None,
            "error":      None,
        })

        final_task: AgentTask = result["task"]
        task_store.update(final_task)

        log.info(
            "pipeline.complete",
            task_id=task.task_id,
            status=final_task.status.value,
            domain=final_task.classification.domain.value if final_task.classification else "unknown",
            total_tokens=final_task.total_tokens,
            total_cost_usd=round(final_task.total_cost_usd, 6),
            mcp_actions=final_task.mcp_actions_taken,
        )

    except Exception as e:
        log.error("pipeline.failed", task_id=task.task_id, error=str(e))
        task.status = TaskStatus.FAILED
        task.error  = str(e)
        task_store.update(task)


# ── Helper: Build + Save Task ─────────────────────────────────────────────────

def _create_task(payload: IntakePayload) -> AgentTask:
    """Build an AgentTask from an IntakePayload and save to store."""
    task = AgentTask(
        task_id=payload.task_id,
        org_id=payload.org_id,
        source=payload.source,
        raw_content=payload.raw_content,
        metadata=payload.metadata,
        status=TaskStatus.PENDING,
    )
    task_store.save(task)
    return task


# ── Universal Intake ──────────────────────────────────────────────────────────

@router.post("/", response_model=IntakeResponse, status_code=202)
async def ingest_signal(
    payload: IntakePayload,
    background_tasks: BackgroundTasks,
):
    """
    Universal signal intake.
    Accepts any enterprise event from any source.
    Returns 202 immediately — processing is async.

    Example:
        POST /intake/
        {
            "source": "pagerduty",
            "org_id": "acme-corp",
            "raw_content": "CRITICAL: CPU at 98% on prod-api-03",
            "metadata": {"alert_id": "PD-8821"}
        }
    """
    task = _create_task(payload)
    background_tasks.add_task(run_pipeline, task)

    log.info(
        "intake.accepted",
        task_id=task.task_id,
        org_id=task.org_id,
        source=task.source,
        content_preview=payload.raw_content[:80],
    )

    return IntakeResponse(
        task_id=task.task_id,
        status=TaskStatus.PENDING,
        message="Signal accepted. Processing started.",
    )


# ── Webhook: PagerDuty ────────────────────────────────────────────────────────

@router.post("/webhook/pagerduty", response_model=IntakeResponse, status_code=202)
async def webhook_pagerduty(
    payload: dict,
    background_tasks: BackgroundTasks,
    x_org_id: Optional[str] = Header(default="default"),
):
    """
    PagerDuty webhook adapter.
    Transforms PagerDuty payload format into AgentOps signal.
    Configure in PagerDuty: Webhooks V3 → this endpoint.
    """
    # PagerDuty sends events as a list of messages
    messages = payload.get("messages", [payload])
    msg      = messages[0] if isinstance(messages, list) and messages else payload
    incident = msg.get("incident", {})
    service  = incident.get("service", {})

    raw = (
        f"PAGERDUTY ALERT\n"
        f"Title:    {incident.get('title', 'Unknown alert')}\n"
        f"Status:   {incident.get('status', 'unknown')}\n"
        f"Urgency:  {incident.get('urgency', 'unknown')}\n"
        f"Service:  {service.get('name', 'unknown')}\n"
        f"Created:  {incident.get('created_at', '')}\n"
        f"Details:  {incident.get('body', {}).get('details', '')}"
    )

    intake = IntakePayload(
        source="pagerduty",
        org_id=x_org_id or "default",
        raw_content=raw,
        metadata={
            "incident_id": incident.get("id"),
            "urgency":     incident.get("urgency"),
            "service":     service.get("name"),
        }
    )

    task = _create_task(intake)
    background_tasks.add_task(run_pipeline, task)

    log.info("intake.pagerduty", task_id=task.task_id, org_id=task.org_id)

    return IntakeResponse(
        task_id=task.task_id,
        status=TaskStatus.PENDING,
        message="PagerDuty alert accepted.",
    )


# ── Webhook: Datadog ──────────────────────────────────────────────────────────

@router.post("/webhook/datadog", response_model=IntakeResponse, status_code=202)
async def webhook_datadog(
    payload: dict,
    background_tasks: BackgroundTasks,
    x_org_id: Optional[str] = Header(default="default"),
):
    """
    Datadog webhook adapter.
    Configure in Datadog: Integrations → Webhooks → this endpoint.
    """
    raw = (
        f"DATADOG ALERT\n"
        f"Alert:    {payload.get('alert_title', payload.get('title', 'Unknown'))}\n"
        f"Type:     {payload.get('alert_type', 'unknown')}\n"
        f"Priority: {payload.get('priority', 'unknown')}\n"
        f"Host:     {payload.get('host', 'unknown')}\n"
        f"Tags:     {', '.join(payload.get('tags', []))}\n"
        f"Message:  {payload.get('body', payload.get('text', ''))}"
    )

    intake = IntakePayload(
        source="datadog",
        org_id=x_org_id or "default",
        raw_content=raw,
        metadata={
            "event_type": payload.get("event_type"),
            "priority":   payload.get("priority"),
            "host":       payload.get("host"),
        }
    )

    task = _create_task(intake)
    background_tasks.add_task(run_pipeline, task)

    log.info("intake.datadog", task_id=task.task_id, org_id=task.org_id)

    return IntakeResponse(
        task_id=task.task_id,
        status=TaskStatus.PENDING,
        message="Datadog alert accepted.",
    )


# ── Webhook: Slack ────────────────────────────────────────────────────────────
@router.post("/webhook/slack", status_code=202)
async def webhook_slack(
    payload: dict,
    background_tasks: BackgroundTasks,
    x_org_id: Optional[str] = Header(default="default"),
):
    """
    Slack Events API adapter.
    Configure in Slack App: Event Subscriptions → this endpoint.
    Handles: message.channels, message.groups, app_mention
    """
    # Handle Slack URL verification challenge first
    # Slack requires echoing the challenge back — different response shape
    if payload.get("type") == "url_verification":
        return JSONResponse(content={"challenge": payload.get("challenge")})

    # Now safe to extract event
    event = payload.get("event", {})
    text  = event.get("text", "").strip()

    # Skip bot messages to avoid loops
    if event.get("bot_id") or not text:
        return JSONResponse(content={
            "task_id": "skipped",
            "status":  "completed",
            "message": "Bot message skipped.",
        })

    raw = (
        f"SLACK MESSAGE\n"
        f"Channel: {event.get('channel', 'unknown')}\n"
        f"User:    {event.get('user', 'unknown')}\n"
        f"Text:    {text}"
    )

    intake = IntakePayload(
        source="slack",
        org_id=x_org_id or "default",
        raw_content=raw,
        metadata={
            "channel":  event.get("channel"),
            "user":     event.get("user"),
            "event_ts": event.get("ts"),
        }
    )

    task = _create_task(intake)
    background_tasks.add_task(run_pipeline, task)

    log.info("intake.slack", task_id=task.task_id, org_id=task.org_id)

    return JSONResponse(
        status_code=202,
        content={
            "task_id":      task.task_id,
            "status":       "pending",
            "message":      "Slack message accepted.",
            "requires_hitl": False,
        }
    )


# ── Task Status ───────────────────────────────────────────────────────────────

@router.get("/task/{task_id}", response_model=TaskStatusResponse)
async def get_task_status(task_id: str):
    """
    Poll task status and result.
    Call this after POST /intake/ to get the processed output.

    Status flow:
        pending → processing → completed
        pending → processing → awaiting_human_review
        pending → processing → failed
    """
    task = task_store.get(task_id)

    if not task:
        raise HTTPException(
            status_code=404,
            detail=f"Task {task_id} not found."
        )

    return TaskStatusResponse(
        task_id=task.task_id,
        status=task.status,
        domain=task.classification.domain if task.classification else None,
        priority=task.classification.priority if task.classification else None,
        model_tier=task.classification.model_tier if task.classification else None,
        confidence=task.classification.confidence if task.classification else None,
        action_output=task.action_output,
        mcp_actions_taken=task.mcp_actions_taken,
        total_cost_usd=task.total_cost_usd,
        total_tokens=task.total_tokens,
        created_at=task.created_at,
        completed_at=task.completed_at,
        error=task.error,
    )


# ── HITL Review ───────────────────────────────────────────────────────────────

@router.post("/task/{task_id}/review", status_code=200)
async def submit_hitl_review(
    task_id: str,
    review: HITLReviewRequest,
):
    """
    Submit human-in-the-loop review decision.
    Only valid for tasks in awaiting_human_review status.

    approved=True  → task marked completed, output used as-is
                     or override_action used if provided
    approved=False → task marked failed, output discarded
    """
    task = task_store.get(task_id)

    if not task:
        raise HTTPException(
            status_code=404,
            detail=f"Task {task_id} not found."
        )

    if task.status != TaskStatus.HITL:
        raise HTTPException(
            status_code=400,
            detail=f"Task is not awaiting review. Current status: {task.status.value}"
        )

    from datetime import datetime

    if review.approved:
        task.status       = TaskStatus.COMPLETED
        task.completed_at = datetime.utcnow()

        if review.override_action:
            task.action_output = review.override_action

        task.mcp_actions_taken.append(
            f"hitl:approved:reviewer={review.reviewer_id}"
        )

        log.info(
            "hitl.approved",
            task_id=task_id,
            reviewer=review.reviewer_id,
            override=bool(review.override_action),
        )
    else:
        task.status = TaskStatus.FAILED
        task.mcp_actions_taken.append(
            f"hitl:rejected:reviewer={review.reviewer_id}"
        )

        log.info(
            "hitl.rejected",
            task_id=task_id,
            reviewer=review.reviewer_id,
            notes=review.notes,
        )

    if review.notes:
        task.metadata["hitl_notes"] = review.notes

    task_store.update(task)

    return {
        "task_id": task_id,
        "status":  task.status.value,
        "message": "Review submitted successfully.",
    }