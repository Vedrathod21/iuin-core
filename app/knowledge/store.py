"""In-memory Knowledge & Evidence store (Phase 4 baseline).

Production will use PostgreSQL + pgvector + optional Neo4j.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional
from uuid import uuid4


class VerificationStatus(str, Enum):
    UNVERIFIED = "UNVERIFIED"
    PENDING = "PENDING"
    SUPPORTED = "SUPPORTED"
    PARTIALLY_SUPPORTED = "PARTIALLY_SUPPORTED"
    CONTRADICTED = "CONTRADICTED"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    HUMAN_REVIEWED = "HUMAN_REVIEWED"


@dataclass
class EvidenceRecord:
    evidence_id: str
    claim_id: str
    source_uri: Optional[str] = None
    source_title: Optional[str] = None
    publisher: Optional[str] = None
    retrieved_at: Optional[datetime] = None
    source_type: str = "unknown"
    verification_status: VerificationStatus = VerificationStatus.UNVERIFIED
    method: str = "prototype"
    note: str = ""
    data: Dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "evidence_id": self.evidence_id,
            "claim_id": self.claim_id,
            "source_uri": self.source_uri,
            "source_title": self.source_title,
            "publisher": self.publisher,
            "retrieved_at": self.retrieved_at.isoformat() if self.retrieved_at else None,
            "source_type": self.source_type,
            "verification_status": self.verification_status.value,
            "method": self.method,
            "note": self.note,
            "data": self.data,
        }


@dataclass
class KnowledgeRecord:
    record_id: str
    task_id: Optional[str] = None
    title: str = ""
    content: str = ""
    domain: str = "general"
    claims: List[str] = field(default_factory=list)
    evidence_ids: List[str] = field(default_factory=list)
    verification_status: VerificationStatus = VerificationStatus.UNVERIFIED
    source_node_id: Optional[str] = None
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    metadata: Dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "record_id": self.record_id,
            "task_id": self.task_id,
            "title": self.title,
            "content": self.content,
            "domain": self.domain,
            "claims": self.claims,
            "evidence_ids": self.evidence_ids,
            "verification_status": self.verification_status.value,
            "source_node_id": self.source_node_id,
            "created_at": self.created_at.isoformat(),
            "metadata": self.metadata,
        }


class KnowledgeStore:
    def __init__(self) -> None:
        self._knowledge: Dict[str, KnowledgeRecord] = {}
        self._evidence: Dict[str, EvidenceRecord] = {}

    def ingest(
        self,
        title: str,
        content: str,
        claims: Optional[List[str]] = None,
        task_id: Optional[str] = None,
        source_node_id: Optional[str] = None,
        domain: str = "general",
    ) -> KnowledgeRecord:
        rid = f"know-{uuid4().hex[:10]}"
        claims = claims or []
        evidence_ids = []

        # Auto-create UNVERIFIED evidence stubs for each claim
        for claim in claims:
            eid = f"evid-{uuid4().hex[:10]}"
            ev = EvidenceRecord(
                evidence_id=eid,
                claim_id=f"claim-{uuid4().hex[:8]}",
                verification_status=VerificationStatus.UNVERIFIED,
                method="auto_stub",
                note="No independent source retrieval performed. Requires evidence engine.",
                data={"claim_text": claim},
            )
            self._evidence[eid] = ev
            evidence_ids.append(eid)

        record = KnowledgeRecord(
            record_id=rid,
            task_id=task_id,
            title=title,
            content=content,
            domain=domain,
            claims=claims,
            evidence_ids=evidence_ids,
            verification_status=VerificationStatus.UNVERIFIED,
            source_node_id=source_node_id,
        )
        self._knowledge[rid] = record
        return record

    def get(self, record_id: str) -> Optional[KnowledgeRecord]:
        return self._knowledge.get(record_id)

    def list(self, domain: Optional[str] = None) -> List[KnowledgeRecord]:
        items = list(self._knowledge.values())
        if domain:
            items = [k for k in items if k.domain == domain]
        return items

    def get_evidence(self, evidence_id: str) -> Optional[EvidenceRecord]:
        return self._evidence.get(evidence_id)

    def list_evidence_for_record(self, record_id: str) -> List[EvidenceRecord]:
        rec = self._knowledge.get(record_id)
        if not rec:
            return []
        return [self._evidence[eid] for eid in rec.evidence_ids if eid in self._evidence]

    def search(self, query: str) -> List[KnowledgeRecord]:
        q = query.lower()
        return [
            k
            for k in self._knowledge.values()
            if q in k.title.lower() or q in k.content.lower() or any(q in c.lower() for c in k.claims)
        ]


_store: Optional[KnowledgeStore] = None


def get_knowledge_store() -> KnowledgeStore:
    global _store
    if _store is None:
        _store = KnowledgeStore()
    return _store
