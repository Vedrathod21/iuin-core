"""Planning Agent — dynamic task decomposition (Phase 3)."""

from __future__ import annotations

from typing import Any, Dict, List
from uuid import uuid4

from app.agents.base import BaseAgent, AgentResult


class PlanningAgent(BaseAgent):
    agent_id = "agent-planning-001"
    name = "Planning Agent"
    capabilities = ["planning_agent", "logical_analysis"]

    async def execute(self, task: Dict[str, Any]) -> AgentResult:
        title = task.get("title", "Untitled")
        question = task.get("question") or task.get("description", "")
        constraints = task.get("constraints", [])

        # Simple rule-based decomposition for prototype
        subtasks = self._decompose(title, question, constraints)

        return AgentResult(
            agent_id=self.agent_id,
            status="completed",
            output={
                "plan_id": f"plan-{uuid4().hex[:8]}",
                "strategy": "parallel_research_then_synthesize",
                "subtask_count": len(subtasks),
            },
            subtasks=subtasks,
            notes=[
                "Decomposition is rule-based (prototype).",
                "Production version will use LLM-assisted planning with dependency graphs.",
            ],
        )

    def _decompose(
        self, title: str, question: str, constraints: List[str]
    ) -> List[Dict[str, Any]]:
        base_id = uuid4().hex[:6]
        subtasks = [
            {
                "subtask_id": f"st-{base_id}-01",
                "title": "Independent research analysis",
                "description": f"Analyse: {question[:120]}",
                "required_capability": "scientific_research",
                "depends_on": [],
                "priority": "high",
            },
            {
                "subtask_id": f"st-{base_id}-02",
                "title": "Risk and limitation identification",
                "description": "Identify technical risks, constraints and limitations",
                "required_capability": "logical_analysis",
                "depends_on": [],
                "priority": "high",
            },
            {
                "subtask_id": f"st-{base_id}-03",
                "title": "Evidence and verification preparation",
                "description": "Extract claims and prepare verification notes",
                "required_capability": "verification",
                "depends_on": [f"st-{base_id}-01"],
                "priority": "normal",
            },
            {
                "subtask_id": f"st-{base_id}-04",
                "title": "Synthesis and report generation",
                "description": "Combine findings into structured report",
                "required_capability": "summarization",
                "depends_on": [f"st-{base_id}-01", f"st-{base_id}-02", f"st-{base_id}-03"],
                "priority": "high",
            },
        ]
        if constraints:
            subtasks.append(
                {
                    "subtask_id": f"st-{base_id}-05",
                    "title": "Constraint compliance check",
                    "description": "Verify constraints: " + "; ".join(constraints[:3]),
                    "required_capability": "logical_analysis",
                    "depends_on": [f"st-{base_id}-04"],
                    "priority": "normal",
                }
            )
        return subtasks