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
      tenantId?: string;
    }
  ): KnowledgeRecord {
    const tenantId = options?.tenantId || 'default';
    const contentHash = crypto
      .createHash('sha256')
      .update(`${title.trim()}\n${content.trim()}`)
      .digest('hex')
      .slice(0, 16);

    // Tenant-scoped duplicate detection & versioning
    const existingRow = getDb()
      .prepare('SELECT data_json FROM knowledge_records WHERE content_hash = ? AND tenant_id = ? LIMIT 1')
      .get(contentHash, tenantId) as { data_json: string } | undefined;
    if (existingRow) {
      return JSON.parse(existingRow.data_json) as KnowledgeRecord;
    }

    const countRow = getDb()
      .prepare('SELECT COUNT(*) as c FROM knowledge_records WHERE title_lower = ? AND tenant_id = ?')
      .get(title.toLowerCase(), tenantId) as { c: number };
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
        tenant_id: tenantId,
        content_hash: contentHash,
        epistemic_class: epistemicClass,
        embedding,
        chunk_index: options?.chunkIndex ?? 0,
      },
    };

    this.saveRecord(record, tenantId);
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

  async syncToNeo4j(tenantId?: string) {
    const records = this.list(undefined, tenantId);
    return getNeo4jSync().syncKnowledgeRecords(records, (id) => this.listEvidenceForRecord(id));
  }

  buildKnowledgeGraphSnapshot(tenantId?: string) {
    const records = this.list(undefined, tenantId);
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
