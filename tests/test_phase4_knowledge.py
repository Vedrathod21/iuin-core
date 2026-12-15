"""Phase 4 — Knowledge store tests."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_ingest_and_retrieve():
    payload = {
        "title": "Test Knowledge",
        "content": "Collaborative intelligence requires verification.",
        "claims": ["Verification is essential", "Model agreement is not truth"],
        "domain": "test",
    }
    resp = client.post("/v1/knowledge", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["record_id"].startswith("know-")
    assert data["verification_status"] == "UNVERIFIED"
    assert len(data["evidence_ids"]) == 2

    rid = data["record_id"]
    get_resp = client.get(f"/v1/knowledge/{rid}")
    assert get_resp.status_code == 200
    detail = get_resp.json()
    assert len(detail["evidence"]) == 2
    assert detail["evidence"][0]["verification_status"] == "UNVERIFIED"


def test_search_knowledge():
    client.post(
        "/v1/knowledge",
        json={
            "title": "Searchable Record",
            "content": "Unique phrase xyzzy for search test",
            "claims": ["xyzzy claim"],
            "domain": "searchtest",
        },
    )
    resp = client.get("/v1/knowledge", params={"q": "xyzzy"})
    assert resp.status_code == 200
    assert len(resp.json()) >= 1
