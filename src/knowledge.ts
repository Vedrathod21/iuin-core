import crypto from 'crypto';
import {
  EvidenceRecord,
  KnowledgeRecord,
  VerificationStatus,
  ReproducibilityRecord,
} from './types.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId, safeFetchExternal } from './security.js';
import { embedTextAsync, EmbeddingProviderName } from './embeddings.js';
import { getNeo4jSync } from './neo4j.js';

export type EpistemicClass = 'KNOWN' | 'RETRIEVED' | 'INFERRED' | 'UNVERIFIED' | 'VERIFIED';

export interface KnowledgeSearchHit {
  record: KnowledgeRecord;
  similarity_score: number;
  matched_terms: string[];
}

const VECTOR_DIMS = 128;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Deterministic 128-dimension signed feature-hashing vector (bag-of-words + bigrams).
 * Enables local semantic/cosine similarity search with zero external API keys.
 */
export function computeTextEmbedding(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIMS).fill(0);
  const tokens = tokenize(text);
  const terms = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    terms.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const term of terms) {
    const hash = crypto.createHash('md5').update(term).digest();
    const bucket = hash.readUInt16BE(0) % VECTOR_DIMS;
    const sign = (hash[2] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign;
  }

  const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vec.map((x) => Math.round((x / norm) * 10000) / 10000);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return Math.round(Math.max(0, dot) * 10000) / 10000;
}

export class KnowledgeStore {
  private saveRecord(rec: KnowledgeRecord) {
    const contentHash = rec.metadata?.content_hash || null;
    const titleLower = rec.title.toLowerCase();
    getDb()
      .prepare(
        `INSERT OR REPLACE INTO knowledge_records
          (record_id, data_json, updated_at, content_hash, title_lower, domain)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(rec.record_id, JSON.stringify(rec), new Date().toISOString(), contentHash, titleLower, rec.domain);

    if (isPostgresActive()) {
      const emb = Array.isArray(rec.metadata?.embedding)
        ? (rec.metadata.embedding as number[])
        : computeTextEmbedding(`${rec.title} ${rec.content} ${rec.claims.join(' ')}`);
      getPostgresAdapter()
        .upsertKnowledgeRecord(rec, emb)
        .catch(() => {
          // SQLite remains durable primary if async Postgres mirror encounters transient failure
        });
    }
  }

  private saveEvidence(ev: EvidenceRecord) {
    getDb()
      .prepare('INSERT OR REPLACE INTO evidence_records (evidence_id, data_json) VALUES (?, ?)')
      .run(ev.evidence_id, JSON.stringify(ev));
  }

  ingest(
    title: string,
    content: string,
    claims: string[] = [],
    taskId?: string | null,
    sourceNodeId: string = 'api',
    domain: string = 'general',
    options?: {
      epistemicClass?: EpistemicClass;
      sourceUri?: string | null;
      chunkIndex?: number;
    }
  ): KnowledgeRecord {
    const contentHash = crypto
      .createHash('sha256')
      .update(`${title.trim()}\n${content.trim()}`)
      .digest('hex')
      .slice(0, 16);

    // Indexed duplicate detection & versioning (avoids full-table scans)
    const existingRow = getDb()
      .prepare('SELECT data_json FROM knowledge_records WHERE content_hash = ? LIMIT 1')
      .get(contentHash) as { data_json: string } | undefined;
    if (existingRow) {
      return JSON.parse(existingRow.data_json) as KnowledgeRecord;
    }

    const countRow = getDb()
      .prepare('SELECT COUNT(*) as c FROM knowledge_records WHERE title_lower = ?')
      .get(title.toLowerCase()) as { c: number };
    const version = (countRow?.c || 0) + 1;

    const recordId = secureId('know');
    const evidenceIds: string[] = [];

    for (const claim of claims) {
      const eid = secureId('evid');
      const ev: EvidenceRecord = {
        evidence_id: eid,
        claim_id: secureId('claim'),
        source_uri: options?.sourceUri || null,
        source_title: options?.sourceUri ? title : null,
        publisher: null,
        retrieved_at: options?.sourceUri ? new Date().toISOString() : null,
        source_type: options?.sourceUri ? 'external_source' : 'unverified_claim_stub',
        verification_status: VerificationStatus.UNVERIFIED,
        method: 'auto_stub',
        note: 'Pending evidence retrieval or human expert review.',
        reviewed_by: null,
        data: { claim_text: claim },
      };
      this.saveEvidence(ev);
      evidenceIds.push(eid);
    }

    const embedding = computeTextEmbedding(`${title} ${content} ${claims.join(' ')}`);
    const epistemicClass: EpistemicClass = options?.epistemicClass || 'UNVERIFIED';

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
      metadata: {
        version,
        content_hash: contentHash,
        epistemic_class: epistemicClass,
        embedding,
        chunk_index: options?.chunkIndex ?? 0,
      },
    };

    this.saveRecord(record);
    return record;
  }

  ingestDocument(params: {
    title: string;
    text: string;
    domain?: string;
    chunk_size?: number;
    source_uri?: string;
    epistemic_class?: EpistemicClass;
  }): { chunks_created: number; records: KnowledgeRecord[] } {
    const chunkSize = Math.max(200, Math.min(2000, params.chunk_size || 700));
    const clean = params.text.trim();
    const chunks: string[] = [];
    for (let i = 0; i < clean.length; i += chunkSize) {
      chunks.push(clean.slice(i, i + chunkSize));
    }
    if (chunks.length === 0) chunks.push(params.title);

    const created: KnowledgeRecord[] = [];
    chunks.forEach((chunk, idx) => {
      const rec = this.ingest(
        chunks.length > 1 ? `${params.title} (Part ${idx + 1}/${chunks.length})` : params.title,
        chunk,
        [chunk.split(/[.!?]/)[0].trim()].filter(Boolean),
        null,
        'doc-ingestor',
        params.domain || 'general',
        {
          epistemicClass: params.epistemic_class || 'RETRIEVED',
          sourceUri: params.source_uri || null,
          chunkIndex: idx,
        }
      );
      created.push(rec);
    });

    return { chunks_created: created.length, records: created };
  }

  async ingestAsync(
    title: string,
    content: string,
    claims: string[] = [],
    taskId?: string | null,
    sourceNodeId: string = 'api',
    domain: string = 'general',
    options?: {
      epistemicClass?: EpistemicClass;
      sourceUri?: string | null;
      chunkIndex?: number;
      embeddingProvider?: EmbeddingProviderName;
    }
  ): Promise<KnowledgeRecord> {
    const rec = this.ingest(title, content, claims, taskId, sourceNodeId, domain, options);
    const emb = await embedTextAsync(`${title} ${content} ${claims.join(' ')}`, {
      provider: options?.embeddingProvider,
    });
    rec.metadata = {
      ...rec.metadata,
      embedding: emb.vector,
      embedding_provider: emb.provider,
      embedding_model: emb.model,
      embedding_raw_dimensions: emb.raw_dimensions,
    };
    this.saveRecord(rec);
    return rec;
  }

  async ingestDocumentAsync(params: {
    title: string;
    text: string;
    domain?: string;
    chunk_size?: number;
    source_uri?: string;
    epistemic_class?: EpistemicClass;
    embedding_provider?: EmbeddingProviderName;
  }): Promise<{ chunks_created: number; records: KnowledgeRecord[] }> {
    const chunkSize = Math.max(200, Math.min(2000, params.chunk_size || 700));
    const clean = params.text.trim();
    const chunks: string[] = [];
    for (let i = 0; i < clean.length; i += chunkSize) {
      chunks.push(clean.slice(i, i + chunkSize));
    }
    if (chunks.length === 0) chunks.push(params.title);

    const created: KnowledgeRecord[] = [];
    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx];
      const rec = await this.ingestAsync(
        chunks.length > 1 ? `${params.title} (Part ${idx + 1}/${chunks.length})` : params.title,
        chunk,
        [chunk.split(/[.!?]/)[0].trim()].filter(Boolean),
        null,
        'doc-ingestor',
        params.domain || 'general',
        {
          epistemicClass: params.epistemic_class || 'RETRIEVED',
          sourceUri: params.source_uri || null,
          chunkIndex: idx,
          embeddingProvider: params.embedding_provider,
        }
      );
      created.push(rec);
    }

    return { chunks_created: created.length, records: created };
  }

  async ingestUrl(params: { url: string; title?: string; domain?: string }): Promise<KnowledgeRecord[]> {
    const resp = await safeFetchExternal(params.url, { timeoutMs: 8000, maxRedirects: 3 });
    if (!resp.ok) {
      throw new Error(`Failed to fetch URL: HTTP ${resp.status}`);
    }
    const hostname = new URL(params.url).hostname;
    const rawText = (await resp.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const doc = await this.ingestDocumentAsync({
      title: params.title || hostname,
      text: rawText.slice(0, 12000),
      domain: params.domain || 'web_source',
      source_uri: params.url,
      epistemic_class: 'RETRIEVED',
    });
    return doc.records;
  }

  verifyRecord(
    recordId: string,
    status: VerificationStatus,
    reviewerNodeId: string = 'human-expert-001',
    reviewNotes: string = '',
    sourceUri?: string | null
  ): KnowledgeRecord | null {
    const rec = this.get(recordId);
    if (!rec) return null;

    rec.verification_status = status;
    rec.reviewed_by = reviewerNodeId;
    rec.review_notes = reviewNotes || `Reviewed by ${reviewerNodeId}`;
    rec.metadata = {
      ...rec.metadata,
      epistemic_class:
        status === VerificationStatus.SUPPORTED || status === VerificationStatus.HUMAN_REVIEWED
          ? 'VERIFIED'
          : 'UNVERIFIED',
    };
    this.saveRecord(rec);

    for (const eid of rec.evidence_ids) {
      const ev = this.getEvidence(eid);
      if (ev && ev.verification_status === VerificationStatus.UNVERIFIED) {
        ev.verification_status = status;
        ev.reviewed_by = reviewerNodeId;
        ev.method = 'human_expert_review';
        ev.retrieved_at = new Date().toISOString();
        if (sourceUri) ev.source_uri = sourceUri;
        if (reviewNotes) ev.note = reviewNotes;
        this.saveEvidence(ev);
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
    const ev = this.getEvidence(evidenceId);
    if (!ev) return null;

    ev.verification_status = status;
    ev.reviewed_by = reviewerNodeId;
    ev.method = 'human_expert_review';
    ev.retrieved_at = new Date().toISOString();
    if (note) ev.note = note;
    if (sourceUri) ev.source_uri = sourceUri;
    if (sourceTitle) ev.source_title = sourceTitle;
    this.saveEvidence(ev);

    for (const rec of this.list()) {
      if (rec.evidence_ids.includes(evidenceId)) {
        const allEv = this.listEvidenceForRecord(rec.record_id);
        const statuses = allEv.map((e) => e.verification_status);
        if (statuses.some((s) => s === VerificationStatus.CONTRADICTED)) {
          rec.verification_status = VerificationStatus.PARTIALLY_SUPPORTED;
        } else if (statuses.every((s) => s === VerificationStatus.SUPPORTED || s === VerificationStatus.HUMAN_REVIEWED)) {
          rec.verification_status = VerificationStatus.HUMAN_REVIEWED;
          rec.metadata = { ...rec.metadata, epistemic_class: 'VERIFIED' };
        } else if (statuses.some((s) => s !== VerificationStatus.UNVERIFIED)) {
          rec.verification_status = VerificationStatus.PARTIALLY_SUPPORTED;
        }
        rec.reviewed_by = reviewerNodeId;
        this.saveRecord(rec);
      }
    }

    return ev;
  }

  saveReproducibility(record: ReproducibilityRecord) {
    getDb()
      .prepare('INSERT OR REPLACE INTO reproducibility_records (task_id, data_json) VALUES (?, ?)')
      .run(record.task_id, JSON.stringify(record));
    return record;
  }

  getReproducibility(taskId: string): ReproducibilityRecord | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM reproducibility_records WHERE task_id = ?')
      .get(taskId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as ReproducibilityRecord) : undefined;
  }

  listReproducibility(): ReproducibilityRecord[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM reproducibility_records')
      .all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as ReproducibilityRecord);
  }

  get(recordId: string): KnowledgeRecord | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM knowledge_records WHERE record_id = ?')
      .get(recordId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as KnowledgeRecord) : undefined;
  }

  list(domain?: string | null): KnowledgeRecord[] {
    const rows = domain
      ? (getDb()
          .prepare('SELECT data_json FROM knowledge_records WHERE domain = ? ORDER BY updated_at DESC')
          .all(domain) as Array<{ data_json: string }>)
      : (getDb()
          .prepare('SELECT data_json FROM knowledge_records ORDER BY updated_at DESC')
          .all() as Array<{ data_json: string }>);
    return rows.map((r) => JSON.parse(r.data_json) as KnowledgeRecord);
  }

  getEvidence(evidenceId: string): EvidenceRecord | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM evidence_records WHERE evidence_id = ?')
      .get(evidenceId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as EvidenceRecord) : undefined;
  }

  listEvidenceForRecord(recordId: string): EvidenceRecord[] {
    const rec = this.get(recordId);
    if (!rec) return [];
    return rec.evidence_ids
      .map((eid) => this.getEvidence(eid))
      .filter((e): e is EvidenceRecord => e !== undefined);
  }

  search(query: string): KnowledgeRecord[] {
    const q = query.toLowerCase();
    const lexical = this.list().filter(
      (k) =>
        k.title.toLowerCase().includes(q) ||
        k.content.toLowerCase().includes(q) ||
        k.claims.some((c) => c.toLowerCase().includes(q))
    );
    if (lexical.length > 0) return lexical;
    return this.semanticSearch(query, 5).map((h) => h.record);
  }

  semanticSearch(query: string, topK: number = 5): KnowledgeSearchHit[] {
    const qVec = computeTextEmbedding(query);
    const qTerms = new Set(tokenize(query));
    const hits: KnowledgeSearchHit[] = [];

    for (const rec of this.list()) {
      const recVec: number[] = Array.isArray(rec.metadata?.embedding)
        ? rec.metadata.embedding
        : computeTextEmbedding(`${rec.title} ${rec.content} ${rec.claims.join(' ')}`);
      const sim = cosineSimilarity(qVec, recVec);
      const recTerms = new Set(tokenize(`${rec.title} ${rec.content}`));
      const matched = Array.from(qTerms).filter((t) => recTerms.has(t));
      const blended = Math.round((sim * 0.75 + (matched.length / Math.max(1, qTerms.size)) * 0.25) * 1000) / 1000;
      if (blended > 0.05 || matched.length > 0) {
        hits.push({ record: rec, similarity_score: blended, matched_terms: matched });
      }
    }

    return hits.sort((a, b) => b.similarity_score - a.similarity_score).slice(0, topK);
  }

  async semanticSearchAsync(
    query: string,
    topK: number = 5,
    provider?: EmbeddingProviderName
  ): Promise<KnowledgeSearchHit[]> {
    const embedded = await embedTextAsync(query, { provider });
    const qVec = embedded.vector;
    const qTerms = new Set(tokenize(query));

    if (isPostgresActive()) {
      try {
        const pgHits = await getPostgresAdapter().semanticSearchKnowledge(qVec, topK);
        if (pgHits.length > 0) {
          return pgHits.map((h) => {
            const recTerms = new Set(tokenize(`${h.record.title} ${h.record.content}`));
            const matched = Array.from(qTerms).filter((t) => recTerms.has(t));
            return {
              record: h.record,
              similarity_score: h.similarity_score,
              matched_terms: matched,
            };
          });
        }
      } catch {
        // fallback cleanly to local SQLite cosine search
      }
    }

    const hits: KnowledgeSearchHit[] = [];
    for (const rec of this.list()) {
      const recVec: number[] = Array.isArray(rec.metadata?.embedding)
        ? rec.metadata.embedding
        : computeTextEmbedding(`${rec.title} ${rec.content} ${rec.claims.join(' ')}`);
      const sim = cosineSimilarity(qVec, recVec);
      const recTerms = new Set(tokenize(`${rec.title} ${rec.content}`));
      const matched = Array.from(qTerms).filter((t) => recTerms.has(t));
      const blended = Math.round((sim * 0.75 + (matched.length / Math.max(1, qTerms.size)) * 0.25) * 1000) / 1000;
      if (blended > 0.05 || matched.length > 0) {
        hits.push({ record: rec, similarity_score: blended, matched_terms: matched });
      }
    }
    return hits.sort((a, b) => b.similarity_score - a.similarity_score).slice(0, topK);
  }

  async syncToNeo4j() {
    const records = this.list();
    return getNeo4jSync().syncKnowledgeRecords(records, (id) => this.listEvidenceForRecord(id));
  }

  buildKnowledgeGraphSnapshot() {
    const records = this.list();
    const nodes: Array<{ id: string; label: string; type: string; status: string }> = [];
    const edges: Array<{ source: string; relation: string; target: string }> = [];

    for (const r of records.slice(0, 50)) {
      nodes.push({
        id: r.record_id,
        label: r.title,
        type: r.metadata?.epistemic_class || 'UNVERIFIED',
        status: r.verification_status,
      });
      edges.push({ source: r.record_id, relation: 'IN_DOMAIN', target: r.domain });
      for (const eid of r.evidence_ids.slice(0, 4)) {
        edges.push({ source: r.record_id, relation: 'HAS_EVIDENCE', target: eid });
      }
    }
    return { node_count: nodes.length, edge_count: edges.length, nodes, edges };
  }
}

let knowledgeStoreInstance: KnowledgeStore | null = null;

export function getKnowledgeStore(): KnowledgeStore {
  if (!knowledgeStoreInstance) {
    knowledgeStoreInstance = new KnowledgeStore();
  }
  return knowledgeStoreInstance;
}

export function resetKnowledgeStoreForTests(): void {
  knowledgeStoreInstance = null;
}
