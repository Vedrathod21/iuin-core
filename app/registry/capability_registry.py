"""Capability Registry — controlled vocabulary for node capabilities."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional
from uuid import uuid4


@dataclass
class Capability:
    capability_id: str
    name: str
    version: str = "1.0"
    description: str = ""
    input_formats: List[str] = field(default_factory=lambda: ["text", "json"])
    output_formats: List[str] = field(default_factory=lambda: ["json", "markdown"])
    supported_operations: List[str] = field(default_factory=list)
    resource_requirements: Dict[str, str] = field(default_factory=dict)


# Seed capabilities used by Phase 2–4
SEED_CAPABILITIES = [
    Capability(
        capability_id="cap-research-001",
        name="scientific_research",
        description="Scientific literature analysis and research synthesis",
        supported_operations=["literature_review", "source_analysis", "evidence_extraction"],
    ),
    Capability(
        capability_id="cap-analysis-001",
        name="logical_analysis",
        description="Logical and structured analysis of problems",
        supported_operations=["decompose", "compare", "evaluate"],
    ),
    Capability(
        capability_id="cap-summarization-001",
        name="summarization",
        description="Concise summarization of complex material",
        supported_operations=["summarize", "extract_key_points"],
    ),
    Capability(
        capability_id="cap-verification-001",
        name="verification",
        description="Claim and evidence verification support",
        supported_operations=["claim_extraction", "source_check"],
    ),
    Capability(
        capability_id="cap-agent-research-001",
        name="research_agent",
        description="Specialized research agent behaviour",
        supported_operations=["research", "collect_evidence"],
    ),
    Capability(
        capability_id="cap-agent-planning-001",
        name="planning_agent",
        description="Task decomposition and planning agent",
        supported_operations=["decompose_task", "plan_workflow"],
    ),
    Capability(
        capability_id="cap-knowledge-001",
        name="knowledge_ingest",
        description="Ingest and index knowledge records",
        supported_operations=["ingest", "index", "retrieve"],
    ),
]


class CapabilityRegistry:
    def __init__(self) -> None:
        self._caps: Dict[str, Capability] = {}
        for c in SEED_CAPABILITIES:
            self._caps[c.capability_id] = c
            # also index by name for convenience
            self._caps[c.name] = c

    def list(self) -> List[Capability]:
        seen = set()
        result = []
        for c in self._caps.values():
            if c.capability_id not in seen:
                seen.add(c.capability_id)
                result.append(c)
        return result

    def get(self, key: str) -> Optional[Capability]:
        return self._caps.get(key)

    def register(self, cap: Capability) -> Capability:
        if not cap.capability_id:
            cap.capability_id = f"cap-{uuid4().hex[:8]}"
        self._caps[cap.capability_id] = cap
        self._caps[cap.name] = cap
        return cap


_capability_registry: Optional[CapabilityRegistry] = None


def get_capability_registry() -> CapabilityRegistry:
    global _capability_registry
    if _capability_registry is None:
        _capability_registry = CapabilityRegistry()
    return _capability_registry