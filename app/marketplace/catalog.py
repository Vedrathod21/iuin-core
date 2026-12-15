"""Open marketplace catalog for agents and nodes — Phase 7."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional
from uuid import uuid4


class ListingType(str, Enum):
    AGENT = "agent"
    NODE = "node"
    DOMAIN = "domain"
    TOOL = "tool"


class ListingStatus(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    SUSPENDED = "suspended"
    ARCHIVED = "archived"


@dataclass
class MarketplaceListing:
    listing_id: str
    listing_type: ListingType
    name: str
    version: str
    description: str
    capabilities: List[str] = field(default_factory=list)
    license: str = "Apache-2.0"
    publisher: str = "community"
    security_review: str = "pending"  # pending | passed | failed
    resource_requirements: Dict[str, str] = field(default_factory=dict)
    documentation_url: Optional[str] = None
    status: ListingStatus = ListingStatus.PUBLISHED
    downloads: int = 0
    rating: float = 0.0
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    metadata: Dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "listing_id": self.listing_id,
            "listing_type": self.listing_type.value,
            "name": self.name,
            "version": self.version,
            "description": self.description,
            "capabilities": self.capabilities,
            "license": self.license,
            "publisher": self.publisher,
            "security_review": self.security_review,
            "resource_requirements": self.resource_requirements,
            "documentation_url": self.documentation_url,
            "status": self.status.value,
            "downloads": self.downloads,
            "rating": self.rating,
            "created_at": self.created_at.isoformat(),
            "metadata": self.metadata,
        }


class MarketplaceCatalog:
    def __init__(self) -> None:
        self._listings: Dict[str, MarketplaceListing] = {}
        self._seed()

    def _seed(self) -> None:
        seeds = [
            MarketplaceListing(
                listing_id="mkt-agent-research-001",
                listing_type=ListingType.AGENT,
                name="Research Agent",
                version="0.2.0",
                description="Structured research findings, risks and recommendations",
                capabilities=["research_agent", "scientific_research"],
                publisher="iuin-core",
                security_review="passed",
                documentation_url="/docs#agents",
            ),
            MarketplaceListing(
                listing_id="mkt-agent-planning-001",
                listing_type=ListingType.AGENT,
                name="Planning Agent",
                version="0.2.0",
                description="Rule-based task decomposition into capability-routed subtasks",
                capabilities=["planning_agent", "logical_analysis"],
                publisher="iuin-core",
                security_review="passed",
            ),
            MarketplaceListing(
                listing_id="mkt-domain-interior-001",
                listing_type=ListingType.DOMAIN,
                name="Interior Design Domain",
                version="0.2.0",
                description="Space planning, materials, lighting under Cloud Dynasty language",
                capabilities=["interior_design", "space_planning"],
                publisher="iuin-core",
                security_review="passed",
            ),
            MarketplaceListing(
                listing_id="mkt-domain-cafe-001",
                listing_type=ListingType.DOMAIN,
                name="Cafe Design Domain",
                version="0.2.0",
                description="Cafe concept, kitchen layout and hospitality flow",
                capabilities=["cafe_design", "kitchen_layout"],
                publisher="iuin-core",
                security_review="passed",
            ),
            MarketplaceListing(
                listing_id="mkt-domain-logic-001",
                listing_type=ListingType.DOMAIN,
                name="Logic Design Domain",
                version="0.2.0",
                description="Digital logic architecture and verification guidance",
                capabilities=["logic_design", "digital_systems"],
                publisher="iuin-core",
                security_review="passed",
            ),
            MarketplaceListing(
                listing_id="mkt-node-gpu-worker",
                listing_type=ListingType.NODE,
                name="GPU Worker Node Template",
                version="0.1.0",
                description="Template for contributing GPU compute to IUIN (Phase 6 simulation)",
                capabilities=["compute"],
                publisher="community",
                security_review="pending",
                resource_requirements={"gpu": "recommended", "memory": "16GB+"},
            ),
        ]
        for s in seeds:
            self._listings[s.listing_id] = s

    def list(
        self,
        listing_type: Optional[ListingType] = None,
        status: ListingStatus = ListingStatus.PUBLISHED,
    ) -> List[MarketplaceListing]:
        items = list(self._listings.values())
        if listing_type:
            items = [x for x in items if x.listing_type == listing_type]
        items = [x for x in items if x.status == status]
        return items

    def get(self, listing_id: str) -> Optional[MarketplaceListing]:
        return self._listings.get(listing_id)

    def publish(self, listing: MarketplaceListing) -> MarketplaceListing:
        if not listing.listing_id:
            listing.listing_id = f"mkt-{uuid4().hex[:10]}"
        listing.status = ListingStatus.PUBLISHED
        self._listings[listing.listing_id] = listing
        return listing

    def search(self, query: str) -> List[MarketplaceListing]:
        q = query.lower()
        return [
            x
            for x in self._listings.values()
            if x.status == ListingStatus.PUBLISHED
            and (
                q in x.name.lower()
                or q in x.description.lower()
                or any(q in c.lower() for c in x.capabilities)
            )
        ]


_marketplace: Optional[MarketplaceCatalog] = None


def get_marketplace() -> MarketplaceCatalog:
    global _marketplace
    if _marketplace is None:
        _marketplace = MarketplaceCatalog()
    return _marketplace
