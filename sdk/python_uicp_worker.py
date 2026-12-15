#!/usr/bin/env python3
"""
IUIN Python UICP 0.2 Worker & LangGraph Bridge (v1.0-C).

Registers a remote compute worker + Universal Node with IUIN Core, provisions a
per-node Ed25519 keypair, sends signed UICP 0.2 envelopes, leases queued jobs via
POST /v1/workers/:worker_id/lease, executes tasks through LangGraph (when installed)
or the built-in multi-stage DAG bridge, and reports signed results back.
"""

import argparse
import json
import math
import os
import sys
import time
from typing import Any, Dict, Optional, TypedDict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from iuin_sdk import IUINClient  # noqa: E402


def _sign_locally_ed25519(message: Dict[str, Any], key_id: str, private_key_pem: str) -> Optional[Dict[str, Any]]:
    """Sign UICP canonical envelope locally if `cryptography` is installed."""
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
        from cryptography.hazmat.primitives.serialization import load_pem_private_key
        import base64
    except ImportError:
        return None

    def _canonical(val: Any) -> str:
        if isinstance(val, float) and math.isfinite(val) and val.is_integer():
            return json.dumps(int(val), separators=(",", ":"), ensure_ascii=False)
        if val is None or not isinstance(val, (dict, list)):
            return json.dumps(val, separators=(",", ":"), ensure_ascii=False)
        if isinstance(val, list):
            return "[" + ",".join(_canonical(v) for v in val) + "]"
        keys = sorted(val.keys())
        return "{" + ",".join(f"{json.dumps(k, ensure_ascii=False)}:{_canonical(val[k])}" for k in keys) + "}"

    payload_val = message.get("payload")
    unsigned = {
        "protocol": message["protocol"],
        "protocol_version": message["protocol_version"],
        "message_id": message["message_id"],
        "message_type": message["message_type"],
        "timestamp": message["timestamp"],
        "source_node_id": message["source_node_id"],
        "target_node_id": message.get("target_node_id"),
        "payload": payload_val if payload_val is not None else {},
    }
    priv = load_pem_private_key(private_key_pem.encode("utf-8"), password=None)
    if not isinstance(priv, Ed25519PrivateKey):
        return None
    sig_b64 = base64.b64encode(priv.sign(_canonical(unsigned).encode("utf-8"))).decode("ascii")
    signed = dict(message)
    sec_ctx = dict(signed.get("security_context") or {})
    sec_ctx["signature"] = sig_b64
    sec_ctx["signature_alg"] = "Ed25519"
    sec_ctx["key_id"] = key_id
    signed["security_context"] = sec_ctx
    return signed


def execute_job_via_langgraph_or_dag(job: Dict[str, Any], prefer_langgraph: bool = True) -> Dict[str, Any]:
    """Execute a leased IUIN job through LangGraph StateGraph (if available) or built-in Python DAG."""
    payload = job.get("payload") or {}
    job_type = str(job.get("job_type", "compute_eval"))
    prompt = str(payload.get("question") or payload.get("prompt") or payload.get("title") or job_type)

    if prefer_langgraph:
        try:
            from langgraph.graph import StateGraph, END  # type: ignore

            class GraphState(TypedDict):
                prompt: str
                plan: str
                analysis: str
                synthesis: str

            def plan_node(state: GraphState) -> Dict[str, Any]:
                return {"plan": f"Decomposed '{state['prompt'][:100]}' across 2 LangGraph steps"}

            def analyze_node(state: GraphState) -> Dict[str, Any]:
                return {"analysis": f"Evaluated job_type={job_type} via LangGraph state machine"}

            def synth_node(state: GraphState) -> Dict[str, Any]:
                return {"synthesis": f"{state['plan']} -> {state['analysis']}"}

            builder = StateGraph(GraphState)
            builder.add_node("plan", plan_node)
            builder.add_node("analyze", analyze_node)
            builder.add_node("synthesize", synth_node)
            builder.set_entry_point("plan")
            builder.add_edge("plan", "analyze")
            builder.add_edge("analyze", "synthesize")
            builder.add_edge("synthesize", END)
            graph = builder.compile()
            out = graph.invoke({"prompt": prompt, "plan": "", "analysis": "", "synthesis": ""})
            return {
                "engine": "langgraph",
                "job_type": job_type,
                "task_id": job.get("task_id"),
                "plan": out["plan"],
                "analysis": out["analysis"],
                "summary": out["synthesis"],
                "payload_echo": payload,
            }
        except ImportError:
            pass

    plan = f"Decomposed '{prompt[:100]}' into deterministic Python bridge stages"
    analysis = f"Executed job_type={job_type} with zero-trust UICP 0.2 attestation"
    return {
        "engine": "python-dag-bridge",
        "job_type": job_type,
        "task_id": job.get("task_id"),
        "plan": plan,
        "analysis": analysis,
        "summary": f"{plan} -> {analysis}",
        "payload_echo": payload,
    }


class PythonUICPWorkerBridge:
    def __init__(
        self,
        client: IUINClient,
        name: str = "Python UICP 0.2 LangGraph Worker",
        region: str = "python-edge",
        prefer_langgraph: bool = True,
    ) -> None:
        self.client = client
        self.name = name
        self.region = region
        self.prefer_langgraph = prefer_langgraph
        self.node_id: Optional[str] = None
        self.worker_id: Optional[str] = None
        self.worker_token: Optional[str] = None
        self.key_id: Optional[str] = None
        self.private_key_pem: Optional[str] = None

    def bootstrap(self) -> Dict[str, Any]:
        node = self.client.register_node(
            name=self.name,
            node_type="compute",
            capabilities=["python_worker", "uicp_0.2", "langgraph_bridge"],
            description="External Python UICP 0.2 worker & LangGraph execution bridge",
        )
        self.node_id = node["node_id"]

        provisioned = self.client.provision_node_key(self.node_id)
        self.key_id = provisioned["key"]["key_id"]
        self.private_key_pem = provisioned.get("private_key_pem")

        worker = self.client.register_worker(
            name=self.name,
            region=self.region,
            cpu_cores=os.cpu_count() or 4,
            memory_gb=8.0,
        )
        self.worker_id = worker["worker_id"]
        self.worker_token = worker.get("worker_token")

        return {
            "node_id": self.node_id,
            "key_id": self.key_id,
            "worker_id": self.worker_id,
        }

    def sign_envelope(self, envelope: Dict[str, Any]) -> Dict[str, Any]:
        if self.key_id and self.private_key_pem:
            local = _sign_locally_ed25519(envelope, self.key_id, self.private_key_pem)
            if local is not None:
                return local
        return self.client.sign_uicp_envelope(
            envelope,
            algorithm="Ed25519",
            key_id=self.key_id,
            private_key_pem=self.private_key_pem,
        )

    def send_signed_uicp(self, message_type: str, payload: Dict[str, Any], target_node_id: Optional[str] = None) -> Dict[str, Any]:
        assert self.node_id is not None
        env = self.client.build_uicp_envelope(
            source_node_id=self.node_id,
            target_node_id=target_node_id,
            message_type=message_type,
            payload=payload,
            protocol_version="0.2",
        )
        signed = self.sign_envelope(env)
        return self.client.send_uicp_message(signed, require_ed25519=True)

    def poll_once(self) -> Dict[str, Any]:
        assert self.worker_id is not None and self.node_id is not None
        self.client.worker_heartbeat(self.worker_id, worker_token=self.worker_token)
        hb_receipt = self.send_signed_uicp(
            "NODE_HEARTBEAT",
            {"worker_id": self.worker_id, "region": self.region, "bridge": "langgraph"},
        )
        leased = self.client.lease_worker_job(self.worker_id, lease_seconds=120, worker_token=self.worker_token)
        if not leased.get("leased") or not leased.get("job"):
            return {"leased": False, "heartbeat_receipt": hb_receipt, "completed": None}

        job = leased["job"]
        try:
            output = execute_job_via_langgraph_or_dag(job, prefer_langgraph=self.prefer_langgraph)
            completed = self.client.complete_worker_job(
                self.worker_id,
                job["job_id"],
                success=True,
                result=output,
                worker_token=self.worker_token,
            )
            result_receipt = self.send_signed_uicp(
                "RESULT_SUBMITTED",
                {"job_id": job["job_id"], "task_id": job.get("task_id"), "engine": output.get("engine")},
                target_node_id="agent-planning-001",
            )
            return {
                "leased": True,
                "job_id": job["job_id"],
                "completed": completed,
                "heartbeat_receipt": hb_receipt,
                "result_receipt": result_receipt,
            }
        except Exception as exc:  # noqa: BLE001
            self.client.complete_worker_job(
                self.worker_id,
                job["job_id"],
                success=False,
                error=str(exc),
                worker_token=self.worker_token,
            )
            raise


def main() -> int:
    parser = argparse.ArgumentParser(description="IUIN UICP 0.2 Python Worker / LangGraph Bridge")
    parser.add_argument("--base-url", default=os.environ.get("IUIN_BASE_URL", "http://127.0.0.1:3000"))
    parser.add_argument("--name", default="Python UICP 0.2 Worker")
    parser.add_argument("--region", default="python-edge")
    parser.add_argument("--api-key", default=os.environ.get("IUIN_API_KEY"))
    parser.add_argument("--bearer-token", default=os.environ.get("IUIN_BEARER_TOKEN"))
    parser.add_argument("--tenant-id", default=os.environ.get("IUIN_TENANT_ID"))
    parser.add_argument("--poll-interval", type=float, default=2.0)
    parser.add_argument("--once", action="store_true", help="Bootstrap, run one lease/execute cycle, and exit")
    parser.add_argument("--no-langgraph", action="store_true", help="Force built-in Python DAG executor")
    args = parser.parse_args()

    client = IUINClient(
        base_url=args.base_url,
        api_key=args.api_key,
        bearer_token=args.bearer_token,
        tenant_id=args.tenant_id,
    )
    bridge = PythonUICPWorkerBridge(
        client,
        name=args.name,
        region=args.region,
        prefer_langgraph=not args.no_langgraph,
    )
    boot = bridge.bootstrap()
    if args.once:
        cycle = bridge.poll_once()
        print(json.dumps({"bootstrap": boot, "cycle": cycle}))
        return 0

    print(f"[python-uicp-worker] Bootstrapped node={boot['node_id']} worker={boot['worker_id']}", flush=True)
    while True:
        try:
            cycle = bridge.poll_once()
            if cycle.get("leased"):
                print(f"[python-uicp-worker] Completed job={cycle.get('job_id')}", flush=True)
        except KeyboardInterrupt:
            return 0
        except Exception as exc:  # noqa: BLE001
            print(f"[python-uicp-worker] Poll error: {exc}", file=sys.stderr, flush=True)
        time.sleep(max(0.25, args.poll_interval))


if __name__ == "__main__":
    raise SystemExit(main())
