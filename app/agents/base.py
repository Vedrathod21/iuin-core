"""Base agent interface."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class AgentResult:
    agent_id: str
    status: str  # completed | failed | partial
    output: Dict[str, Any] = field(default_factory=dict)
    subtasks: List[Dict[str, Any]] = field(default_factory=list)
    notes: List[str] = field(default_factory=list)
    error: Optional[str] = None


class BaseAgent(ABC):
    agent_id: str
    name: str
    capabilities: List[str]

    @abstractmethod
    async def execute(self, task: Dict[str, Any]) -> AgentResult:
        ...
