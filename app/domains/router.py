"""Cross-domain router — Phase 5."""

from __future__ import annotations

from typing import Dict, List, Optional

from app.domains.base import DomainNode, DomainResult
from app.domains.interior import InteriorDesignDomain
from app.domains.cafe import CafeDesignDomain
from app.domains.logic import LogicDesignDomain
from app.registry.node_registry import get_node_registry, NodeType, NodeRecord, NodeStatus


class DomainRouter:
    def __init__(self) -> None:
        self._domains: Dict[str, DomainNode] = {
            "interior_design": InteriorDesignDomain(),
            "cafe_design": CafeDesignDomain(),
            "logic_design": LogicDesignDomain(),
        }
        self._ensure_nodes_registered()

    def _ensure_nodes_registered(self) -> None:
        reg = get_node_registry()
        for key, domain in self._domains.items():
            if not reg.get(domain.domain_id):
                reg.register(
                    NodeRecord(
                        node_id=domain.domain_id,
                        name=domain.name,
                        node_type=NodeType.DOMAIN,
                        status=NodeStatus.ACTIVE,
                        capabilities=domain.capabilities,
                        description=f"Phase 5 domain node: {domain.name}",
                        metadata={"specializations": domain.specializations},
                    )
                )

    def list_domains(self) -> List[DomainNode]:
        return list(self._domains.values())

    def get(self, key: str) -> Optional[DomainNode]:
        return self._domains.get(key)

    def detect_domains(self, text: str) -> List[str]:
        t = text.lower()
        hits = []
        if any(k in t for k in ["interior", "furniture", "lighting", "space plan", "material"]):
            hits.append("interior_design")
        if any(k in t for k in ["cafe", "coffee", "kitchen", "hospitality", "menu", "barista"]):
            hits.append("cafe_design")
        if any(k in t for k in ["logic", "rtl", "fpga", "verilog", "vhdl", "digital", "combinational", "sequential"]):
            hits.append("logic_design")
        return hits

    async def run_domain(self, key: str, task: dict) -> DomainResult:
        domain = self._domains.get(key)
        if not domain:
            return DomainResult(
                domain_id="unknown",
                domain_name=key,
                status="failed",
                error=f"Unknown domain: {key}",
            )
        return await domain.execute(task)

    async def run_detected(self, task: dict) -> List[DomainResult]:
        text = " ".join(
            [
                str(task.get("title", "")),
                str(task.get("question", "")),
                str(task.get("description", "")),
                str(task.get("context", "")),
            ]
        )
        keys = self.detect_domains(text)
        if not keys:
            # default: no domain forced
            return []
        results = []
        for k in keys:
            results.append(await self.run_domain(k, task))
        # follow cross-domain requests one hop
        extra_keys = set()
        for r in results:
            for req in r.cross_domain_requests:
                target = req.get("target_domain")
                if target in self._domains and target not in keys:
                    extra_keys.add(target)
        for k in extra_keys:
            results.append(await self.run_domain(k, task))
        return results


_router: Optional[DomainRouter] = None


def get_domain_router() -> DomainRouter:
    global _router
    if _router is None:
        _router = DomainRouter()
    return _router
