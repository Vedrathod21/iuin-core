"""Cafe Design Domain Intelligence — Phase 5."""

from __future__ import annotations

from typing import Any, Dict

from app.domains.base import DomainNode, DomainResult


class CafeDesignDomain(DomainNode):
    domain_id = "domain-cafe-001"
    name = "Cafe Design Intelligence"
    specializations = [
        "cafe_concept",
        "kitchen_layout",
        "customer_flow",
        "branding_space",
        "equipment_planning",
        "hospitality_experience",
    ]
    capabilities = ["cafe_design", "kitchen_layout", "hospitality_planning"]

    async def execute(self, task: Dict[str, Any]) -> DomainResult:
        title = task.get("title", "")
        question = task.get("question") or task.get("description", "")

        output = {
            "domain": "cafe_design",
            "concept": "Cloud Dynasty cafe — calm celestial hospitality",
            "customer_journey": [
                "Arrival / threshold",
                "Order / interaction",
                "Wait / dwell",
                "Consume / social or focus",
                "Exit / takeaway",
            ],
            "kitchen_layout": {
                "zones": ["prep", "brew/bar", "pass", "wash", "storage"],
                "principle": "Short travel paths, clear dirty/clean separation",
                "equipment_focus": ["espresso station", "grinder line", "cold storage", "dishwashing"],
            },
            "seating": {
                "mix": ["solo focus", "pair", "small group"],
                "density_rule": "Avoid overcrowding; preserve acoustic comfort",
            },
            "branding_space": {
                "identity": "Minimal wordmark + selective Dynasty Gold accent",
                "signage": "Editorial, low noise",
            },
            "operations_notes": [
                "Queue should not block seating circulation",
                "Service station visibility for staff without dominating guest view",
            ],
        }

        cross = [
            {"target_domain": "interior_design", "reason": "Spatial planning, materials and lighting coordination"},
            {"target_domain": "hvac", "reason": "Kitchen ventilation and guest comfort balance"},
        ]

        return DomainResult(
            domain_id=self.domain_id,
            domain_name=self.name,
            status="completed",
            output=output,
            recommendations=[
                "Separate guest and service circulation early in layout.",
                "Plan extract ventilation before final ceiling design.",
                "Keep brand elements selective — Cloud Dynasty rule: no visual clutter.",
            ],
            cross_domain_requests=cross,
            notes=[
                "Prototype hospitality concept only.",
                "Food safety, local codes and licensed kitchen design required for real projects.",
            ],
        )