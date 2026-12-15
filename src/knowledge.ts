import {
  EvidenceRecord,
  KnowledgeRecord,
  VerificationStatus,
  ReproducibilityRecord,
} from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 12)}`;
}

export class KnowledgeStore {
  private knowledge = new Map<string, KnowledgeRecord>();
  private evidence = new Map<string, EvidenceRecord>();
  private reproducibility = new Map<string, ReproducibilityRecord>();

  ingest(
    title: string,
    content: string,
    claims: string[] = [],
    taskId?: string | null,
    sourceNodeId: string = 'api',
    domain: string = 'general'
  ): KnowledgeRecord {
    const recordId = generateId('know');
    const evidenceIds: string[] = [];

    for (const claim of claims) {
      const eid = generateId('evid');
      const ev: EvidenceRecord = {
        evidence_id: eid,
        claim_id: generateId('claim'),
        source_uri: null,
        source_title: null,
        publisher: null,
        retrieved_at: null,
        source_type: 'unverified_claim_stub',
        verification_status: VerificationStatus.UNVERIFIED,
        method: 'auto_stub',
        note: 'Pending evidence retrieval or human expert review.',
        reviewed_by: null,
        data: { claim_text: claim },
      };
      this.evidence.set(eid, ev);
      evidenceIds.push(eid);
    }

    const record: KnowledgeRecord = {
      record_id: recordId,
      task_id: taskId || null,
      title,
      content,
      domain,
      claims,
      evidence_ids: evidenceIds,
      verification_status: VerificationStatus.UNVERIFIED,
      source_node_id: sourceNodeId,
      reviewed_by: null,
      review_notes: null,
      created_at: new Date().toISOString(),
      metadata: {},
    };

    this.knowledge.set(recordId, record);
    return record;
  }

  verifyRecord(
    recordId: string,
    status: VerificationStatus,
    reviewerNodeId: string = 'human-expert-001',
    reviewNotes: string = '',
    sourceUri?: string | null
  ): KnowledgeRecord | null {
    const rec = this.knowledge.get(recordId);
    if (!rec) return null;

    rec.verification_status = status;
    rec.reviewed_by = reviewerNodeId;
    rec.review_notes = reviewNotes || `Reviewed by ${reviewerNodeId}`;

    // Propagate verification metadata to associated evidence records if not individually contradicted
    for (const eid of rec.evidence_ids) {
      const ev = this.evidence.get(eid);
      if (ev && ev.verification_status === VerificationStatus.UNVERIFIED) {
        ev.verification_status = status;
        ev.reviewed_by = reviewerNodeId;
        ev.method = 'human_expert_review';
        ev.retrieved_at = new Date().toISOString();
        if (sourceUri) ev.source_uri = sourceUri;
        if (reviewNotes) ev.note = reviewNotes;
      }
    }

    return rec;
  }

  reviewEvidence(
    evidenceId: string,
    status: VerificationStatus,
    reviewerNodeId: string = 'human-expert-001',
    note: string = '',
    sourceUri?: string | null,
    sourceTitle?: string | null
  ): EvidenceRecord | null {
    const ev = this.evidence.get(evidenceId);
    if (!ev) return null;

    ev.verification_status = status;
    ev.reviewed_by = reviewerNodeId;
    ev.method = 'human_expert_review';
    ev.retrieved_at = new Date().toISOString();
    if (note) ev.note = note;
    if (sourceUri) ev.source_uri = sourceUri;
    if (sourceTitle) ev.source_title = sourceTitle;

    // Update parent knowledge record status based on aggregate evidence
    for (const rec of this.knowledge.values()) {
      if (rec.evidence_ids.includes(evidenceId)) {
        const allEv = this.listEvidenceForRecord(rec.record_id);
        const statuses = allEv.map((e) => e.verification_status);
        if (statuses.some((s) => s === VerificationStatus.CONTRADICTED)) {
          rec.verification_status = VerificationStatus.PARTIALLY_SUPPORTED;
        } else if (statuses.every((s) => s === VerificationStatus.SUPPORTED || s === VerificationStatus.HUMAN_REVIEWED)) {
          rec.verification_status = VerificationStatus.HUMAN_REVIEWED;
        } else if (statuses.some((s) => s !== VerificationStatus.UNVERIFIED)) {
          rec.verification_status = VerificationStatus.PARTIALLY_SUPPORTED;
        }
        rec.reviewed_by = reviewerNodeId;
      }
    }

    return ev;
  }

  saveReproducibility(record: ReproducibilityRecord) {
    this.reproducibility.set(record.task_id, record);
    return record;
  }

  getReproducibility(taskId: string): ReproducibilityRecord | undefined {
    return this.reproducibility.get(taskId);
  }

  listReproducibility(): ReproducibilityRecord[] {
    return Array.from(this.reproducibility.values());
  }

  get(recordId: string): KnowledgeRecord | undefined {
    return this.knowledge.get(recordId);
  }

  list(domain?: string | null): KnowledgeRecord[] {
    const items = Array.from(this.knowledge.values());
    if (domain) {
      return items.filter((k) => k.domain === domain);
    }
    return items;
  }

  getEvidence(evidenceId: string): EvidenceRecord | undefined {
    return this.evidence.get(evidenceId);
  }

  listEvidenceForRecord(recordId: string): EvidenceRecord[] {
    const rec = this.knowledge.get(recordId);
    if (!rec) return [];
    return rec.evidence_ids
      .map((eid) => this.evidence.get(eid))
      .filter((e): e is EvidenceRecord => e !== undefined);
  }

  search(query: string): KnowledgeRecord[] {
    const q = query.toLowerCase();
    return Array.from(this.knowledge.values()).filter(
      (k) =>
        k.title.toLowerCase().includes(q) ||
        k.content.toLowerCase().includes(q) ||
        k.claims.some((c) => c.toLowerCase().includes(q))
    );
  }
}

let knowledgeStoreInstance: KnowledgeStore | null = null;

export function getKnowledgeStore(): KnowledgeStore {
  if (!knowledgeStoreInstance) {
    knowledgeStoreInstance = new KnowledgeStore();
  }
  return knowledgeStoreInstance;
}
