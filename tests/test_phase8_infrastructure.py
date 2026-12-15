"""Phase 8 infrastructure hardening tests."""
from fastapi.testclient import TestClient
from app.main import app, settings, optional_api_key
from fastapi import HTTPException
import pytest

client = TestClient(app)


def test_readiness_endpoint():
    response = client.get("/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"
    assert response.json()["checks"]["application"] == "ok"


def test_api_key_is_optional_in_local_default():
    old_required, old_key = settings.require_api_key, settings.api_key
    try:
        settings.require_api_key = False
        settings.api_key = ""
        assert optional_api_key(None) is None
    finally:
        settings.require_api_key, settings.api_key = old_required, old_key


def test_api_key_required_when_enabled():
    old_required, old_key = settings.require_api_key, settings.api_key
    try:
        settings.require_api_key = True
        settings.api_key = "test-secret"
        with pytest.raises(HTTPException) as exc:
            optional_api_key(None)
        assert exc.value.status_code == 401
        assert optional_api_key("test-secret") == "test-secret"
        with pytest.raises(HTTPException) as invalid:
            optional_api_key("wrong")
        assert invalid.value.status_code == 401
    finally:
        settings.require_api_key, settings.api_key = old_required, old_key


def test_api_key_required_but_unconfigured_fails_closed():
    old_required, old_key = settings.require_api_key, settings.api_key
    try:
        settings.require_api_key = True
        settings.api_key = ""
        with pytest.raises(HTTPException) as exc:
            optional_api_key(None)
        assert exc.value.status_code == 503
    finally:
        settings.require_api_key, settings.api_key = old_required, old_key
