"""Orchestrator tests."""

import pytest
from app.schemas import TaskRequest
from app.orchestrator import run_collaborative_task


@pytest.mark.asyncio
async def test_run_collaborative_task_mock():
    request = TaskRequest(
        title="Test Research",
        question="What are the benefits of multi-model collaboration?",
        context="Prototype environment",
        constraints=["Keep answers concise"],
    )
    report = await run_collaborative_task(request)
    assert report.task_id.startswith("task-")
    assert report.status.value in ("completed", "partial", "failed")
    assert len(report.model_results) == 3
    assert report.comparison is not None
    assert report.executive_summary
    assert "Cloud Dynasty" in report.brand
    assert len(report.verification_notes) > 0