"""Phase 6 — Distributed workers tests."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_list_workers():
    resp = client.get("/v1/workers")
    assert resp.status_code == 200
    workers = resp.json()
    assert len(workers) >= 3
    assert any(w["has_gpu"] for w in workers)


def test_workers_summary():
    resp = client.get("/v1/workers/summary")
    assert resp.status_code == 200
    s = resp.json()
    assert s["total_workers"] >= 3
    assert "total_cpu_cores" in s


def test_register_worker():
    resp = client.post(
        "/v1/workers/register",
        params={"name": "Test Worker", "cpu_cores": 2, "memory_gb": 4},
    )
    assert resp.status_code == 200
    assert resp.json()["name"] == "Test Worker"


def test_task_uses_distributed():
    payload = {
        "title": "Distributed run",
        "question": "Simple analysis task",
        "use_agents": False,
        "use_domains": False,
        "ingest_knowledge": False,
        "use_distributed": True,
    }
    resp = client.post("/v1/tasks", json=payload)
    assert resp.status_code == 200
    report = resp.json()["report"]
    assert report.get("distributed_execution") is not None
    assert report["distributed_execution"]["status"] in ("completed", "recovered")
