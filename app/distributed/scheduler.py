"""Distributed scheduler with recovery simulation — Phase 6."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Coroutine, Dict, List, Optional
from uuid import uuid4

from app.distributed.workers import get_worker_pool, WorkerRecord


@dataclass
class ExecutionRecord:
    execution_id: str
    task_id: str
    worker_id: Optional[str]
    status: str  # queued | running | completed | failed | recovered
    attempts: int = 0
    max_attempts: int = 2
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    error: Optional[str] = None
    result: Any = None

    def to_dict(self) -> dict:
        return {
            "execution_id": self.execution_id,
            "task_id": self.task_id,
            "worker_id": self.worker_id,
            "status": self.status,
            "attempts": self.attempts,
            "max_attempts": self.max_attempts,
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "completed_at": self.completed_at.isoformat() if self.completed_at else None,
            "error": self.error,
        }


class DistributedScheduler:
    def __init__(self) -> None:
        self._executions: Dict[str, ExecutionRecord] = {}
        self.pool = get_worker_pool()

    def list_executions(self) -> List[ExecutionRecord]:
        return list(self._executions.values())

    async def submit(
        self,
        task_id: str,
        work: Callable[[], Coroutine[Any, Any, Any]],
        require_gpu: bool = False,
        max_attempts: int = 2,
    ) -> ExecutionRecord:
        """Allocate a worker, run work, release worker. Retry on failure (prototype recovery)."""
        exec_id = f"exec-{uuid4().hex[:10]}"
        record = ExecutionRecord(
            execution_id=exec_id,
            task_id=task_id,
            worker_id=None,
            status="queued",
            max_attempts=max_attempts,
        )
        self._executions[exec_id] = record

        last_error = None
        for attempt in range(1, max_attempts + 1):
            record.attempts = attempt
            worker = self.pool.allocate(task_id, require_gpu=require_gpu)
            if not worker:
                # no capacity — wait briefly and retry once
                await asyncio.sleep(0.05)
                worker = self.pool.allocate(task_id, require_gpu=False)
            if not worker:
                record.status = "failed"
                record.error = "No available workers"
                record.completed_at = datetime.now(timezone.utc)
                return record

            record.worker_id = worker.worker_id
            record.status = "running"
            record.started_at = datetime.now(timezone.utc)
            try:
                result = await work()
                record.result = result
                record.status = "completed" if attempt == 1 else "recovered"
                record.completed_at = datetime.now(timezone.utc)
                self.pool.release(worker.worker_id, success=True)
                return record
            except Exception as exc:
                last_error = str(exc)
                self.pool.release(worker.worker_id, success=False)
                record.error = last_error
                if attempt < max_attempts:
                    record.status = "queued"  # retry
                    await asyncio.sleep(0.02)
                else:
                    record.status = "failed"
                    record.completed_at = datetime.now(timezone.utc)
        return record


_scheduler: Optional[DistributedScheduler] = None


def get_scheduler() -> DistributedScheduler:
    global _scheduler
    if _scheduler is None:
        _scheduler = DistributedScheduler()
    return _scheduler
