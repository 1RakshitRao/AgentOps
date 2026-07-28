"""
AgentOps — FastAPI Entry Point
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import structlog

from app.routers.intake import router as intake_router
from app.routers.observability import router as observability_router

log = structlog.get_logger()


@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info(
        "agentops.startup",
        version="0.1.0",
        phase="1 — Core Engine",
    )
    yield
    log.info("agentops.shutdown")


app = FastAPI(
    title="AgentOps",
    description="Enterprise Agentic Intelligence Platform",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(intake_router)
app.include_router(observability_router)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "platform": "AgentOps",
        "version": "0.1.0",
    }


@app.get("/")
async def root():
    return {
        "platform": "AgentOps",
        "version": "0.1.0",
        "phase": "1 — Core Engine",
        "endpoints": {
            "intake":      "/intake/",
            "webhooks": [
                "/intake/webhook/pagerduty",
                "/intake/webhook/datadog",
                "/intake/webhook/slack",
            ],
            "task_status": "/intake/task/{task_id}",
            "hitl_review": "/intake/task/{task_id}/review",
            "metrics":     "/metrics/summary",
            "docs":        "/docs",
        }
    }