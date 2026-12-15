"""Phase 5 — Domain intelligence tests."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_list_domains():
    resp = client.get("/v1/domains")
    assert resp.status_code == 200
    domains = resp.json()
    ids = {d["domain_id"] for d in domains}
    assert "domain-interior-001" in ids
    assert "domain-cafe-001" in ids
    assert "domain-logic-001" in ids


def test_run_interior_domain():
    resp = client.post(
        "/v1/domains/interior_design/run",
        params={"title": "Office redesign", "question": "Plan lighting and furniture for a focus room"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "completed"
    assert data["output"]["domain"] == "interior_design"


def test_run_cafe_domain():
    resp = client.post(
        "/v1/domains/cafe_design/run",
        params={"title": "New cafe", "question": "Design kitchen layout and customer flow"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "completed"


def test_task_triggers_domains():
    payload = {
        "title": "Cloud Dynasty Cafe Interior",
        "question": "Design a cafe interior with kitchen layout and lighting",
        "use_agents": False,
        "use_domains": True,
        "ingest_knowledge": False,
        "use_distributed": False,
    }
    resp = client.post("/v1/tasks", json=payload)
    assert resp.status_code == 200
    report = resp.json()["report"]
    assert len(report.get("domain_results", [])) >= 1
