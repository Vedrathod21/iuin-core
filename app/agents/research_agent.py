"""Research Agent — specialized research behaviour (Phase 3)."""

from __future__ import annotations

from typing import Any, Dict

from app.agents.base import BaseAgent, AgentResult


class ResearchAgent(BaseAgent):
    agent_id = "agent-research-001"
    name = "Research Agent"
    capabilities = ["research_agent", "scientific_research"]

    async def execute(self, task: Dict[str, Any]) -> AgentResult:
        title = task.get("title", "")
        question = task.get("question") or task.get("description", "")

        # Prototype: structured research output without external retrieval
        findings = [
            "Multi-model collaboration reduces single-point cognitive failure.",
            "Capability-based routing enables specialized subtask execution.",
            "Evidence provenance is required before knowledge ingestion.",
        ]
        risks = [
            "Unverified claims can pollute shared knowledge stores.",
            "Agent loops without human checkpoints risk runaway cost.",
        ]
        recommendations = [
            "Require evidence records for every high-confidence claim.",
            "Insert human review gates for safety-critical outputs.",
        ]

        return AgentResult(
            agent_id=self.agent_id,
            status="completed",
            output={
                "title": title,
                "question": question,
                "findings": findings,
                "risks": risks,
                "recommendations": recommendations,
                "evidence_status": "UNVERIFIED",
                "method": "prototype_structured_research",
            },
            notes=[
                "No live web or paper retrieval performed in this prototype agent.",
                "Replace with RAG + literature tools in later phases.",
            ],
        )