"""
IUIN Python SDK (Phase 7 prototype)

Minimal client for interacting with IUIN Core API.
This is a starter SDK — not a full published package yet.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import httpx


class IUINClient:
    """Lightweight client for IUIN Core endpoints."""

    def __init__(
        self,
        base_url: str = "http://localhost:8000",
        api_key: Optional[str] = None,
        timeout: float = 60.0,
    ):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout

    def _headers(self) -> Dict[str, str]:
        h = {"Content-Type": "application/json"}
        if self.api_key:
            h["X-API-Key"] = self.api_key
        return h

    def health(self) -> dict:
        with httpx.Client(timeout=self.timeout) as c:
            r = c.get(f"{self.base_url}/health")
            r.raise_for_status()
            return r.json()

    def list_nodes(self, node_type: Optional[str] = None) -> List[dict]:
        params = {}
        if node_type:
            params["node_type"] = node_type
        with httpx.Client(timeout=self.timeout) as c:
            r = c.get(f"{self.base_url}/v1/nodes", headers=self._headers(), params=params)
            r.raise_for_status()
            return r.json()

    def submit_task(
        self,
        title: str,
        question: str,
        context: Optional[str] = None,
        constraints: Optional[List[str]] = None,
        use_agents: bool = True,
        use_domains: bool = True,
        ingest_knowledge: bool = True,
    ) -> dict:
        payload = {
            "title": title,
            "question": question,
            "context": context,
            "constraints": constraints or [],
            "use_agents": use_agents,
            "ingest_knowledge": ingest_knowledge,
            "use_domains": use_domains,
        }
        with httpx.Client(timeout=self.timeout) as c:
            r = c.post(f"{self.base_url}/v1/tasks", headers=self._headers(), json=payload)
            r.raise_for_status()
            return r.json()

    def list_marketplace(self, listing_type: Optional[str] = None) -> List[dict]:
        params = {}
        if listing_type:
            params["listing_type"] = listing_type
        with httpx.Client(timeout=self.timeout) as c:
            r = c.get(f"{self.base_url}/v1/marketplace", headers=self._headers(), params=params)
            r.raise_for_status()
            return r.json()

    def list_workers(self) -> List[dict]:
        with httpx.Client(timeout=self.timeout) as c:
            r = c.get(f"{self.base_url}/v1/workers", headers=self._headers())
            r.raise_for_status()
            return r.json()


class IUINNode:
    """Illustrative node registration helper (SDK sketch)."""

    def __init__(self, name: str, capabilities: List[str], node_type: str = "ai_agent"):
        self.name = name
        self.capabilities = capabilities
        self.node_type = node_type
        self.node_id: Optional[str] = None

    def register(self, client: IUINClient) -> dict:
        with httpx.Client(timeout=client.timeout) as c:
            r = c.post(
                f"{client.base_url}/v1/nodes",
                headers=client._headers(),
                json={
                    "name": self.name,
                    "node_type": self.node_type,
                    "capabilities": self.capabilities,
                },
            )
            r.raise_for_status()
            data = r.json()
            self.node_id = data.get("node_id")
            return data


__all__ = ["IUINClient", "IUINNode"]
