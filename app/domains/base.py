"""Base domain node interface."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class DomainResult:
    domain_id: str
    domain_name: str
    status: str
    output: Dict[str, Any] = field(default_factory=dict)
    recommendations: List[str] = field(default_factory=list)
    cross_domain_requests: List[Dict[str, str]] = field(default_factory=list)
    notes: List[str] = field(default_factory=list)
    error: Optional[str] = None


class DomainNode(ABC):
    domain_id: str
    name: str
    specializations: List[str]
    capabilities: List[str]

    @abstractmethod
    async def execute(self, task: Dict[str, Any]) -> DomainResult:
        ...
