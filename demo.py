#!/usr/bin/env python3
"""IUIN Core Demo — Phases 1–7 · Cloud Dynasty"""

import asyncio
from app.schemas import TaskRequest
from app.orchestrator import run_collaborative_task


async def main():
    request = TaskRequest(
        title="Cloud Dynasty Cafe + Logic Controller Concept",
        question=(
            "Design a cafe interior with kitchen layout and intelligent lighting logic. "
            "Include space planning, hospitality flow, and digital control considerations."
        ),
        context="Open-source IUIN domain collaboration under Cloud Dynasty branding.",
        constraints=[
            "Use independent model analysis",
            "Engage relevant domain nodes",
            "Track distributed execution",
            "Highlight prototype limitations",
        ],
        use_agents=True,
        use_domains=True,
        use_distributed=True,
        ingest_knowledge=True,
    )
    print("=" * 66)
    print("CLOUD DYNASTY · IUIN CORE v0.3  (Phases 1–7)")
    print("Beyond Boundaries. Beyond Time.")
    print("=" * 66)
    print(f"\nSubmitting: {request.title}\n")

    report = await run_collaborative_task(request)

    print(f"Task ID : {report.task_id}")
    print(f"Status  : {report.status.value}")
    print(f"Brand   : {report.brand}")
    print(f"\nExecutive Summary:\n{report.executive_summary}\n")

    if report.agent_plan:
        print(f"--- Phase 3 · Plan ({report.agent_plan.subtask_count} subtasks) ---")
        for st in report.agent_plan.subtasks[:3]:
            print(f"  • {st.title}")
        print()

    if report.domain_results:
        print("--- Phase 5 · Domain Results ---")
        for d in report.domain_results:
            print(f"  [{d['domain_name']}] status={d['status']}")
            if d.get("recommendations"):
                print(f"    rec: {d['recommendations'][0]}")
        print()

    if report.distributed_execution:
        de = report.distributed_execution
        print("--- Phase 6 · Distributed Execution ---")
        print(f"  execution: {de.get('execution_id')} status={de.get('status')} worker={de.get('worker_id')}")
        rs = de.get("resource_summary") or {}
        print(f"  pool: {rs.get('total_workers')} workers, {rs.get('idle')} idle, GPU workers={rs.get('gpu_workers')}")
        print()

    print("--- Phase 1 · Models ---")
    for r in report.model_results:
        print(f"  [{r.node_id}] {r.status} — {r.findings[0] if r.findings else 'n/a'}")

    if report.knowledge:
        print(f"\n--- Phase 4 · Knowledge ---")
        print(f"  {report.knowledge.record_id} · claims={report.knowledge.claims_count} · {report.knowledge.verification_status}")

    if report.marketplace_hints:
        print("\n--- Phase 7 · Marketplace ---")
        for h in report.marketplace_hints:
            print(f"  • {h}")

    print("\n--- Limitations (top) ---")
    for lim in report.limitations[:5]:
        print(f"  • {lim}")

    print("\n" + "=" * 66)
    print("Phases active: 1–7  |  All claims remain UNVERIFIED")
    print("=" * 66)


if __name__ == "__main__":
    asyncio.run(main())
