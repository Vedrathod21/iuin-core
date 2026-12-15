"""Simulated worker pool & resource accounting — Phase 6."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional
from uuid import uuid4


class WorkerStatus(str, Enum):
    IDLE = "idle"
    BUSY = "busy"
    OFFLINE = "offline"
    DRAINING = "draining"


@dataclass
class WorkerRecord:
    worker_id: str
    name: str
    region: str = "local"
    cpu_cores: int = 4
    memory_gb: float = 8.0
    has_gpu: bool = False
    gpu_memory_gb: float = 0.0
    status: WorkerStatus = WorkerStatus.IDLE
    current_task_id: Optional[str] = None
    tasks_completed: int = 0
    tasks_failed: int = 0
    last_heartbeat: datetime = field(default_factory=lambda: datetime.now(timezone.utc))

    def to_dict(self) -> dict:
        return {
            "worker_id": self.worker_id,
            "name": self.name,
            "region": self.region,
            "cpu_cores": self.cpu_cores,
            "memory_gb": self.memory_gb,
            "has_gpu": self.has_gpu,
            "gpu_memory_gb": self.gpu_memory_gb,
            "status": self.status.value,
            "current_task_id": self.current_task_id,
            "tasks_completed": self.tasks_completed,
            "tasks_failed": self.tasks_failed,
            "last_heartbeat": self.last_heartbeat.isoformat(),
        }


class WorkerPool:
    def __init__(self) -> None:
        self._workers: Dict[str, WorkerRecord] = {}
        self._seed()

    def _seed(self) -> None:
        seeds = [
            WorkerRecord("worker-cpu-01", "CPU Worker Alpha", region="local", cpu_cores=4, memory_gb=8),
            WorkerRecord("worker-cpu-02", "CPU Worker Beta", region="local", cpu_cores=8, memory_gb=16),
            WorkerRecord(
                "worker-gpu-01",
                "GPU Worker Orion",
                region="cloud-sim",
                cpu_cores=8,
                memory_gb=32,
                has_gpu=True,
                gpu_memory_gb=24.0,
            ),
        ]
        for w in seeds:
            self._workers[w.worker_id] = w

    def list(self, only_idle: bool = False, require_gpu: bool = False) -> List[WorkerRecord]:
        items = list(self._workers.values())
        if only_idle:
            items = [w for w in items if w.status == WorkerStatus.IDLE]
        if require_gpu:
            items = [w for w in items if w.has_gpu]
        return items

    def get(self, worker_id: str) -> Optional[WorkerRecord]:
        return self._workers.get(worker_id)

    def allocate(self, task_id: str, require_gpu: bool = False) -> Optional[WorkerRecord]:
        candidates = self.list(only_idle=True, require_gpu=require_gpu)
        if not candidates:
            # try any idle if GPU not strictly required fallback already handled
            return None
        # simple: pick highest memory
        worker = max(candidates, key=lambda w: (w.gpu_memory_gb, w.memory_gb, w.cpu_cores))
        worker.status = WorkerStatus.BUSY
        worker.current_task_id = task_id
        worker.last_heartbeat = datetime.now(timezone.utc)
        return worker

    def release(self, worker_id: str, success: bool = True) -> Optional[WorkerRecord]:
        w = self._workers.get(worker_id)
        if not w:
            return None
        w.status = WorkerStatus.IDLE
        w.current_task_id = None
        if success:
            w.tasks_completed += 1
        else:
            w.tasks_failed += 1
        w.last_heartbeat = datetime.now(timezone.utc)
        return w

    def register(
        self,
        name: str,
        region: str = "local",
        cpu_cores: int = 4,
        memory_gb: float = 8.0,
        has_gpu: bool = False,
        gpu_memory_gb: float = 0.0,
    ) -> WorkerRecord:
        wid = f"worker-{uuid4().hex[:8]}"
        w = WorkerRecord(
            worker_id=wid,
            name=name,
            region=region,
            cpu_cores=cpu_cores,
            memory_gb=memory_gb,
            has_gpu=has_gpu,
            gpu_memory_gb=gpu_memory_gb,
        )
        self._workers[wid] = w
        return w

    def resource_summary(self) -> dict:
        workers = list(self._workers.values())
        return {
            "total_workers": len(workers),
            "idle": sum(1 for w in workers if w.status == WorkerStatus.IDLE),
            "busy": sum(1 for w in workers if w.status == WorkerStatus.BUSY),
            "offline": sum(1 for w in workers if w.status == WorkerStatus.OFFLINE),
            "gpu_workers": sum(1 for w in workers if w.has_gpu),
            "total_cpu_cores": sum(w.cpu_cores for w in workers),
            "total_memory_gb": sum(w.memory_gb for w in workers),
            "tasks_completed": sum(w.tasks_completed for w in workers),
            "tasks_failed": sum(w.tasks_failed for w in workers),
        }


_pool: Optional[WorkerPool] = None


def get_worker_pool() -> WorkerPool:
    global _pool
    if _pool is None:
        _pool = WorkerPool()
    return _pool