"""
AgentOps — Task Store
Thread-safe in-memory store for Phase 1.
Designed to swap to Supabase in Phase 2 — callers never change.

Query cache built in for Knowledge Q&A and HR domains.
Same questions asked repeatedly = free answers after first call.
"""

import hashlib
import threading
from typing import Optional
from datetime import datetime
from collections import defaultdict

import structlog

from app.models.schemas import AgentTask, TaskStatus, Domain

log = structlog.get_logger()


# ── Query Cache ───────────────────────────────────────────────────────────────

class QueryCache:
    """
    Simple hash-based cache for repeated queries.
    Caches on org_id + content hash only.
    Domain is not part of the key — same question always
    gets the same answer regardless of classification.

    Used by Knowledge Q&A and HR domains primarily,
    but any repeated signal benefits from caching.
    """

    def __init__(self, max_size: int = 500):
        self._cache: dict[str, str] = {}
        self._hits: int = 0
        self._misses: int = 0
        self._max_size = max_size
        self._lock = threading.Lock()

    def _make_key(self, org_id: str, content: str) -> str:
        raw = f"{org_id}:{content.strip().lower()}"
        return hashlib.sha256(raw.encode()).hexdigest()[:16]

    def get(self, org_id: str, content: str, domain: Domain) -> Optional[str]:
        key = self._make_key(org_id, content)
        with self._lock:
            result = self._cache.get(key)
            if result:
                self._hits += 1
                log.debug("query_cache.hit", key=key, domain=domain)
            else:
                self._misses += 1
            return result

    def set(self, org_id: str, content: str, domain: Domain, output: str) -> None:
        key = self._make_key(org_id, content)
        with self._lock:
            if len(self._cache) >= self._max_size:
                oldest = next(iter(self._cache))
                del self._cache[oldest]
            self._cache[key] = output
            log.debug("query_cache.set", key=key, domain=domain)

    @property
    def stats(self) -> dict:
        with self._lock:
            total = self._hits + self._misses
            hit_rate = round(self._hits / total * 100, 1) if total > 0 else 0.0
            return {
                "hits": self._hits,
                "misses": self._misses,
                "total": total,
                "hit_rate_pct": hit_rate,
                "cached_entries": len(self._cache),
            }
            
# ── Task Store ────────────────────────────────────────────────────────────────

class TaskStore:
    """
    Thread-safe in-memory task store.

    Phase 1: dict-backed, in-process
    Phase 2: swap _store operations for Supabase calls
             — public interface stays identical

    All callers use:
        task_store.save(task)
        task_store.get(task_id)
        task_store.update(task)
    """

    def __init__(self):
        self._store: dict[str, AgentTask] = {}
        self._lock = threading.Lock()
        self.cache = QueryCache()

    # ── Write ──────────────────────────────────────────────────────────────

    def save(self, task: AgentTask) -> None:
        """Save a new task. Overwrites if task_id already exists."""
        with self._lock:
            self._store[task.task_id] = task
        log.debug("task_store.saved", task_id=task.task_id, org=task.org_id)

    def update(self, task: AgentTask) -> None:
        """Update an existing task in place."""
        with self._lock:
            self._store[task.task_id] = task
        log.debug(
            "task_store.updated",
            task_id=task.task_id,
            status=task.status,
            cost=round(task.total_cost_usd, 6),
        )

    # ── Read ───────────────────────────────────────────────────────────────

    def get(self, task_id: str) -> Optional[AgentTask]:
        """Get a single task by ID. Returns None if not found."""
        with self._lock:
            return self._store.get(task_id)

    def list_by_org(self, org_id: str) -> list[AgentTask]:
        """All tasks for a specific org."""
        with self._lock:
            return [t for t in self._store.values() if t.org_id == org_id]

    def list_pending_hitl(self) -> list[AgentTask]:
        """All tasks currently awaiting human review."""
        with self._lock:
            return [
                t for t in self._store.values()
                if t.status == TaskStatus.HITL
            ]

    def list_by_status(self, status: TaskStatus) -> list[AgentTask]:
        """All tasks with a specific status."""
        with self._lock:
            return [t for t in self._store.values() if t.status == status]

    def list_by_domain(self, domain: Domain) -> list[AgentTask]:
        """All tasks classified under a specific domain."""
        with self._lock:
            return [
                t for t in self._store.values()
                if t.classification and t.classification.domain == domain
            ]

    def all(self) -> list[AgentTask]:
        """All tasks across all orgs."""
        with self._lock:
            return list(self._store.values())

    # ── Stats ──────────────────────────────────────────────────────────────

    def stats(self) -> dict:
        """
        Platform-wide stats snapshot.
        Called by observability router for the dashboard.
        """
        with self._lock:
            tasks = list(self._store.values())

        if not tasks:
            return {
                "total_tasks": 0,
                "status_distribution": {},
                "domain_distribution": {},
                "tier_distribution": {},
                "total_cost_usd": 0.0,
                "total_tokens": 0,
                "hitl_count": 0,
                "cache_stats": self.cache.stats,
            }

        status_counts = defaultdict(int)
        domain_counts = defaultdict(int)
        tier_counts   = defaultdict(int)
        total_cost    = 0.0
        total_tokens  = 0
        hitl_count    = 0

        for t in tasks:
            status_counts[t.status.value] += 1
            total_cost   += t.total_cost_usd
            total_tokens += t.total_tokens

            if t.status == TaskStatus.HITL:
                hitl_count += 1

            if t.classification:
                domain_counts[t.classification.domain.value] += 1
                tier_counts[t.classification.model_tier.value] += 1

        return {
            "total_tasks":          len(tasks),
            "status_distribution":  dict(status_counts),
            "domain_distribution":  dict(domain_counts),
            "tier_distribution":    dict(tier_counts),
            "total_cost_usd":       round(total_cost, 6),
            "total_tokens":         total_tokens,
            "avg_cost_per_task":    round(total_cost / len(tasks), 6),
            "hitl_count":           hitl_count,
            "hitl_rate_pct":        round(hitl_count / len(tasks) * 100, 1),
            "cache_stats":          self.cache.stats,
        }

    @property
    def total_tasks(self) -> int:
        with self._lock:
            return len(self._store)


# Singleton

task_store = TaskStore()