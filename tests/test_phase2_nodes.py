"""Phase 2 — Node Registry & UICP tests."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_list_nodes_includes_agents_and_knowledge():
    resp = client.get("/v1/nodes")
    assert resp.status_code == 200
    nodes = resp.json()
    ids = {n["node_id"] for n in nodes}
    assert "model-a" in ids
    assert "agent-planning-001" in ids
    assert "knowledge-001" in ids


def test_register_node():
    payload = {
        "name": "Test Compute Node",
        "node_type": "compute",
        "capabilities": ["scientific_research"],
        "description": "Unit test node",
    }
    resp = client.post("/v1/nodes", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "Test Compute Node"
    assert data["status"] == "active"
    assert data["node_id"].startswith("iuin-node-")


def test_heartbeat():
    resp = client.post("/v1/nodes/model-a/heartbeat")
    assert resp.status_code == 200
    data = resp.json()
    assert data["node_id"] == "model-a"
    assert data["last_heartbeat"]


def test_list_capabilities():
    resp = client.get("/v1/capabilities")
    assert resp.status_code == 200
    names = {c["name"] for c in resp.json()}
    assert "scientific_research" in names
    assert "planning_agent" in names


def test_uicp_validate_valid():
    msg = {
        "protocol": "UICP",
        "protocol_version": "0.1",
        "message_id": "msg-test",
        "message_type": "TASK_REQUEST",
        "source_node_id": "node-user-001",
        "payload": {},
    }
    resp = client.post("/v1/uicp/validate", json={"message": msg})
    assert resp.status_code == 200
    assert resp.json()["valid"] is True


def test_uicp_validate_invalid():
    resp = client.post("/v1/uicp/validate", json={"message": {"protocol": "WRONG"}})
    assert resp.status_code == 200
    assert resp.json()["valid"] is False
    assert len(resp.json()["errors"]) > 0


def test_api_key_rejection():
    resp = client.get("/v1/nodes", headers={"X-API-Key": "wrong-key"})
    assert resp.status_code == 401
