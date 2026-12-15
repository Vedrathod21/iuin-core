"""IUIN Python SDK v0.5 (Stage E4/E5) — Zero-dependency standard-library client with SSE streaming parity."""

import io
import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Iterator, List, Optional


class IUINHTTPError(urllib.error.HTTPError):
    """HTTPError preserving response body and surfacing server validation errors safely."""

    def __init__(
        self,
        url: str,
        code: int,
        msg: str,
        hdrs: Any,
        fp: Any,
        response_body: str = "",
        parsed_body: Optional[Dict[str, Any]] = None,
    ) -> None:
        super().__init__(url, code, msg, hdrs, fp)
        self.response_body = response_body
        self.parsed_body = parsed_body


def _format_http_error_summary(raw_body: str) -> tuple[str, Optional[Dict[str, Any]]]:
    snippet = raw_body.strip()
    if not snippet:
        return "", None
    parsed: Optional[Dict[str, Any]] = None
    try:
        loaded = json.loads(snippet)
        if isinstance(loaded, dict):
            parsed = loaded
            parts: List[str] = []
            if loaded.get("error_code"):
                parts.append(f"error_code={loaded['error_code']}")
            if isinstance(loaded.get("errors"), list) and loaded["errors"]:
                errs = "; ".join(str(e) for e in loaded["errors"][:5])
                parts.append(f"errors=[{errs}]")
            if loaded.get("detail"):
                parts.append(f"detail={loaded['detail']}")
            if loaded.get("message") and not loaded.get("detail"):
                parts.append(f"message={loaded['message']}")
            if loaded.get("reason"):
                parts.append(f"reason={loaded['reason']}")
            if parts:
                summary = " | ".join(parts)
                return (summary[:500] + "..." if len(summary) > 500 else summary), parsed
    except Exception:
        pass
    compact = " ".join(snippet.split())
    return (compact[:500] + "..." if len(compact) > 500 else compact), parsed


class IUINClient:
    def __init__(
        self,
        base_url: str = "http://localhost:3000",
        api_key: Optional[str] = None,
        bearer_token: Optional[str] = None,
        tenant_id: Optional[str] = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.bearer_token = bearer_token
        self.tenant_id = tenant_id

    def _headers(self, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        req_headers = {"Content-Type": "application/json"}
        if self.api_key:
            req_headers["x-api-key"] = self.api_key
        if self.bearer_token:
            req_headers["Authorization"] = f"Bearer {self.bearer_token}"
        if self.tenant_id:
            req_headers["x-tenant-id"] = self.tenant_id
        if extra:
            req_headers.update(extra)
        return req_headers

    def _request(
        self, method: str, path: str, body: Optional[Dict[str, Any]] = None, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        req_headers = self._headers(headers)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw_bytes = b""
            try:
                raw_bytes = exc.read(4096) or b""
            except Exception:
                pass
            raw_body = raw_bytes.decode("utf-8", errors="replace")
            summary, parsed = _format_http_error_summary(raw_body)
            reason = f"{exc.reason} ({summary})" if summary else str(exc.reason)
            raise IUINHTTPError(
                exc.url,
                exc.code,
                reason,
                exc.hdrs,
                io.BytesIO(raw_bytes),
                response_body=raw_body,
                parsed_body=parsed,
            ) from None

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

    def run_task_async(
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
            "/v1/tasks?async=true",
            {
                "title": title,
                "question": question,
                "professions": professions or [],
                "execution_mode": execution_mode,
            },
            headers=extra,
        )

    def get_task(self, task_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/v1/tasks/{urllib.parse.quote(task_id)}")

    def stream_events(
        self,
        task_id: Optional[str] = None,
        timeout: int = 30,
        include_connected: bool = False,
    ) -> Iterator[Dict[str, Any]]:
        """Incrementally yield SSE frames from /v1/events/stream using Python stdlib."""
        qs = f"?{urllib.parse.urlencode({'task_id': task_id})}" if task_id else ""
        headers = self._headers({"Accept": "text/event-stream"})
        headers.pop("Content-Type", None)
        req = urllib.request.Request(f"{self.base_url}/v1/events/stream{qs}", headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            event_name = "message"
            event_id: Optional[str] = None
            data_lines: List[str] = []
            while True:
                raw_line = resp.readline()
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                if line == "":
                    if data_lines:
                        raw_data = "\n".join(data_lines)
                        data_lines = []
                        cur_event = event_name
                        cur_id = event_id
                        event_name = "message"
                        event_id = None
                        try:
                            parsed = json.loads(raw_data)
                        except Exception:
                            parsed = {"raw": raw_data}
                        if cur_event != "connected" or include_connected:
                            yield {"event": cur_event, "id": cur_id, "data": parsed}
                    continue
                if line.startswith(":"):
                    continue
                if line.startswith("event:"):
                    event_name = line[6:].strip()
                elif line.startswith("id:"):
                    event_id = line[3:].strip()
                elif line.startswith("data:"):
                    data_lines.append(line[5:].strip())

    def run_task_and_stream(
        self,
        title: str,
        question: str,
        professions: Optional[List[str]] = None,
        execution_mode: str = "mock",
        timeout: int = 30,
    ) -> Iterator[Dict[str, Any]]:
        """Submit an async task and yield SSE frames until terminal task event."""
        submitted = self.run_task_async(title, question, professions=professions, execution_mode=execution_mode)
        yield {"kind": "submitted", "payload": submitted}
        task_id = submitted["task_id"]
        for frame in self.stream_events(task_id=task_id, timeout=timeout):
            yield {"kind": "event", "payload": frame["data"]}
            evt_type = str(frame.get("data", {}).get("type", ""))
            if evt_type in ("task.completed", "task.failed", "task.cancelled"):
                yield {"kind": "completed", "payload": self.get_task(task_id)}
                break

    def create_workflow(
        self,
        title: str,
        objective: str,
        require_human_approval: bool = True,
        auto_run: bool = True,
        custom_steps: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "title": title,
            "objective": objective,
            "require_human_approval": require_human_approval,
            "auto_run": auto_run,
        }
        if custom_steps is not None:
            body["custom_steps"] = custom_steps
        return self._request("POST", "/v1/workflows", body)

    def approve_workflow_step(self, workflow_id: str, step_id: str) -> Dict[str, Any]:
        return self._request("POST", f"/v1/workflows/{urllib.parse.quote(workflow_id)}/approve", {"step_id": step_id})

    def semantic_search_knowledge(self, query: str, top_k: int = 5) -> Any:
        q = urllib.parse.urlencode({"q": query, "top_k": top_k})
        return self._request("GET", f"/v1/knowledge/semantic?{q}")

    def get_knowledge_graph(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/knowledge/graph")

    def execute_tool(self, tool_id: str, payload: Dict[str, Any]) -> Any:
        return self._request("POST", f"/v1/tools/{urllib.parse.quote(tool_id)}/execute", payload)

    def get_cluster_status(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/cluster/status")

    def get_recent_events(self, limit: int = 30) -> List[Dict[str, Any]]:
        q = urllib.parse.urlencode({"limit": max(1, limit)})
        return self._request("GET", f"/v1/events/recent?{q}")

    # Stage E4: Federated UICP 0.2 Ed25519 Keys & Verification
    def list_node_keys(self, node_id: Optional[str] = None) -> List[Dict[str, Any]]:
        q = f"?{urllib.parse.urlencode({'node_id': node_id})}" if node_id else ""
        return self._request("GET", f"/v1/uicp/keys{q}")

    def provision_node_key(
        self, node_id: str, public_key_pem: Optional[str] = None, expires_in_days: Optional[int] = None
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"node_id": node_id}
        if public_key_pem is not None:
            body["public_key_pem"] = public_key_pem
        if expires_in_days is not None:
            body["expires_in_days"] = expires_in_days
        return self._request("POST", "/v1/uicp/keys/provision", body)

    def rotate_node_key(
        self, node_id: str, public_key_pem: Optional[str] = None, grace_period_seconds: int = 3600
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"grace_period_seconds": grace_period_seconds}
        if public_key_pem is not None:
            body["public_key_pem"] = public_key_pem
        return self._request("POST", f"/v1/uicp/keys/{urllib.parse.quote(node_id)}/rotate", body)

    def revoke_node_key(self, key_id: str) -> Dict[str, Any]:
        return self._request("DELETE", f"/v1/uicp/keys/{urllib.parse.quote(key_id)}")

    def sign_uicp_envelope(
        self,
        message: Dict[str, Any],
        algorithm: str = "Ed25519",
        key_id: Optional[str] = None,
        private_key_pem: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"message": message, "algorithm": algorithm}
        if key_id:
            body["key_id"] = key_id
        if private_key_pem:
            body["private_key_pem"] = private_key_pem
        return self._request("POST", "/v1/uicp/sign", body)

    def verify_uicp_envelope(
        self,
        message: Dict[str, Any],
        check_replay: bool = True,
        verify_signature: bool = True,
        verify_timestamp: bool = True,
        require_ed25519: bool = True,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v1/uicp/validate",
            {
                "message": message,
                "check_replay": check_replay,
                "verify_signature": verify_signature,
                "verify_timestamp": verify_timestamp,
                "require_ed25519": require_ed25519,
            },
        )

    # Stage E4: Multi-Source NLI + Citation Quality Scoring
    def verify_multi_source_nli(
        self,
        claim_text: str,
        sources: List[Dict[str, Any]],
        use_llm: bool = False,
        verify_citations: bool = True,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v1/verification/nli/multi",
            {
                "claim_text": claim_text,
                "sources": sources,
                "use_llm": use_llm,
                "verify_citations": verify_citations,
            },
        )

    # Stage E4: Automated Retention & Tenant Purge
    def upsert_retention_policy(self, policy: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("PUT", "/v1/admin/retention/policies", policy)

    def run_retention_sweep(self, tenant_id: Optional[str] = None, dry_run: bool = False) -> Dict[str, Any]:
        body: Dict[str, Any] = {"dry_run": dry_run}
        if tenant_id:
            body["tenant_id"] = tenant_id
        return self._request("POST", "/v1/admin/retention/sweep", body)

    def purge_tenant(
        self, tenant_id: str, dry_run: bool = False, include_users: bool = False
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/v1/admin/tenants/{urllib.parse.quote(tenant_id)}/purge",
            {"confirm_tenant_id": tenant_id, "dry_run": dry_run, "include_users": include_users},
        )

    # v1.0-C: Nodes, UICP 0.2 Messaging, Remote Workers & Marketplace Publisher Keys
    def register_node(
        self,
        name: str,
        node_type: str = "compute",
        capabilities: Optional[List[str]] = None,
        description: str = "",
        version: str = "1.0.0",
        endpoints: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v1/nodes",
            {
                "name": name,
                "node_type": node_type,
                "version": version,
                "description": description,
                "capabilities": capabilities or [],
                "endpoints": endpoints or {},
            },
        )

    def node_heartbeat(self, node_id: str) -> Dict[str, Any]:
        return self._request("POST", f"/v1/nodes/{urllib.parse.quote(node_id)}/heartbeat", {})

    def build_uicp_envelope(
        self,
        source_node_id: str,
        message_type: str,
        payload: Dict[str, Any],
        target_node_id: Optional[str] = None,
        protocol_version: str = "0.2",
        classification: str = "public",
        permissions: Optional[List[str]] = None,
        message_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        import datetime
        import uuid

        return {
            "protocol": "UICP",
            "protocol_version": protocol_version,
            "message_id": message_id or f"msg-py-{uuid.uuid4().hex[:12]}",
            "message_type": message_type,
            "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
            "source_node_id": source_node_id,
            "target_node_id": target_node_id,
            "payload": payload,
            "security_context": {
                "classification": classification,
                "permissions": permissions or ["execute", "submit_result"],
            },
        }

    def send_uicp_message(self, message: Dict[str, Any], require_ed25519: bool = True) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v1/uicp/send",
            {"message": message, "require_ed25519": require_ed25519},
        )

    def register_worker(
        self,
        name: str,
        region: str = "python-edge",
        cpu_cores: int = 4,
        memory_gb: float = 8.0,
        has_gpu: bool = False,
        gpu_memory_gb: float = 0.0,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v1/workers/register",
            {
                "name": name,
                "region": region,
                "cpu_cores": cpu_cores,
                "memory_gb": memory_gb,
                "has_gpu": has_gpu,
                "gpu_memory_gb": gpu_memory_gb,
            },
        )

    def worker_heartbeat(self, worker_id: str, worker_token: Optional[str] = None) -> Dict[str, Any]:
        extra = {"x-worker-token": worker_token} if worker_token else None
        return self._request("POST", f"/v1/workers/{urllib.parse.quote(worker_id)}/heartbeat", {}, headers=extra)

    def lease_worker_job(
        self, worker_id: str, lease_seconds: int = 120, worker_token: Optional[str] = None
    ) -> Dict[str, Any]:
        extra = {"x-worker-token": worker_token} if worker_token else None
        return self._request(
            "POST",
            f"/v1/workers/{urllib.parse.quote(worker_id)}/lease",
            {"lease_seconds": lease_seconds},
            headers=extra,
        )

    def complete_worker_job(
        self,
        worker_id: str,
        job_id: str,
        success: bool = True,
        result: Optional[Dict[str, Any]] = None,
        error: Optional[str] = None,
        worker_token: Optional[str] = None,
    ) -> Dict[str, Any]:
        extra = {"x-worker-token": worker_token} if worker_token else None
        body: Dict[str, Any] = {"job_id": job_id, "success": success}
        if result is not None:
            body["result"] = result
        if error is not None:
            body["error"] = error
        return self._request(
            "POST",
            f"/v1/workers/{urllib.parse.quote(worker_id)}/complete",
            body,
            headers=extra,
        )

    def register_publisher_key(self, publisher_id: str, public_key_pem: Optional[str] = None) -> Dict[str, Any]:
        body: Dict[str, Any] = {"publisher_id": publisher_id}
        if public_key_pem is not None:
            body["public_key_pem"] = public_key_pem
        return self._request("POST", "/v1/marketplace/publishers/keys", body)

    def list_publisher_keys(self, publisher_id: Optional[str] = None) -> List[Dict[str, Any]]:
        q = f"?{urllib.parse.urlencode({'publisher_id': publisher_id})}" if publisher_id else ""
        return self._request("GET", f"/v1/marketplace/publishers/keys{q}")

    def revoke_publisher_key(self, pub_key_id: str) -> Dict[str, Any]:
        return self._request("DELETE", f"/v1/marketplace/publishers/keys/{urllib.parse.quote(pub_key_id)}")

    # v1.4: Versioned Knowledge Lineage, Scholarly Cache & Automated Re-Verification
    def list_knowledge_lineage(
        self,
        record_id: Optional[str] = None,
        relation_type: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> Any:
        params: Dict[str, Any] = {}
        if record_id:
            params["record_id"] = record_id
        if relation_type:
            params["relation_type"] = relation_type
        if limit is not None:
            params["limit"] = limit
        qs = f"?{urllib.parse.urlencode(params)}" if params else ""
        return self._request("GET", f"/v1/knowledge/lineage{qs}")

    def get_record_lineage(self, record_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/v1/knowledge/{urllib.parse.quote(record_id)}/lineage")

    def create_lineage_edge(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/v1/knowledge/lineage", payload)

    def supersede_knowledge_record(
        self,
        record_id: str,
        content: str,
        title: Optional[str] = None,
        claims: Optional[List[str]] = None,
        domain: Optional[str] = None,
        rationale: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"content": content}
        if title is not None:
            body["title"] = title
        if claims is not None:
            body["claims"] = claims
        if domain is not None:
            body["domain"] = domain
        if rationale is not None:
            body["rationale"] = rationale
        return self._request("POST", f"/v1/knowledge/{urllib.parse.quote(record_id)}/supersede", body)

    def get_scholarly_cache_stats(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/verification/scholarly/cache")

    def clear_scholarly_cache(self, provider: Optional[str] = None) -> Dict[str, Any]:
        qs = f"?{urllib.parse.urlencode({'provider': provider})}" if provider else ""
        return self._request("DELETE", f"/v1/verification/scholarly/cache{qs}")

    def get_reverification_policies(self, all_tenants: bool = False) -> List[Dict[str, Any]]:
        qs = "?all=true" if all_tenants else ""
        return self._request("GET", f"/v1/verification/reverify/policies{qs}")

    def upsert_reverification_policy(self, policy: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("PUT", "/v1/verification/reverify/policies", policy)

    def run_reverification_sweep(
        self,
        tenant_id: Optional[str] = None,
        dry_run: bool = False,
        stale_after_hours: Optional[int] = None,
        record_ids: Optional[List[str]] = None,
        ground_scholarly: Optional[bool] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"dry_run": dry_run}
        if tenant_id:
            body["tenant_id"] = tenant_id
        if stale_after_hours is not None:
            body["stale_after_hours"] = stale_after_hours
        if record_ids is not None:
            body["record_ids"] = record_ids
        if ground_scholarly is not None:
            body["ground_scholarly"] = ground_scholarly
        return self._request("POST", "/v1/verification/reverify/sweep", body)

    def list_reverification_runs(self, limit: int = 30) -> Dict[str, Any]:
        return self._request("GET", f"/v1/verification/reverify/runs?limit={max(1, limit)}")
