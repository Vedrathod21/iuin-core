"""Phase 7 — Marketplace tests."""

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_list_marketplace():
    resp = client.get("/v1/marketplace")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) >= 5


def test_filter_by_type():
    resp = client.get("/v1/marketplace", params={"listing_type": "domain"})
    assert resp.status_code == 200
    items = resp.json()
    assert all(i["listing_type"] == "domain" for i in items)
    assert len(items) >= 3


def test_search_marketplace():
    resp = client.get("/v1/marketplace", params={"q": "research"})
    assert resp.status_code == 200
    assert len(resp.json()) >= 1


def test_get_listing():
    resp = client.get("/v1/marketplace/mkt-agent-research-001")
    assert resp.status_code == 200
    assert resp.json()["name"] == "Research Agent"
