"""IUIN Python SDK v0.4 (Phase 19) — Zero-dependency standard-library client."""

import json
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional


class IUINClient:
    def __init__(self, base_url: str = "http://localhost:3000", api_key: Optional[str] = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key

    def _request(
        self, method: str, path: str, body: Optional[Dict[str, Any]] = None, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        req_headers = {"Content-Type": "application/json"}
        if self.api_key:
            req_headers["x-api-key"] = self.api_key
        if headers:
            req_headers.update(headers)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=req_headers, method=method)
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def health(self) -> Dict[str, Any]:
        return self._request("GET", "/health")

    def run_task(
        self,
        title: str,
        question: str,
        professions: Optional[List[str]] = None,
        execution_mode: str = "mock",
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        extra = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._request(
            "POST",
            "/v1/tasks",
            {
                "title": title,
                "question": question,
                "professions": professions or [],
                "execution_mode": execution_mode,
            },
            headers=extra,
        )

    def create_workflow(self, title: str, objective: str, require_human_approval: bool = True) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v1/workflows",
            {"title": title, "objective": objective, "require_human_approval": require_human_approval},
        )

    def approve_workflow_step(self, workflow_id: str, step_id: str) -> Dict[str, Any]:
        return self._request("POST", f"/v1/workflows/{workflow_id}/approve", {"step_id": step_id})

    def semantic_search_knowledge(self, query: str, top_k: int = 5) -> Any:
        q = urllib.parse.urlencode({"q": query, "top_k": top_k})
        return self._request("GET", f"/v1/knowledge/semantic?{q}")

    def execute_tool(self, tool_id: str, payload: Dict[str, Any]) -> Any:
        return self._request("POST", f"/v1/tools/{tool_id}/execute", payload)

    def get_cluster_status(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/cluster/status")

    def get_recent_events(self, limit: int = 30) -> List[Dict[str, Any]]:
        q = urllib.parse.urlencode({"limit": max(1, limit)})
        return self._request("GET", f"/v1/events/recent?{q}")
