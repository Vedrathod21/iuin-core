"""Node Registry — Phase 2 core.

In-memory registry for prototype. Production would use PostgreSQL.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional
from uuid import uuid4


class NodeStatus(str, Enum):
    CREATED = "created"
    PENDING = "pending"
    VERIFIED = "verified"
    ACTIVE = "active"
    BUSY = "busy"
    DEGRADED = "degraded"
    SUSPENDED = "suspended"
    OFFLINE = "offline"
    REVOKED = "revoked"


class NodeType(str, Enum):
    AI_MODEL = "ai_model"
    AI_AGENT = "ai_agent"
    HUMAN = "human"
    RESEARCH = "research"
    TOOL = "tool"
    COMPUTE = "compute"
    DOMAIN = "domain"
    KNOWLEDGE = "knowledge"
    VERIFICATION = "verification"


@dataclass
class NodeRecord:
    node_id: str
    name: str
    node_type: NodeType
    version: str = "1.0.0"
    owner_id: str = "system"
    description: str = ""
    status: NodeStatus = NodeStatus.PENDING
    protocol_versions: List[str] = field(default_factory=lambda: ["0.1"])
    capabilities: List[str] = field(default_factory=list)
    endpoints: Dict[str, str] = field(default_factory=dict)
    metadata: Dict = field(default_factory=dict)
    last_heartbeat: Optional[datetime] = None
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))

    def to_dict(self) -> dict:
        return {
            "node_id": self.node_id,
            "name": self.name,
            "node_type": self.node_type.value,
            "version": self.version,
            "owner_id": self.owner_id,
            "description": self.description,
            "status": self.status.value,
            "protocol_versions": self.protocol_versions,
            "capabilities": self.capabilities,
            "endpoints": self.endpoints,
            "metadata": self.metadata,
            "last_heartbeat": self.last_heartbeat.isoformat() if self.last_heartbeat else None,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }


class NodeRegistry:
    def __init__(self) -> None:
        self._nodes: Dict[str, NodeRecord] = {}
        self._seed_default_nodes()

    def _seed_default_nodes(self) -> None:
        """Seed the three Phase-1 model nodes + Phase-2/3 agents."""
        defaults = [
            NodeRecord(
                node_id="model-a",
                name="Research Model Node A",
                node_type=NodeType.AI_MODEL,
                status=NodeStatus.ACTIVE,
                capabilities=["scientific_research", "logical_analysis", "summarization"],
                endpoints={"health": "/health", "tasks": "/v1/tasks"},
                description="Primary research intelligence node (llama family)",
            ),
            NodeRecord(
                node_id="model-b",
                name="Research Model Node B",
                node_type=NodeType.AI_MODEL,
                status=NodeStatus.ACTIVE,
                capabilities=["scientific_research", "logical_analysis", "summarization"],
                endpoints={"health": "/health", "tasks": "/v1/tasks"},
                description="Secondary research intelligence node (mistral family)",
            ),
            NodeRecord(
                node_id="model-c",
                name="Research Model Node C",
                node_type=NodeType.AI_MODEL,
                status=NodeStatus.ACTIVE,
                capabilities=["scientific_research", "logical_analysis", "summarization"],
                endpoints={"health": "/health", "tasks": "/v1/tasks"},
                description="Tertiary research intelligence node (phi family)",
            ),
            NodeRecord(
                node_id="agent-research-001",
                name="Research Agent",
                node_type=NodeType.AI_AGENT,
                status=NodeStatus.ACTIVE,
                capabilities=["research_agent", "scientific_research"],
                description="Specialized research agent (Phase 3)",
            ),
            NodeRecord(
                node_id="agent-planning-001",
                name="Planning Agent",
                node_type=NodeType.AI_AGENT,
                status=NodeStatus.ACTIVE,
                capabilities=["planning_agent", "logical_analysis"],
                description="Task decomposition & planning agent (Phase 3)",
            ),
            NodeRecord(
                node_id="knowledge-001",
                name="Knowledge Node",
                node_type=NodeType.KNOWLEDGE,
                status=NodeStatus.ACTIVE,
                capabilities=["knowledge_ingest"],
                description="In-memory knowledge store (Phase 4 baseline)",
            ),
            NodeRecord(
                node_id="verification-001",
                name="Verification Node",
                node_type=NodeType.VERIFICATION,
                status=NodeStatus.ACTIVE,
                capabilities=["verification"],
                description="Evidence & claim verification support (Phase 4)",
            ),
        ]
        for n in defaults:
            n.last_heartbeat = datetime.now(timezone.utc)
            self._nodes[n.node_id] = n

    def register(self, record: NodeRecord) -> NodeRecord:
        if not record.node_id:
            record.node_id = f"iuin-node-{uuid4().hex[:8]}"
        now = datetime.now(timezone.utc)
        record.created_at = now
        record.updated_at = now
        if record.status == NodeStatus.PENDING:
            # auto-activate for prototype simplicity
            record.status = NodeStatus.ACTIVE
        self._nodes[record.node_id] = record
        return record

    def get(self, node_id: str) -> Optional[NodeRecord]:
        return self._nodes.get(node_id)

    def list(
        self,
        node_type: Optional[NodeType] = None,
        status: Optional[NodeStatus] = None,
        capability: Optional[str] = None,
    ) -> List[NodeRecord]:
        result = list(self._nodes.values())
        if node_type:
            result = [n for n in result if n.node_type == node_type]
        if status:
            result = [n for n in result if n.status == status]
        if capability:
            result = [n for n in result if capability in n.capabilities]
        return result

    def heartbeat(self, node_id: str) -> Optional[NodeRecord]:
        node = self._nodes.get(node_id)
        if not node:
            return None
        node.last_heartbeat = datetime.now(timezone.utc)
        node.updated_at = node.last_heartbeat
        if node.status in (NodeStatus.OFFLINE, NodeStatus.DEGRADED):
            node.status = NodeStatus.ACTIVE
        return node

    def update_status(self, node_id: str, status: NodeStatus) -> Optional[NodeRecord]:
        node = self._nodes.get(node_id)
        if not node:
            return None
        node.status = status
        node.updated_at = datetime.now(timezone.utc)
        return node

    def find_by_capability(self, capability: str, only_active: bool = True) -> List[NodeRecord]:
        nodes = self.list(capability=capability)
        if only_active:
            nodes = [n for n in nodes if n.status == NodeStatus.ACTIVE]
        return nodes


_node_registry: Optional[NodeRegistry] = None


def get_node_registry() -> NodeRegistry:
    global _node_registry
    if _node_registry is None:
        _node_registry = NodeRegistry()
    return _node_registry
