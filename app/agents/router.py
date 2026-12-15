"""Capability-based agent & node router (Phase 3)."""

from __future__ import annotations

from typing import Dict, List, Optional

from app.agents.base import BaseAgent, AgentResult
from app.agents.planning_agent import PlanningAgent
from app.agents.research_agent import ResearchAgent
from app.registry.node_registry import get_node_registry, NodeType


class AgentRouter:
    def __init__(self) -> None:
        self._agents: Dict[str, BaseAgent] = {
            "agent-planning-001": PlanningAgent(),
            "agent-research-001": ResearchAgent(),
        }

    def get_agent(self, agent_id: str) -> Optional[BaseAgent]:
        return self._agents.get(agent_id)

    def list_agents(self) -> List[BaseAgent]:
        return list(self._agents.values())

    def route_by_capability(self, capability: str) -> List[BaseAgent]:
        return [a for a in self._agents.values() if capability in a.capabilities]

    async def run_planning(self, task: dict) -> AgentResult:
        agent = self._agents["agent-planning-001"]
        return await agent.execute(task)

    async def run_research(self, task: dict) -> AgentResult:
        agent = self._agents["agent-research-001"]
        return await agent.execute(task)

    def recommend_nodes_for_capability(self, capability: str) -> list:
        reg = get_node_registry()
        return [n.to_dict() for n in reg.find_by_capability(capability)]


_router: Optional[AgentRouter] = None


def get_agent_router() -> AgentRouter:
    global _router
    if _router is None:
        _router = AgentRouter()
    return _router
