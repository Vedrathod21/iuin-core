"""Pydantic schemas for IUIN Core API — Phases 1–4."""

from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class TaskStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    PARTIAL = "partial"


class NodeStatusAPI(str, Enum):
    HEALTHY = "healthy"
    DEGRADED = "degraded"
    OFFLINE = "offline"
    ACTIVE = "active"
    BUSY = "busy"
    PENDING = "pending"


class ModelNode(BaseModel):
    node_id: str
    name: str
    model_name: str
    status: NodeStatusAPI = NodeStatusAPI.HEALTHY
    capabilities: List[str] = Field(
        default_factory=lambda: ["research", "analysis", "summarization"]
    )
    protocol_version: str = "0.1"


class TaskRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    question: str = Field(..., min_length=1)
    context: Optional[str] = None
    constraints: List[str] = Field(default_factory=list)
    output_format: str = "structured_research_report"
    use_agents: bool = True  # Phase 3: enable planning + research agents
    ingest_knowledge: bool = True  # Phase 4: store results in knowledge store
    use_domains: bool = True  # Phase 5: enable domain intelligence nodes
    use_distributed: bool = True  # Phase 6: use worker pool scheduling


class ModelResult(BaseModel):
    node_id: str
    model_name: str
    status: str
    findings: List[str] = Field(default_factory=list)
    risks: List[str] = Field(default_factory=list)
    recommendations: List[str] = Field(default_factory=list)
    limitations: List[str] = Field(default_factory=list)
    raw_text: Optional[str] = None
    latency_ms: Optional[float] = None
    error: Optional[str] = None


class ComparisonSummary(BaseModel):
    common_findings: List[str] = Field(default_factory=list)
    unique_findings: Dict[str, List[str]] = Field(default_factory=dict)
    conflicts: List[str] = Field(default_factory=list)
    agreement_score: float = 0.0
    notes: List[str] = Field(default_factory=list)


class VerificationNote(BaseModel):
    claim: str
    status: str
    method: str
    note: str


class SubtaskInfo(BaseModel):
    subtask_id: str
    title: str
    description: str = ""
    required_capability: str = ""
    depends_on: List[str] = Field(default_factory=list)
    priority: str = "normal"


class AgentPlanSummary(BaseModel):
    plan_id: str
    strategy: str
    subtask_count: int
    subtasks: List[SubtaskInfo] = Field(default_factory=list)
    notes: List[str] = Field(default_factory=list)


class KnowledgeIngestSummary(BaseModel):
    record_id: str
    claims_count: int
    evidence_stubs: int
    verification_status: str


class CombinedReport(BaseModel):
    task_id: str
    title: str
    status: TaskStatus
    created_at: datetime
    completed_at: Optional[datetime] = None
    model_results: List[ModelResult] = Field(default_factory=list)
    comparison: Optional[ComparisonSummary] = None
    verification_notes: List[VerificationNote] = Field(default_factory=list)
    executive_summary: str = ""
    limitations: List[str] = Field(default_factory=list)
    brand: str = "Cloud Dynasty · IUIN"
    # Phase 3
    agent_plan: Optional[AgentPlanSummary] = None
    agent_research: Optional[Dict[str, Any]] = None
    # Phase 4
    knowledge: Optional[KnowledgeIngestSummary] = None
    domain_results: List[Dict[str, Any]] = Field(default_factory=list)
    distributed_execution: Optional[Dict[str, Any]] = None
    marketplace_hints: List[str] = Field(default_factory=list)


class TaskResponse(BaseModel):
    task_id: str
    status: TaskStatus
    message: str
    report: Optional[CombinedReport] = None


class HealthResponse(BaseModel):
    status: str
    version: str
    brand: str
    project: str
    mock_mode: bool
    phases_active: List[str] = Field(default_factory=list)
    timestamp: datetime = Field(default_factory=datetime.utcnow)


class NodeRegisterRequest(BaseModel):
    name: str
    node_type: str = "ai_model"
    version: str = "1.0.0"
    description: str = ""
    capabilities: List[str] = Field(default_factory=list)
    endpoints: Dict[str, str] = Field(default_factory=dict)


class HeartbeatResponse(BaseModel):
    node_id: str
    status: str
    last_heartbeat: str


class UICPValidateRequest(BaseModel):
    message: Dict[str, Any]


class KnowledgeIngestRequest(BaseModel):
    title: str
    content: str
    claims: List[str] = Field(default_factory=list)
    domain: str = "general"
    task_id: Optional[str] = None
