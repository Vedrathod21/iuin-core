import crypto from 'crypto';
import {
  EvidenceRecord,
  KnowledgeRecord,
  KnowledgeLineageEdge,
  KnowledgeLineageRelation,
  VerificationStatus,
  ReproducibilityRecord,
} from './types.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId, safeFetchExternal } from './security.js';
import { embedTextAsync, EmbeddingProviderName } from './embeddings.js';
import { getNeo4jSync } from './neo4j.js';

export type EpistemicClass = 'KNOWN' | 'RETRIEVED' | 'INFERRED' | 'UNVERIFIED' | 'VERIFIED';
export { type KnowledgeLineageEdge, type KnowledgeLineageRelation };

export interface KnowledgeSearchHit {
  record: KnowledgeRecord;
  similarity_score: number;
  matched_terms: string[];
}

export interface HybridKnowledgeSearchHit {
  record: KnowledgeRecord;
  hybrid_score: number;
  lexical_rank: number | null;
  vector_rank: number | null;
  bm25_score: number;
  similarity_score: number;
  matched_terms: string[];
  snippet: string;
}

const VECTOR_DIMS = 128;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

const FTS5_RESERVED = new Set(['and', 'or', 'not', 'near']);

export function sanitizeFts5Query(raw: string): string {
  const cleanedTokens = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !FTS5_RESERVED.has(t));
  const unique = Array.from(new Set(cleanedTokens)).slice(0, 12);
  if (unique.length === 0) return '';
  return unique.map((t) => `"${t}"`).join(' OR ');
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
  private saveRecord(rec: KnowledgeRecord, tenantId?: string) {
    const resolvedTenant = String(rec.metadata?.tenant_id || tenantId || 'default');
    rec.metadata = { ...(rec.metadata || {}), tenant_id: resolvedTenant };
    const contentHash = rec.metadata?.content_hash || null;
    const titleLower = rec.title.toLowerCase();
    const db = getDb();

    db.prepare(
      `INSERT OR REPLACE INTO knowledge_records
        (record_id, tenant_id, data_json, updated_at, content_hash, title_lower, domain)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rec.record_id,
      resolvedTenant,
      JSON.stringify(rec),
      new Date().toISOString(),
      contentHash,
      titleLower,
      rec.domain
    );

    db.prepare('DELETE FROM knowledge_fts WHERE record_id = ?').run(rec.record_id);
    db.prepare(
      'INSERT INTO knowledge_fts (record_id, tenant_id, domain, title, content, claims_text) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      rec.record_id,
      resolvedTenant,
      rec.domain,
      rec.title,
      rec.content,
      Array.isArray(rec.claims) ? rec.claims.join(' ') : ''
    );

    if (isPostgresActive()) {
      const emb = Array.isArray(rec.metadata?.embedding)
        ? (rec.metadata.embedding as number[])
        : computeTextEmbedding(`${rec.title} ${rec.content} ${rec.claims.join(' ')}`);
      getPostgresAdapter()
        .upsertKnowledgeRecord(rec, emb, resolvedTenant)
        .catch(() => {
          // SQLite remains durable primary if async Postgres mirror encounters transient failure
        });
    }
  }

  persistRecord(rec: KnowledgeRecord, tenantId?: string) {
    this.saveRecord(rec, tenantId);
  }

  private saveEvidence(ev: EvidenceRecord) {
    getDb()
      .prepare('INSERT OR REPLACE INTO evidence_records (evidence_id, data_json) VALUES (?, ?)')
      .run(ev.evidence_id, JSON.stringify(ev));
  }

  persistEvidence(ev: EvidenceRecord) {
    this.saveEvidence(ev);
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
      tenantId?: string;
      supersedesRecordId?: string | null;
      supersedeRationale?: string;
      allowDuplicateContent?: boolean;
      createdBy?: string;
    }
  ): KnowledgeRecord {
    const tenantId = options?.tenantId || 'default';
    const contentHash = crypto
      .createHash('sha256')
      .update(`${title.trim()}\n${content.trim()}`)
      .digest('hex')
      .slice(0, 16);

    // Tenant-scoped duplicate detection & versioning
    if (!options?.allowDuplicateContent) {
      const existingRow = getDb()
        .prepare('SELECT data_json FROM knowledge_records WHERE content_hash = ? AND tenant_id = ? LIMIT 1')
        .get(contentHash, tenantId) as { data_json: string } | undefined;
      if (existingRow) {
        return JSON.parse(existingRow.data_json) as KnowledgeRecord;
      }
    }

    const db = getDb();
    const explicitPrev = options?.supersedesRecordId ? this.get(options.supersedesRecordId, tenantId) : undefined;
    const prevByTitleRow = !explicitPrev
      ? (db
          .prepare('SELECT data_json FROM knowledge_records WHERE title_lower = ? AND tenant_id = ? ORDER BY updated_at DESC LIMIT 1')
          .get(title.toLowerCase(), tenantId) as { data_json: string } | undefined)
      : undefined;
    const prevRecord: KnowledgeRecord | undefined =
      explicitPrev || (prevByTitleRow ? (JSON.parse(prevByTitleRow.data_json) as KnowledgeRecord) : undefined);

    const countRow = db
      .prepare('SELECT COUNT(*) as c FROM knowledge_records WHERE title_lower = ? AND tenant_id = ?')
      .get(title.toLowerCase(), tenantId) as { c: number };
    const version = explicitPrev
      ? Math.max((countRow?.c || 0) + 1, Number(explicitPrev.metadata?.version || 1) + 1)
      : (countRow?.c || 0) + 1;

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
        tenant_id: tenantId,
        content_hash: contentHash,
        epistemic_class: epistemicClass,
        embedding,
        chunk_index: options?.chunkIndex ?? 0,
        is_latest_version: true,
        ...(prevRecord ? { supersedes_record_id: prevRecord.record_id } : {}),
      },
    };

    this.saveRecord(record, tenantId);

    if (prevRecord && prevRecord.record_id !== record.record_id) {
      prevRecord.metadata = {
        ...(prevRecord.metadata || {}),
        superseded_by: record.record_id,
        is_latest_version: false,
      };
      this.saveRecord(prevRecord, tenantId);

      this.addLineageEdge({
        tenant_id: tenantId,
        source_record_id: record.record_id,
        source_claim_id: evidenceIds[0] || null,
        source_claim_text: claims[0] || title,
        target_record_id: prevRecord.record_id,
        target_claim_id: prevRecord.evidence_ids?.[0] || null,
        target_claim_text: prevRecord.claims?.[0] || prevRecord.title,
        relation_type: 'SUPERSEDES',
        confidence: 1.0,
        rationale:
          options?.supersedeRationale ||
          `Knowledge version ${version} supersedes prior record ${prevRecord.record_id}.`,
        version,
        created_by: options?.createdBy || sourceNodeId,
      });
    }

    return record;
  }

  ingestDocument(params: {
    title: string;
    text: string;
    domain?: string;
    chunk_size?: number;
    source_uri?: string;
    epistemic_class?: EpistemicClass;
    tenant_id?: string;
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
          tenantId: params.tenant_id,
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
      tenantId?: string;
      supersedesRecordId?: string | null;
      supersedeRationale?: string;
      allowDuplicateContent?: boolean;
      createdBy?: string;
    }
  ): Promise<KnowledgeRecord> {
    const rec = this.ingest(title, content, claims, taskId, sourceNodeId, domain, options);
    const emb = await embedTextAsync(`${title} ${content} ${claims.join(' ')}`, {
      provider: options?.embeddingProvider,
    });
    rec.metadata = {
      ...rec.metadata,
      tenant_id: options?.tenantId || rec.metadata?.tenant_id || 'default',
      embedding: emb.vector,
      embedding_provider: emb.provider,
      embedding_model: emb.model,
      embedding_raw_dimensions: emb.raw_dimensions,
    };
    this.saveRecord(rec, options?.tenantId);
    return rec;
  }

  async supersedeRecord(
    oldRecordId: string,
    params: {
      title?: string;
      content: string;
      claims?: string[];
      domain?: string;
      rationale?: string;
      epistemic_class?: EpistemicClass;
      source_uri?: string | null;
      embedding_provider?: EmbeddingProviderName;
      actor_id?: string;
      tenant_id?: string;
    }
  ): Promise<{
    previous_record: KnowledgeRecord;
    new_record: KnowledgeRecord;
    edge: KnowledgeLineageEdge | null;
  }> {
    const tenantId = params.tenant_id || 'default';
    const oldRecord = this.get(oldRecordId, tenantId);
    if (!oldRecord) {
      throw new Error(`Knowledge record '${oldRecordId}' not found`);
    }

    const nextTitle = params.title?.trim() || oldRecord.title;
    const nextClaims = params.claims !== undefined ? params.claims : oldRecord.claims;
    const nextDomain = params.domain?.trim() || oldRecord.domain;
    const actor = params.actor_id || 'api';

    const newRecord = await this.ingestAsync(
      nextTitle,
      params.content,
      nextClaims,
      oldRecord.task_id || null,
      actor,
      nextDomain,
      {
        epistemicClass: params.epistemic_class || (oldRecord.metadata?.epistemic_class as EpistemicClass) || 'UNVERIFIED',
        sourceUri: params.source_uri ?? null,
        embeddingProvider: params.embedding_provider,
        tenantId,
        supersedesRecordId: oldRecordId,
        supersedeRationale: params.rationale || `Explicitly superseded ${oldRecordId}`,
        allowDuplicateContent: true,
        createdBy: actor,
      }
    );

    const edges = this.listLineageEdges({
      tenant_id: tenantId,
      record_id: newRecord.record_id,
      relation_type: 'SUPERSEDES',
      limit: 10,
    });
    const edge =
      edges.find((e) => e.source_record_id === newRecord.record_id && e.target_record_id === oldRecordId) || null;
    const updatedPrev = this.get(oldRecordId, tenantId) || oldRecord;
    return {
      previous_record: updatedPrev,
      new_record: newRecord,
      edge,
    };
  }

  async ingestDocumentAsync(params: {
    title: string;
    text: string;
    domain?: string;
    chunk_size?: number;
    source_uri?: string;
    epistemic_class?: EpistemicClass;
    embedding_provider?: EmbeddingProviderName;
    tenant_id?: string;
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
          tenantId: params.tenant_id,
        }
      );
      created.push(rec);
    }

    return { chunks_created: created.length, records: created };
  }

  async ingestUrl(params: { url: string; title?: string; domain?: string; tenant_id?: string }): Promise<KnowledgeRecord[]> {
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
      tenant_id: params.tenant_id,
    });
    return doc.records;
  }

  verifyRecord(
    recordId: string,
    status: VerificationStatus,
    reviewerNodeId: string = 'human-expert-001',
    reviewNotes: string = '',
    sourceUri?: string | null,
    tenantId?: string
  ): KnowledgeRecord | null {
    const rec = this.get(recordId, tenantId);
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
    this.saveRecord(rec, rec.metadata?.tenant_id || tenantId);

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

  get(recordId: string, tenantId?: string): KnowledgeRecord | undefined {
    const row = tenantId
      ? (getDb()
          .prepare('SELECT data_json FROM knowledge_records WHERE record_id = ? AND tenant_id = ?')
          .get(recordId, tenantId) as { data_json: string } | undefined)
      : (getDb()
          .prepare('SELECT data_json FROM knowledge_records WHERE record_id = ?')
          .get(recordId) as { data_json: string } | undefined);
    return row ? (JSON.parse(row.data_json) as KnowledgeRecord) : undefined;
  }

  list(domain?: string | null, tenantId?: string): KnowledgeRecord[] {
    const db = getDb();
    let rows: Array<{ data_json: string }>;
    if (domain && tenantId) {
      rows = db
        .prepare('SELECT data_json FROM knowledge_records WHERE domain = ? AND tenant_id = ? ORDER BY updated_at DESC')
        .all(domain, tenantId) as Array<{ data_json: string }>;
    } else if (domain) {
      rows = db
        .prepare('SELECT data_json FROM knowledge_records WHERE domain = ? ORDER BY updated_at DESC')
        .all(domain) as Array<{ data_json: string }>;
    } else if (tenantId) {
      rows = db
        .prepare('SELECT data_json FROM knowledge_records WHERE tenant_id = ? ORDER BY updated_at DESC')
        .all(tenantId) as Array<{ data_json: string }>;
    } else {
      rows = db
        .prepare('SELECT data_json FROM knowledge_records ORDER BY updated_at DESC')
        .all() as Array<{ data_json: string }>;
    }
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

  lexicalSearchFts(
    query: string,
    options?: { topK?: number; domain?: string; tenantId?: string }
  ): Array<{ record: KnowledgeRecord; bm25_score: number; snippet: string }> {
    const ftsQuery = sanitizeFts5Query(query);
    if (!ftsQuery) return [];
    const limit = Math.max(1, Math.min(50, options?.topK ?? 15));

    const clauses: string[] = ['knowledge_fts MATCH ?'];
    const params: any[] = [ftsQuery];
    if (options?.tenantId) {
      clauses.push('f.tenant_id = ?');
      params.push(options.tenantId);
    }
    if (options?.domain) {
      clauses.push('f.domain = ?');
      params.push(options.domain);
    }
    params.push(limit);

    try {
      const rows = getDb()
        .prepare(
          `SELECT k.data_json,
                  bm25(knowledge_fts, 0.0, 0.0, 0.0, 4.0, 2.0, 1.5) AS bm25_raw,
                  snippet(knowledge_fts, 4, '[', ']', '...', 18) AS snippet_text
           FROM knowledge_fts f
           INNER JOIN knowledge_records k ON f.record_id = k.record_id
           WHERE ${clauses.join(' AND ')}
           ORDER BY bm25_raw ASC
           LIMIT ?`
        )
        .all(...params) as Array<{ data_json: string; bm25_raw: number; snippet_text: string }>;

      return rows.map((r) => ({
        record: JSON.parse(r.data_json) as KnowledgeRecord,
        bm25_score: Math.round(Math.max(0, -Number(r.bm25_raw || 0)) * 1_000_000) / 1_000_000,
        snippet: r.snippet_text || '',
      }));
    } catch {
      return [];
    }
  }

  search(query: string, tenantId?: string, domain?: string): KnowledgeRecord[] {
    const ftsHits = this.lexicalSearchFts(query, { topK: 20, tenantId, domain });
    if (ftsHits.length > 0) return ftsHits.map((h) => h.record);

    const q = query.toLowerCase();
    const lexical = this.list(domain, tenantId).filter(
      (k) =>
        k.title.toLowerCase().includes(q) ||
        k.content.toLowerCase().includes(q) ||
        k.claims.some((c) => c.toLowerCase().includes(q))
    );
    if (lexical.length > 0) return lexical;
    return this.semanticSearch(query, 5, tenantId, domain).map((h) => h.record);
  }

  semanticSearch(
    query: string,
    topK: number = 5,
    tenantId?: string,
    domain?: string
  ): KnowledgeSearchHit[] {
    const qVec = computeTextEmbedding(query);
    const qTerms = new Set(tokenize(query));
    const hits: KnowledgeSearchHit[] = [];

    for (const rec of this.list(domain, tenantId)) {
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
    provider?: EmbeddingProviderName,
    tenantId?: string,
    domain?: string
  ): Promise<KnowledgeSearchHit[]> {
    const embedded = await embedTextAsync(query, { provider });
    const qVec = embedded.vector;
    const qTerms = new Set(tokenize(query));

    if (isPostgresActive()) {
      try {
        const pgHits = await getPostgresAdapter().semanticSearchKnowledge(qVec, topK, domain, tenantId);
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
    for (const rec of this.list(domain, tenantId)) {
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

  private fuseRrfHits(
    query: string,
    lexicalHits: Array<{ record: KnowledgeRecord; bm25_score: number; snippet: string }>,
    vectorHits: KnowledgeSearchHit[],
    options?: { topK?: number; alpha?: number; rrfK?: number }
  ): HybridKnowledgeSearchHit[] {
    const topK = Math.max(1, Math.min(25, options?.topK ?? 5));
    const alpha = Math.max(0, Math.min(1, options?.alpha ?? 0.55));
    const rrfK = Math.max(1, Math.min(200, options?.rrfK ?? 60));
    const qTerms = new Set(tokenize(query));

    const map = new Map<
      string,
      {
        record: KnowledgeRecord;
        lexical_rank: number | null;
        vector_rank: number | null;
        bm25_score: number;
        similarity_score: number;
        matched_terms: string[];
        snippet: string;
      }
    >();

    lexicalHits.forEach((h, idx) => {
      const id = h.record.record_id;
      const recTerms = new Set(tokenize(`${h.record.title} ${h.record.content} ${h.record.claims.join(' ')}`));
      const matched = Array.from(qTerms).filter((t) => recTerms.has(t));
      map.set(id, {
        record: h.record,
        lexical_rank: idx + 1,
        vector_rank: null,
        bm25_score: h.bm25_score,
        similarity_score: 0,
        matched_terms: matched,
        snippet: h.snippet || h.record.content.slice(0, 180),
      });
    });

    vectorHits.forEach((h, idx) => {
      const id = h.record.record_id;
      const existing = map.get(id);
      if (existing) {
        existing.vector_rank = idx + 1;
        existing.similarity_score = h.similarity_score;
        existing.matched_terms = Array.from(new Set([...existing.matched_terms, ...h.matched_terms]));
      } else {
        map.set(id, {
          record: h.record,
          lexical_rank: null,
          vector_rank: idx + 1,
          bm25_score: 0,
          similarity_score: h.similarity_score,
          matched_terms: h.matched_terms,
          snippet: h.record.content.slice(0, 180),
        });
      }
    });

    const maxTheoretical = 1 / (rrfK + 1);
    const fused: HybridKnowledgeSearchHit[] = [];
    for (const item of map.values()) {
      const lexPart = item.lexical_rank ? (1 - alpha) / (rrfK + item.lexical_rank) : 0;
      const vecPart = item.vector_rank ? alpha / (rrfK + item.vector_rank) : 0;
      const rawRrf = lexPart + vecPart;
      const hybridScore = Math.min(1, Math.round((rawRrf / maxTheoretical) * 1000) / 1000);
      fused.push({
        record: item.record,
        hybrid_score: hybridScore,
        lexical_rank: item.lexical_rank,
        vector_rank: item.vector_rank,
        bm25_score: item.bm25_score,
        similarity_score: item.similarity_score,
        matched_terms: item.matched_terms,
        snippet: item.snippet,
      });
    }

    return fused
      .sort((a, b) => {
        if (b.hybrid_score !== a.hybrid_score) return b.hybrid_score - a.hybrid_score;
        if (b.similarity_score !== a.similarity_score) return b.similarity_score - a.similarity_score;
        return b.bm25_score - a.bm25_score;
      })
      .slice(0, topK);
  }

  hybridSearch(
    query: string,
    options?: {
      topK?: number;
      domain?: string;
      tenantId?: string;
      alpha?: number;
      rrfK?: number;
    }
  ): HybridKnowledgeSearchHit[] {
    const candidateLimit = Math.max((options?.topK ?? 5) * 4, 20);
    const lexicalHits = this.lexicalSearchFts(query, {
      topK: candidateLimit,
      domain: options?.domain,
      tenantId: options?.tenantId,
    });
    const vectorHits = this.semanticSearch(query, candidateLimit, options?.tenantId, options?.domain);
    return this.fuseRrfHits(query, lexicalHits, vectorHits, options);
  }

  async hybridSearchAsync(
    query: string,
    options?: {
      topK?: number;
      domain?: string;
      tenantId?: string;
      alpha?: number;
      rrfK?: number;
      provider?: EmbeddingProviderName;
    }
  ): Promise<HybridKnowledgeSearchHit[]> {
    const topK = Math.max(1, Math.min(25, options?.topK ?? 5));
    const qTerms = new Set(tokenize(query));

    if (isPostgresActive()) {
      try {
        const embedded = await embedTextAsync(query, { provider: options?.provider });
        const pgHits = await getPostgresAdapter().hybridSearchKnowledge(query, embedded.vector, {
          topK,
          domain: options?.domain,
          tenantId: options?.tenantId,
          alpha: options?.alpha,
          rrfK: options?.rrfK,
        });
        if (pgHits.length > 0) {
          return pgHits.map((h) => {
            const recTerms = new Set(tokenize(`${h.record.title} ${h.record.content} ${h.record.claims.join(' ')}`));
            const matched = Array.from(qTerms).filter((t) => recTerms.has(t));
            return {
              ...h,
              matched_terms: matched,
              snippet: h.record.content.slice(0, 180),
            };
          });
        }
      } catch {
        // fallback cleanly to SQLite FTS5 + embedding cosine fusion
      }
    }

    const candidateLimit = Math.max(topK * 4, 20);
    const lexicalHits = this.lexicalSearchFts(query, {
      topK: candidateLimit,
      domain: options?.domain,
      tenantId: options?.tenantId,
    });
    const vectorHits = await this.semanticSearchAsync(
      query,
      candidateLimit,
      options?.provider,
      options?.tenantId,
      options?.domain
    );
    return this.fuseRrfHits(query, lexicalHits, vectorHits, options);
  }

  addLineageEdge(input: {
    tenant_id?: string;
    source_record_id: string;
    source_claim_id?: string | null;
    source_claim_text?: string;
    target_record_id?: string | null;
    target_claim_id?: string | null;
    target_uri?: string | null;
    target_claim_text?: string;
    relation_type: KnowledgeLineageRelation;
    confidence?: number;
    rationale?: string;
    verification_id?: string | null;
    version?: number;
    created_by?: string;
  }): KnowledgeLineageEdge {
    const db = getDb();
    const tenantId = input.tenant_id || 'default';
    const sourceClaimText = (input.source_claim_text || '').trim().slice(0, 1000);
    const targetClaimText = (input.target_claim_text || '').trim().slice(0, 1000);
    const targetRecordId = input.target_record_id || null;
    const targetUri = input.target_uri || null;
    const confidence = Math.max(0, Math.min(1, Number(input.confidence ?? 1.0)));
    const rationale = (input.rationale || '').trim().slice(0, 1000);
    const createdBy = input.created_by || 'system';

    const existing = db
      .prepare(
        `SELECT * FROM knowledge_lineage_edges
         WHERE tenant_id = ?
           AND source_record_id = ?
           AND source_claim_text = ?
           AND COALESCE(target_record_id, '') = ?
           AND COALESCE(target_uri, '') = ?
           AND relation_type = ?
         LIMIT 1`
      )
      .get(
        tenantId,
        input.source_record_id,
        sourceClaimText,
        targetRecordId || '',
        targetUri || '',
        input.relation_type
      ) as any;

    if (existing) {
      db.prepare(
        `UPDATE knowledge_lineage_edges
         SET confidence = ?, rationale = ?, verification_id = COALESCE(?, verification_id)
         WHERE edge_id = ?`
      ).run(confidence, rationale || existing.rationale, input.verification_id || null, existing.edge_id);

      const updated: KnowledgeLineageEdge = {
        edge_id: existing.edge_id,
        tenant_id: existing.tenant_id,
        source_record_id: existing.source_record_id,
        source_claim_id: existing.source_claim_id,
        source_claim_text: existing.source_claim_text,
        target_record_id: existing.target_record_id,
        target_claim_id: existing.target_claim_id,
        target_uri: existing.target_uri,
        target_claim_text: existing.target_claim_text,
        relation_type: existing.relation_type as KnowledgeLineageRelation,
        confidence,
        rationale: rationale || existing.rationale,
        verification_id: input.verification_id || existing.verification_id,
        version: Number(existing.version || 1),
        created_by: existing.created_by,
        created_at: existing.created_at,
      };
      if (isPostgresActive()) {
        getPostgresAdapter().upsertKnowledgeLineageEdge(updated).catch(() => {});
      }
      return updated;
    }

    const edge: KnowledgeLineageEdge = {
      edge_id: secureId('edge'),
      tenant_id: tenantId,
      source_record_id: input.source_record_id,
      source_claim_id: input.source_claim_id || null,
      source_claim_text: sourceClaimText,
      target_record_id: targetRecordId,
      target_claim_id: input.target_claim_id || null,
      target_uri: targetUri,
      target_claim_text: targetClaimText,
      relation_type: input.relation_type,
      confidence: Math.round(confidence * 1000) / 1000,
      rationale,
      verification_id: input.verification_id || null,
      version: Math.max(1, Number(input.version || 1)),
      created_by: createdBy,
      created_at: new Date().toISOString(),
    };

    db.prepare(
      `INSERT INTO knowledge_lineage_edges
        (edge_id, tenant_id, source_record_id, source_claim_id, source_claim_text, target_record_id, target_claim_id, target_uri, target_claim_text, relation_type, confidence, rationale, verification_id, version, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      edge.edge_id,
      edge.tenant_id,
      edge.source_record_id,
      edge.source_claim_id,
      edge.source_claim_text,
      edge.target_record_id,
      edge.target_claim_id,
      edge.target_uri,
      edge.target_claim_text,
      edge.relation_type,
      edge.confidence,
      edge.rationale,
      edge.verification_id,
      edge.version,
      edge.created_by,
      edge.created_at
    );

    if (isPostgresActive()) {
      getPostgresAdapter().upsertKnowledgeLineageEdge(edge).catch(() => {});
    }

    return edge;
  }

  listLineageEdges(options?: {
    tenant_id?: string;
    record_id?: string;
    relation_type?: KnowledgeLineageRelation;
    limit?: number;
  }): KnowledgeLineageEdge[] {
    const db = getDb();
    const limit = Math.max(1, Math.min(500, options?.limit ?? 100));
    const clauses: string[] = [];
    const params: any[] = [];

    if (options?.tenant_id) {
      clauses.push('tenant_id = ?');
      params.push(options.tenant_id);
    }
    if (options?.record_id) {
      clauses.push('(source_record_id = ? OR target_record_id = ?)');
      params.push(options.record_id, options.record_id);
    }
    if (options?.relation_type) {
      clauses.push('relation_type = ?');
      params.push(options.relation_type);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    const rows = db
      .prepare(`SELECT * FROM knowledge_lineage_edges ${whereSql} ORDER BY created_at DESC LIMIT ?`)
      .all(...params) as any[];

    return rows.map((r) => ({
      edge_id: r.edge_id,
      tenant_id: r.tenant_id,
      source_record_id: r.source_record_id,
      source_claim_id: r.source_claim_id,
      source_claim_text: r.source_claim_text,
      target_record_id: r.target_record_id,
      target_claim_id: r.target_claim_id,
      target_uri: r.target_uri,
      target_claim_text: r.target_claim_text,
      relation_type: r.relation_type as KnowledgeLineageRelation,
      confidence: Number(r.confidence),
      rationale: r.rationale,
      verification_id: r.verification_id,
      version: Number(r.version || 1),
      created_by: r.created_by,
      created_at: r.created_at,
    }));
  }

  getKnowledgeLineage(recordId: string, tenantId?: string) {
    const record = this.get(recordId, tenantId);
    if (!record) return null;
    const resolvedTenant = tenantId || String(record.metadata?.tenant_id || 'default');
    const edges = this.listLineageEdges({ tenant_id: resolvedTenant, record_id: recordId, limit: 200 });

    const outgoing = edges.filter((e) => e.source_record_id === recordId);
    const incoming = edges.filter((e) => e.target_record_id === recordId);

    // Build chronological version chain using supersedes_record_id / superseded_by links
    const visited = new Set<string>([recordId]);
    const ancestors: KnowledgeRecord[] = [];
    let curPrevId = record.metadata?.supersedes_record_id as string | undefined;
    while (curPrevId && !visited.has(curPrevId) && ancestors.length < 25) {
      visited.add(curPrevId);
      const prevRec = this.get(curPrevId, resolvedTenant);
      if (!prevRec) break;
      ancestors.unshift(prevRec);
      curPrevId = prevRec.metadata?.supersedes_record_id as string | undefined;
    }

    const descendants: KnowledgeRecord[] = [];
    let curNextId = record.metadata?.superseded_by as string | undefined;
    while (curNextId && !visited.has(curNextId) && descendants.length < 25) {
      visited.add(curNextId);
      const nextRec = this.get(curNextId, resolvedTenant);
      if (!nextRec) break;
      descendants.push(nextRec);
      curNextId = nextRec.metadata?.superseded_by as string | undefined;
    }

    const versionChain = [...ancestors, record, ...descendants].map((r) => ({
      record_id: r.record_id,
      title: r.title,
      version: Number(r.metadata?.version || 1),
      verification_status: r.verification_status,
      is_latest_version: r.metadata?.is_latest_version !== false && !r.metadata?.superseded_by,
      created_at: r.created_at,
    }));

    return {
      record_id: record.record_id,
      title: record.title,
      version: Number(record.metadata?.version || 1),
      verification_status: record.verification_status,
      supersedes_record_id: record.metadata?.supersedes_record_id || null,
      superseded_by: record.metadata?.superseded_by || null,
      is_latest_version: record.metadata?.is_latest_version !== false && !record.metadata?.superseded_by,
      version_chain: versionChain,
      outgoing_edges: outgoing,
      incoming_edges: incoming,
      edges,
      summary: {
        supports: edges.filter((e) => e.relation_type === 'SUPPORTS').length,
        contradicts: edges.filter((e) => e.relation_type === 'CONTRADICTS').length,
        supersedes: outgoing.filter((e) => e.relation_type === 'SUPERSEDES').length,
        superseded_by: incoming.filter((e) => e.relation_type === 'SUPERSEDES').length,
      },
    };
  }

  async syncToNeo4j(tenantId?: string) {
    const records = this.list(undefined, tenantId);
    const lineageEdges = this.listLineageEdges({ tenant_id: tenantId, limit: 300 });
    return getNeo4jSync().syncKnowledgeRecords(records, (id) => this.listEvidenceForRecord(id), lineageEdges);
  }

  buildKnowledgeGraphSnapshot(tenantId?: string) {
    const records = this.list(undefined, tenantId);
    const nodes: Array<{ id: string; label: string; type: string; status: string; version?: number }> = [];
    const nodeIds = new Set<string>();
    const edges: Array<{
      id?: string;
      source: string;
      relation: string;
      target: string;
      confidence?: number;
      source_claim_text?: string;
      target_claim_text?: string;
      kind?: 'structural' | 'lineage';
    }> = [];

    for (const r of records.slice(0, 50)) {
      nodeIds.add(r.record_id);
      nodes.push({
        id: r.record_id,
        label: r.title,
        type: r.metadata?.epistemic_class || 'UNVERIFIED',
        status: r.verification_status,
        version: Number(r.metadata?.version || 1),
      });
      edges.push({ source: r.record_id, relation: 'IN_DOMAIN', target: r.domain, kind: 'structural' });
      for (const eid of r.evidence_ids.slice(0, 4)) {
        edges.push({ source: r.record_id, relation: 'HAS_EVIDENCE', target: eid, kind: 'structural' });
      }
    }

    const lineageEdges = this.listLineageEdges({ tenant_id: tenantId, limit: 150 });
    for (const le of lineageEdges) {
      const targetId = le.target_record_id || le.target_uri || le.edge_id;
      if (!le.target_record_id && le.target_uri && !nodeIds.has(targetId)) {
        nodeIds.add(targetId);
        nodes.push({
          id: targetId,
          label: le.target_claim_text ? le.target_claim_text.slice(0, 64) : targetId,
          type: 'scholarly_source',
          status: le.relation_type,
        });
      }
      edges.push({
        id: le.edge_id,
        source: le.source_record_id,
        relation: le.relation_type,
        target: targetId,
        confidence: le.confidence,
        source_claim_text: le.source_claim_text,
        target_claim_text: le.target_claim_text,
        kind: 'lineage',
      });
    }

    return {
      node_count: nodes.length,
      edge_count: edges.length,
      lineage_edge_count: lineageEdges.length,
      nodes,
      edges,
    };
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
