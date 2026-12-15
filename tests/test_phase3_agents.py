"""Phase 3 — Agents tests."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_list_agents():
    resp = client.get("/v1/agents")
    assert resp.status_code == 200
    agents = resp.json()
    ids = {a["agent_id"] for a in agents}
    assert "agent-planning-001" in ids
    assert "agent-research-001" in ids


def test_planning_agent():
    resp = client.post(
        "/v1/agents/plan",
        params={"title": "Test Plan", "question": "How to scale multi-model systems?"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "completed"
    assert data["output"]["subtask_count"] >= 4
    assert len(data["subtasks"]) >= 4


def test_research_agent():
    resp = client.post(
        "/v1/agents/research",
        params={"title": "Test Research", "question": "Benefits of collaborative AI?"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "completed"
    assert "findings" in data["output"]
