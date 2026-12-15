"""Universal Orchestrator for IUIN Core — Phases 1–7."""

import asyncio
from datetime import datetime, timezone
from uuid import uuid4

from app.adapters import build_adapters
from app.agents.router import get_agent_router
from app.knowledge.store import get_knowledge_store
from app.domains.router import get_domain_router
from app.distributed.scheduler import get_scheduler
from app.marketplace.catalog import get_marketplace
from app.schemas import (
    TaskRequest,
    CombinedReport,
    TaskStatus,
    ModelResult,
    AgentPlanSummary,
    SubtaskInfo,
    KnowledgeIngestSummary,
)
from app.verification import (
    compare_results,
    generate_verification_notes,
    build_executive_summary,
)


async def run_collaborative_task(request: TaskRequest) -> CombinedReport:
    task_id = f"task-{uuid4().hex[:8]}"
    created_at = datetime.now(timezone.utc)

    # ----- Phase 3: Planning + Research Agents -----
    agent_plan = None
    agent_research = None
    if request.use_agents:
        router = get_agent_router()
        plan_result = await router.run_planning(
            {
                "title": request.title,
                "question": request.question,
                "constraints": request.constraints,
            }
        )
        agent_plan = AgentPlanSummary(
            plan_id=plan_result.output.get("plan_id", "unknown"),
            strategy=plan_result.output.get("strategy", "unknown"),
            subtask_count=plan_result.output.get("subtask_count", 0),
            subtasks=[SubtaskInfo(**st) for st in plan_result.subtasks],
            notes=plan_result.notes,
        )
        research_result = await router.run_research(
            {"title": request.title, "question": request.question}
        )
        agent_research = research_result.output

    # ----- Phase 5: Domain Intelligence -----
    domain_results = []
    if getattr(request, "use_domains", True):
        drouter = get_domain_router()
        dresults = await drouter.run_detected(
            {
                "title": request.title,
                "question": request.question,
                "context": request.context or "",
            }
        )
        for dr in dresults:
            domain_results.append(
                {
                    "domain_id": dr.domain_id,
                    "domain_name": dr.domain_name,
                    "status": dr.status,
                    "output": dr.output,
                    "recommendations": dr.recommendations,
                    "cross_domain_requests": dr.cross_domain_requests,
                    "notes": dr.notes,
                }
            )

    # ----- Phase 1 + Phase 6: Model execution via distributed scheduler -----
    adapters = build_adapters()
    distributed_execution = None

    async def _run_models():
        async def _run_one(adapter) -> ModelResult:
            return await adapter.execute(
                title=request.title,
                question=request.question,
                context=request.context,
                constraints=request.constraints,
            )

        return await asyncio.gather(
            *[_run_one(a) for a in adapters],
            return_exceptions=False,
        )

    if getattr(request, "use_distributed", True):
        scheduler = get_scheduler()
        exec_record = await scheduler.submit(
            task_id=task_id,
            work=_run_models,
            require_gpu=False,
            max_attempts=2,
        )
        results = exec_record.result if exec_record.result is not None else []
        if not isinstance(results, list):
            results = []
        distributed_execution = {
            **exec_record.to_dict(),
            "resource_summary": scheduler.pool.resource_summary(),
        }
    else:
        results = await _run_models()

    comparison = compare_results(results)
    verification_notes = generate_verification_notes(results)
    executive_summary = build_executive_summary(request.title, results, comparison)

    completed_count = sum(1 for r in results if getattr(r, "status", "") == "completed")
    if completed_count == 0:
        status = TaskStatus.FAILED
    elif completed_count < len(results):
        status = TaskStatus.PARTIAL
    else:
        status = TaskStatus.COMPLETED

    limitations = [
        "Prototype comparison uses lexical overlap only.",
        "No external evidence retrieval or claim verification performed.",
        "Human expert review is required for any high-impact decision.",
        "Mock mode produces deterministic demo responses when MOCK_MODE=true.",
        "Phase 3 agents use rule-based planning (not LLM-assisted).",
        "Phase 4 knowledge store is in-memory only.",
        "Phase 5 domain outputs are conceptual prototypes, not certified designs.",
        "Phase 6 workers are simulated in-process (not real remote GPU cluster).",
        "Phase 7 marketplace is a local catalog baseline (not a public network).",
    ]
    for r in results:
        limitations.extend(getattr(r, "limitations", []) or [])
    limitations = list(dict.fromkeys(limitations))

    # ----- Phase 4: Knowledge ingest -----
    knowledge_summary = None
    if request.ingest_knowledge and status in (TaskStatus.COMPLETED, TaskStatus.PARTIAL):
        all_findings = []
        for r in results:
            all_findings.extend(getattr(r, "findings", []) or [])
        if agent_research and agent_research.get("findings"):
            all_findings.extend(agent_research["findings"])
        seen = set()
        unique_claims = []
        for f in all_findings:
            key = f.lower().strip()
            if key not in seen:
                seen.add(key)
                unique_claims.append(f)

        store = get_knowledge_store()
        record = store.ingest(
            title=request.title,
            content=executive_summary,
            claims=unique_claims[:12],
            task_id=task_id,
            source_node_id="orchestrator",
            domain="iuin_research",
        )
        knowledge_summary = KnowledgeIngestSummary(
            record_id=record.record_id,
            claims_count=len(record.claims),
            evidence_stubs=len(record.evidence_ids),
            verification_status=record.verification_status.value,
        )

    # ----- Phase 7: Marketplace hints -----
    marketplace_hints = []
    mkt = get_marketplace()
    if domain_results:
        marketplace_hints.append("Related domain listings available in /v1/marketplace?listing_type=domain")
    marketplace_hints.append(f"Marketplace listings published: {len(mkt.list())}")

    return CombinedReport(
        task_id=task_id,
        title=request.title,
        status=status,
        created_at=created_at,
        completed_at=datetime.now(timezone.utc),
        model_results=results,
        comparison=comparison,
        verification_notes=verification_notes,
        executive_summary=executive_summary,
        limitations=limitations,
        brand="Cloud Dynasty · IUIN",
        agent_plan=agent_plan,
        agent_research=agent_research,
        knowledge=knowledge_summary,
        domain_results=domain_results,
        distributed_execution=distributed_execution,
        marketplace_hints=marketplace_hints,
    )
