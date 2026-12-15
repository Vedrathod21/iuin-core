"""API integration tests for IUIN Core (Phases 1–4)."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "healthy"
    assert data["brand"] == "Cloud Dynasty"
    assert "mock_mode" in data
    assert "1-models" in data["phases_active"]
    assert "4-knowledge" in data["phases_active"]
    assert "7-marketplace" in data["phases_active"]


def test_root():
    resp = client.get("/")
    assert resp.status_code == 200
    data = resp.json()
    assert data["abbr"] == "IUIN"
    assert "Cloud Dynasty" in data["brand"]
    assert "1" in data["phases"]


def test_list_nodes():
    resp = client.get("/v1/nodes")
    assert resp.status_code == 200
    nodes = resp.json()
    assert len(nodes) >= 3
    ids = {n["node_id"] for n in nodes}
    assert "model-a" in ids


def test_create_task_success():
    payload = {
        "title": "IUIN Architecture Research",
        "question": "Design a scalable multi-model intelligence network.",
        "context": "Open-source cloud-based infrastructure.",
        "constraints": [
            "Use independent model analysis",
            "Identify technical risks",
            "Provide evidence requirements",
        ],
        "use_agents": True,
        "ingest_knowledge": True,
        "use_domains": True,
        "use_distributed": True,
    }
    resp = client.post("/v1/tasks", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] in ("completed", "partial")
    assert data["task_id"].startswith("task-")
    report = data["report"]
    assert report is not None
    assert len(report["model_results"]) == 3
    assert report["comparison"] is not None
    assert report["executive_summary"]
    assert report["brand"] == "Cloud Dynasty · IUIN"
    # Phase 3
    assert report["agent_plan"] is not None
    assert report["agent_plan"]["subtask_count"] >= 4
    assert report["agent_research"] is not None
    # Phase 4
    assert report["knowledge"] is not None
    assert report["knowledge"]["verification_status"] == "UNVERIFIED"
    assert "domain_results" in report
    assert report.get("distributed_execution") is not None
    statuses = [r["status"] for r in report["model_results"]]
    assert all(s == "completed" for s in statuses)


def test_create_task_validation_error():
    resp = client.post("/v1/tasks", json={"title": ""})
    assert resp.status_code == 422
