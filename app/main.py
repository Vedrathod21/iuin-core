"""IUIN Core — FastAPI application
Phases 1–4 active under Cloud Dynasty branding.
"""

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import FastAPI, HTTPException, Header, Depends
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.config import get_settings
from app.schemas import (
    HealthResponse,
    ModelNode,
    NodeStatusAPI,
    TaskRequest,
    TaskResponse,
    TaskStatus,
    NodeRegisterRequest,
    HeartbeatResponse,
    UICPValidateRequest,
    KnowledgeIngestRequest,
)
from app.orchestrator import run_collaborative_task
from app.registry.node_registry import (
    get_node_registry,
    NodeRecord,
    NodeType,
    NodeStatus,
)
from app.registry.capability_registry import get_capability_registry
from app.uicp.messages import validate_envelope, create_task_request, UICPMessage
from app.agents.router import get_agent_router
from app.knowledge.store import get_knowledge_store

settings = get_settings()

def optional_api_key(x_api_key: Optional[str] = Header(None)) -> Optional[str]:
    """Environment-configurable API-key guard.

    Development remains backwards compatible (auth optional by default).
    Set REQUIRE_API_KEY=true and API_KEY=<strong secret> outside local demos.
    """
    if settings.require_api_key and not settings.api_key:
        raise HTTPException(status_code=503, detail="API authentication is not configured")
    if settings.require_api_key and not x_api_key:
        raise HTTPException(status_code=401, detail="API key required")
    if x_api_key is not None:
        if not settings.api_key or x_api_key != settings.api_key:
            raise HTTPException(status_code=401, detail="Invalid API key")
    return x_api_key


app = FastAPI(
    title="IUIN Core — Cloud Dynasty",
    description=(
        "Infinity Universal Intelligence Network · Core Prototype (Phases 1–4)\n"
        "Cloud Dynasty branded collaborative multi-model intelligence engine.\n"
        "Beyond Boundaries. Beyond Time."
    ),
    version=__version__,
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- System ----------

@app.get("/health", response_model=HealthResponse, tags=["System"])
async def health():
    return HealthResponse(
        status="healthy",
        version=__version__,
        brand=settings.brand_name,
        project=settings.project_name,
        mock_mode=settings.mock_mode,
        phases_active=["1-models", "2-nodes-uicp", "3-agents", "4-knowledge", "5-domains", "6-distributed", "7-marketplace", "8.1-infrastructure-foundation"],
        timestamp=datetime.now(timezone.utc),
    )




@app.get("/ready", tags=["System"])
async def readiness():
    """Application-process readiness; external dependency checks are added with DB/queue phases."""
    return {
        "status": "ready",
        "version": __version__,
        "environment": settings.environment,
        "mock_mode": settings.mock_mode,
        "authentication_required": settings.require_api_key,
        "checks": {"application": "ok"},
    }


@app.get("/", tags=["System"])
async def root():
    return {
        "project": settings.project_name,
        "abbr": settings.project_abbr,
        "brand": settings.brand_name,
        "tagline": settings.tagline,
        "version": __version__,
        "phases": ["1", "2", "3", "4", "5", "6", "7", "8.1"],
        "docs": "/docs",
        "health": "/health",
    }


# ---------- Phase 1: Models / Tasks ----------

@app.get("/v1/nodes", response_model=List[dict], tags=["Nodes"])
async def list_nodes(
    node_type: Optional[str] = None,
    capability: Optional[str] = None,
    _key: Optional[str] = Depends(optional_api_key),
):
    reg = get_node_registry()
    nt = None
    if node_type:
        try:
            nt = NodeType(node_type)
        except ValueError:
            raise HTTPException(400, f"Unknown node_type: {node_type}")
    nodes = reg.list(node_type=nt, capability=capability)
    return [n.to_dict() for n in nodes]


@app.post("/v1/tasks", response_model=TaskResponse, tags=["Tasks"])
async def create_task(
    request: TaskRequest,
    _key: Optional[str] = Depends(optional_api_key),
):
    try:
        report = await run_collaborative_task(request)
        return TaskResponse(
            task_id=report.task_id,
            status=report.status,
            message="Collaborative task completed (Phases 1–4). Review verification notes carefully.",
            report=report,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# ---------- Phase 2: Node Registry + UICP ----------

@app.post("/v1/nodes", tags=["Nodes"])
async def register_node(
    body: NodeRegisterRequest,
    _key: Optional[str] = Depends(optional_api_key),
):
    reg = get_node_registry()
    try:
        ntype = NodeType(body.node_type)
    except ValueError:
        raise HTTPException(400, f"Invalid node_type. Allowed: {[t.value for t in NodeType]}")
    record = NodeRecord(
        node_id="",
        name=body.name,
        node_type=ntype,
        version=body.version,
        description=body.description,
        capabilities=body.capabilities,
        endpoints=body.endpoints,
        status=NodeStatus.ACTIVE,
    )
    saved = reg.register(record)
    return saved.to_dict()


@app.get("/v1/nodes/{node_id}", tags=["Nodes"])
async def get_node(node_id: str, _key: Optional[str] = Depends(optional_api_key)):
    node = get_node_registry().get(node_id)
    if not node:
        raise HTTPException(404, "Node not found")
    return node.to_dict()


@app.post("/v1/nodes/{node_id}/heartbeat", response_model=HeartbeatResponse, tags=["Nodes"])
async def node_heartbeat(node_id: str, _key: Optional[str] = Depends(optional_api_key)):
    node = get_node_registry().heartbeat(node_id)
    if not node:
        raise HTTPException(404, "Node not found")
    return HeartbeatResponse(
        node_id=node.node_id,
        status=node.status.value,
        last_heartbeat=node.last_heartbeat.isoformat() if node.last_heartbeat else "",
    )


@app.get("/v1/capabilities", tags=["Capabilities"])
async def list_capabilities(_key: Optional[str] = Depends(optional_api_key)):
    caps = get_capability_registry().list()
    return [
        {
            "capability_id": c.capability_id,
            "name": c.name,
            "version": c.version,
            "description": c.description,
            "supported_operations": c.supported_operations,
        }
        for c in caps
    ]


@app.post("/v1/uicp/validate", tags=["UICP"])
async def uicp_validate(body: UICPValidateRequest, _key: Optional[str] = Depends(optional_api_key)):
    ok, errors = validate_envelope(body.message)
    return {"valid": ok, "errors": errors}


@app.post("/v1/uicp/task-request", tags=["UICP"])
async def uicp_create_task_message(
    title: str,
    description: str,
    source_node_id: str = "node-user-001",
    target_node_id: Optional[str] = None,
    _key: Optional[str] = Depends(optional_api_key),
):
    msg = create_task_request(
        source_node_id=source_node_id,
        target_node_id=target_node_id,
        title=title,
        description=description,
    )
    return msg.model_dump()


# ---------- Phase 3: Agents ----------

@app.get("/v1/agents", tags=["Agents"])
async def list_agents(_key: Optional[str] = Depends(optional_api_key)):
    router = get_agent_router()
    return [
        {
            "agent_id": a.agent_id,
            "name": a.name,
            "capabilities": a.capabilities,
        }
        for a in router.list_agents()
    ]


@app.post("/v1/agents/plan", tags=["Agents"])
async def run_planning_agent(
    title: str,
    question: str,
    constraints: Optional[List[str]] = None,
    _key: Optional[str] = Depends(optional_api_key),
):
    router = get_agent_router()
    result = await router.run_planning(
        {"title": title, "question": question, "constraints": constraints or []}
    )
    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "output": result.output,
        "subtasks": result.subtasks,
        "notes": result.notes,
    }


@app.post("/v1/agents/research", tags=["Agents"])
async def run_research_agent(
    title: str,
    question: str,
    _key: Optional[str] = Depends(optional_api_key),
):
    router = get_agent_router()
    result = await router.run_research({"title": title, "question": question})
    return {
        "agent_id": result.agent_id,
        "status": result.status,
        "output": result.output,
        "notes": result.notes,
    }


# ---------- Phase 4: Knowledge ----------

@app.post("/v1/knowledge", tags=["Knowledge"])
async def ingest_knowledge(
    body: KnowledgeIngestRequest,
    _key: Optional[str] = Depends(optional_api_key),
):
    store = get_knowledge_store()
    record = store.ingest(
        title=body.title,
        content=body.content,
        claims=body.claims,
        task_id=body.task_id,
        domain=body.domain,
        source_node_id="api",
    )
    return record.to_dict()


@app.get("/v1/knowledge", tags=["Knowledge"])
async def list_knowledge(
    domain: Optional[str] = None,
    q: Optional[str] = None,
    _key: Optional[str] = Depends(optional_api_key),
):
    store = get_knowledge_store()
    if q:
        items = store.search(q)
    else:
        items = store.list(domain=domain)
    return [k.to_dict() for k in items]


@app.get("/v1/knowledge/{record_id}", tags=["Knowledge"])
async def get_knowledge(record_id: str, _key: Optional[str] = Depends(optional_api_key)):
    store = get_knowledge_store()
    rec = store.get(record_id)
    if not rec:
        raise HTTPException(404, "Knowledge record not found")
    evidence = [e.to_dict() for e in store.list_evidence_for_record(record_id)]
    data = rec.to_dict()
    data["evidence"] = evidence
    return data


# ---------- Phase 5: Domains ----------

@app.get("/v1/domains", tags=["Domains"])
async def list_domains(_key: Optional[str] = Depends(optional_api_key)):
    from app.domains.router import get_domain_router
    router = get_domain_router()
    return [
        {
            "domain_id": d.domain_id,
            "name": d.name,
            "specializations": d.specializations,
            "capabilities": d.capabilities,
        }
        for d in router.list_domains()
    ]


@app.post("/v1/domains/{domain_key}/run", tags=["Domains"])
async def run_domain(
    domain_key: str,
    title: str,
    question: str,
    context: str = "",
    _key: Optional[str] = Depends(optional_api_key),
):
    from app.domains.router import get_domain_router
    router = get_domain_router()
    result = await router.run_domain(domain_key, {"title": title, "question": question, "context": context})
    return {
        "domain_id": result.domain_id,
        "domain_name": result.domain_name,
        "status": result.status,
        "output": result.output,
        "recommendations": result.recommendations,
        "cross_domain_requests": result.cross_domain_requests,
        "notes": result.notes,
        "error": result.error,
    }


# ---------- Phase 6: Distributed Workers ----------

@app.get("/v1/workers", tags=["Distributed"])
async def list_workers(_key: Optional[str] = Depends(optional_api_key)):
    from app.distributed.workers import get_worker_pool
    pool = get_worker_pool()
    return [w.to_dict() for w in pool.list()]


@app.get("/v1/workers/summary", tags=["Distributed"])
async def workers_summary(_key: Optional[str] = Depends(optional_api_key)):
    from app.distributed.workers import get_worker_pool
    return get_worker_pool().resource_summary()


@app.post("/v1/workers/register", tags=["Distributed"])
async def register_worker(
    name: str,
    region: str = "local",
    cpu_cores: int = 4,
    memory_gb: float = 8.0,
    has_gpu: bool = False,
    gpu_memory_gb: float = 0.0,
    _key: Optional[str] = Depends(optional_api_key),
):
    from app.distributed.workers import get_worker_pool
    w = get_worker_pool().register(
        name=name, region=region, cpu_cores=cpu_cores,
        memory_gb=memory_gb, has_gpu=has_gpu, gpu_memory_gb=gpu_memory_gb,
    )
    return w.to_dict()


# ---------- Phase 7: Marketplace ----------

@app.get("/v1/marketplace", tags=["Marketplace"])
async def list_marketplace(
    listing_type: Optional[str] = None,
    q: Optional[str] = None,
    _key: Optional[str] = Depends(optional_api_key),
):
    from app.marketplace.catalog import get_marketplace, ListingType
    mkt = get_marketplace()
    if q:
        items = mkt.search(q)
    elif listing_type:
        try:
            lt = ListingType(listing_type)
        except ValueError:
            raise HTTPException(400, f"Invalid listing_type: {listing_type}")
        items = mkt.list(listing_type=lt)
    else:
        items = mkt.list()
    return [x.to_dict() for x in items]


@app.get("/v1/marketplace/{listing_id}", tags=["Marketplace"])
async def get_listing(listing_id: str, _key: Optional[str] = Depends(optional_api_key)):
    from app.marketplace.catalog import get_marketplace
    item = get_marketplace().get(listing_id)
    if not item:
        raise HTTPException(404, "Listing not found")
    return item.to_dict()

