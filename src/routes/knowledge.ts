import { Express, Request, Response } from 'express';
import { z } from 'zod';
import { getAuditLog } from '../registry.js';
import { getKnowledgeStore } from '../knowledge.js';
import { getMemoryManager, MemoryScope } from '../memory.js';
import { finalizeTaskOutcomeFromVerification } from '../orchestrator.js';
import { rbacGuard } from '../security.js';
import { embedTextAsync, getEmbeddingProviderStatus } from '../embeddings.js';
import { getNeo4jSync } from '../neo4j.js';
import {
  verifyClaimNli,
  verifyCitationUrl,
  listNliVerifications,
  verifyKnowledgeRecordWithNli,
  verifyMultiSourceNli,
  listMultiSourceNliVerifications,
  groundClaimWithScholarlySources,
  compareAndLinkClaims,
} from '../verification.js';
import {
  resolveScholarlyReference,
  searchScholarlyLiterature,
  getScholarlyCacheStats,
  clearScholarlyCache,
  ScholarlyProvider,
} from '../scholarly.js';
import {
  getReverificationPolicy,
  listReverificationPolicies,
  upsertReverificationPolicy,
  runReverificationSweep,
  listReverificationRuns,
  getReverificationSchedulerStatus,
} from '../reverification.js';
import { KnowledgeLineageRelation, VerificationStatus } from '../types.js';
import { applyPaginationResponse } from '../pagination.js';
import { tenantIdOf } from './helpers.js';

export function registerKnowledgeAndMemoryRoutes(app: Express): void {
  app.get('/v1/embeddings/status', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getEmbeddingProviderStatus());
  });

  app.post('/v1/embeddings', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      text: z.string().min(1).max(20000),
      provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
      model: z.string().max(120).optional(),
      base_url: z.string().url().optional(),
      allow_fallback: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const emb = await embedTextAsync(parsed.data.text, {
        provider: parsed.data.provider,
        model: parsed.data.model,
        baseUrl: parsed.data.base_url,
        allowFallback: parsed.data.allow_fallback,
      });
      res.json(emb);
    } catch (err: any) {
      res.status(502).json({ detail: err?.message || 'Embedding generation failed' });
    }
  });

  app.post('/v1/knowledge', rbacGuard('operator', 'knowledge:write'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(1).max(300),
      content: z.string().max(50000).optional(),
      claims: z
        .array(
          z.union([
            z.string().max(2000),
            z.object({
              statement: z.string().min(1).max(2000),
              source_uri: z.string().max(500).optional(),
              confidence: z.number().min(0).max(1).optional(),
            }),
          ])
        )
        .max(50)
        .optional(),
      task_id: z.string().max(120).optional(),
      domain: z.string().max(80).optional(),
      epistemic_class: z.string().max(60).optional(),
      embedding_provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
      source_uri: z.string().url().max(500).optional(),
      supersedes_record_id: z.string().max(120).optional(),
      supersede_rationale: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const body = parsed.data;
    const normalizedClaims = (body.claims || []).map((c) => (typeof c === 'string' ? c : c.statement));
    res.json(
      await getKnowledgeStore().ingestAsync(
        body.title,
        body.content || '',
        normalizedClaims,
        body.task_id,
        'api',
        body.domain || 'general',
        {
          epistemicClass: (body.epistemic_class as any) || 'UNVERIFIED',
          sourceUri: body.source_uri || null,
          embeddingProvider: body.embedding_provider,
          tenantId: tenantIdOf(req),
          supersedesRecordId: body.supersedes_record_id || null,
          supersedeRationale: body.supersede_rationale,
          createdBy: req.auth?.actor_id || 'api',
        }
      )
    );
  });

  const ingestDocSchema = z.object({
    title: z.string().min(1).max(200),
    text: z.string().min(10).max(50000),
    domain: z.string().max(80).optional(),
    chunk_size: z.number().int().min(200).max(2000).optional(),
    source_uri: z.string().url().optional(),
    embedding_provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
  });

  app.post('/v1/knowledge/ingest-document', rbacGuard('operator', 'knowledge:write'), async (req: Request, res: Response) => {
    const parsed = ingestDocSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getKnowledgeStore().ingestDocumentAsync({ ...parsed.data, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/knowledge/documents', rbacGuard('operator', 'knowledge:write'), async (req: Request, res: Response) => {
    const parsed = ingestDocSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getKnowledgeStore().ingestDocumentAsync({ ...parsed.data, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/knowledge/ingest-url', rbacGuard('operator', 'knowledge:write'), async (req: Request, res: Response) => {
    const schema = z.object({
      url: z.string().url().max(500),
      title: z.string().max(200).optional(),
      domain: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid http/https URL required' });
    try {
      const records = await getKnowledgeStore().ingestUrl({ ...parsed.data, tenant_id: tenantIdOf(req) });
      res.json({ chunks_created: records.length, records });
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.get('/v1/knowledge/semantic', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ detail: 'Query parameter q is required' });
    const topK = Math.min(20, Math.max(1, parseInt(String(req.query.top_k || '5'), 10) || 5));
    const provider = typeof req.query.provider === 'string' ? (req.query.provider as any) : undefined;
    const domain = typeof req.query.domain === 'string' ? req.query.domain : undefined;
    res.json(await getKnowledgeStore().semanticSearchAsync(q, topK, provider, tenantIdOf(req), domain));
  });

  app.get('/v1/knowledge/hybrid', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ detail: 'Query parameter q is required' });
    const topK = Math.min(25, Math.max(1, parseInt(String(req.query.top_k || '5'), 10) || 5));
    const alphaRaw = req.query.alpha !== undefined ? parseFloat(String(req.query.alpha)) : 0.55;
    const alpha = Number.isFinite(alphaRaw) ? Math.min(1, Math.max(0, alphaRaw)) : 0.55;
    const rrfKRaw = req.query.rrf_k !== undefined ? parseInt(String(req.query.rrf_k), 10) : 60;
    const rrfK = Number.isFinite(rrfKRaw) ? Math.min(200, Math.max(1, rrfKRaw)) : 60;
    const domain = typeof req.query.domain === 'string' && req.query.domain.trim() ? req.query.domain.trim() : undefined;
    const provider = typeof req.query.provider === 'string' ? (req.query.provider as any) : undefined;

    const hits = await getKnowledgeStore().hybridSearchAsync(q, {
      topK,
      domain,
      tenantId: tenantIdOf(req),
      alpha,
      rrfK,
      provider,
    });
    res.json({
      query: q,
      mode: 'hybrid_rrf',
      alpha,
      rrf_k: rrfK,
      count: hits.length,
      hits,
    });
  });

  app.get('/v1/knowledge/search', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const tenantId = tenantIdOf(req);
    const domain = typeof req.query.domain === 'string' ? req.query.domain : undefined;
    if (!q) return res.json(getKnowledgeStore().list(domain, tenantId));
    const topK = Math.min(25, Math.max(1, parseInt(String(req.query.top_k || '5'), 10) || 5));
    if (req.query.mode === 'hybrid') {
      const alphaRaw = req.query.alpha !== undefined ? parseFloat(String(req.query.alpha)) : 0.55;
      const alpha = Number.isFinite(alphaRaw) ? Math.min(1, Math.max(0, alphaRaw)) : 0.55;
      const rrfKRaw = req.query.rrf_k !== undefined ? parseInt(String(req.query.rrf_k), 10) : 60;
      const rrfK = Number.isFinite(rrfKRaw) ? Math.min(200, Math.max(1, rrfKRaw)) : 60;
      return res.json(
        await getKnowledgeStore().hybridSearchAsync(q, {
          topK,
          domain,
          tenantId,
          alpha,
          rrfK,
        })
      );
    }
    if (req.query.mode === 'semantic') {
      return res.json(await getKnowledgeStore().semanticSearchAsync(q, topK, undefined, tenantId, domain));
    }
    res.json(getKnowledgeStore().search(q, tenantId, domain));
  });

  app.get('/v1/knowledge/graph', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getKnowledgeStore().buildKnowledgeGraphSnapshot(tenantIdOf(req)));
  });

  app.post('/v1/knowledge/neo4j/sync', rbacGuard('operator'), async (req: Request, res: Response) => {
    const result = await getKnowledgeStore().syncToNeo4j(tenantIdOf(req));
    res.json({ ...result, neo4j_status: getNeo4jSync().getStatus() });
  });

  app.get('/v1/knowledge/neo4j/graph', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const domain = typeof req.query.domain === 'string' ? req.query.domain : undefined;
    const neo = await getNeo4jSync().queryDomainGraph(domain);
    if (neo.source === 'neo4j') {
      return res.json({ ...neo, neo4j_status: getNeo4jSync().getStatus() });
    }
    return res.json({
      source: 'local_snapshot_fallback',
      ...getKnowledgeStore().buildKnowledgeGraphSnapshot(tenantIdOf(req)),
      neo4j_status: getNeo4jSync().getStatus(),
    });
  });

  app.get('/v1/knowledge/lineage', rbacGuard('readonly'), (req: Request, res: Response) => {
    const recordId = typeof req.query.record_id === 'string' && req.query.record_id.trim() ? req.query.record_id.trim() : undefined;
    const relRaw = typeof req.query.relation_type === 'string' ? req.query.relation_type.trim().toUpperCase() : '';
    const relationType =
      relRaw === 'SUPPORTS' || relRaw === 'CONTRADICTS' || relRaw === 'SUPERSEDES'
        ? (relRaw as KnowledgeLineageRelation)
        : undefined;
    const items = getKnowledgeStore().listLineageEdges({
      tenant_id: tenantIdOf(req),
      record_id: recordId,
      relation_type: relationType,
      limit: 500,
    });
    res.json(applyPaginationResponse(res, req, items, 50, (e) => e.created_at, (e) => e.edge_id));
  });

  app.post('/v1/knowledge/lineage', rbacGuard('operator', 'knowledge:write'), async (req: Request, res: Response) => {
    const schema = z.object({
      source_record_id: z.string().min(1).max(120),
      source_claim_id: z.string().max(120).optional().nullable(),
      source_claim_text: z.string().max(2000).optional(),
      target_record_id: z.string().max(120).optional().nullable(),
      target_claim_id: z.string().max(120).optional().nullable(),
      target_uri: z.string().url().max(500).optional().nullable(),
      target_claim_text: z.string().max(2000).optional(),
      relation_type: z.enum(['SUPPORTS', 'CONTRADICTS', 'SUPERSEDES']).optional(),
      confidence: z.number().min(0).max(1).optional(),
      rationale: z.string().max(1000).optional(),
      auto_nli: z.boolean().optional(),
      use_llm: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });

    const data = parsed.data;
    const tenantId = tenantIdOf(req);
    const store = getKnowledgeStore();
    const sourceRec = store.get(data.source_record_id, tenantId);
    if (!sourceRec) return res.status(404).json({ detail: 'Source knowledge record not found' });

    if (data.target_record_id) {
      const targetRec = store.get(data.target_record_id, tenantId);
      if (!targetRec) return res.status(404).json({ detail: 'Target knowledge record not found' });
    }

    if (data.auto_nli || !data.relation_type) {
      const result = await compareAndLinkClaims({
        source_record_id: data.source_record_id,
        source_claim_text: data.source_claim_text,
        source_claim_id: data.source_claim_id || null,
        target_record_id: data.target_record_id || null,
        target_claim_text: data.target_claim_text,
        target_claim_id: data.target_claim_id || null,
        target_uri: data.target_uri || null,
        tenant_id: tenantId,
        use_llm: data.use_llm,
      });
      return res.status(201).json(result);
    }

    const edge = store.addLineageEdge({
      tenant_id: tenantId,
      source_record_id: data.source_record_id,
      source_claim_id: data.source_claim_id || null,
      source_claim_text: data.source_claim_text || sourceRec.claims?.[0] || sourceRec.title,
      target_record_id: data.target_record_id || null,
      target_claim_id: data.target_claim_id || null,
      target_uri: data.target_uri || null,
      target_claim_text: data.target_claim_text || '',
      relation_type: data.relation_type,
      confidence: data.confidence ?? 1.0,
      rationale: data.rationale || '',
      version: Number(sourceRec.metadata?.version || 1),
      created_by: req.auth?.actor_id || 'api',
    });
    res.status(201).json({ edge });
  });

  app.get('/v1/knowledge', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const tenantId = tenantIdOf(req);
    const domain = req.query.domain as string | undefined;
    const q = req.query.q as string | undefined;
    const items = q ? store.search(q, tenantId, domain) : store.list(domain, tenantId);
    res.json(applyPaginationResponse(res, req, items, 50, (r) => r.created_at, (r) => r.record_id));
  });

  app.get('/v1/knowledge/:record_id/lineage', rbacGuard('readonly'), (req: Request, res: Response) => {
    const lineage = getKnowledgeStore().getKnowledgeLineage(req.params.record_id, tenantIdOf(req));
    if (!lineage) return res.status(404).json({ detail: 'Knowledge record not found' });
    res.json(lineage);
  });

  app.post('/v1/knowledge/:record_id/supersede', rbacGuard('operator', 'knowledge:write'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(1).max(300).optional(),
      content: z.string().min(1).max(50000),
      claims: z.array(z.string().max(2000)).max(50).optional(),
      domain: z.string().max(80).optional(),
      rationale: z.string().max(1000).optional(),
      epistemic_class: z.string().max(60).optional(),
      source_uri: z.string().url().max(500).optional().nullable(),
      embedding_provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });

    const tenantId = tenantIdOf(req);
    const actorId = req.auth?.actor_id || 'api';
    try {
      const result = await getKnowledgeStore().supersedeRecord(req.params.record_id, {
        ...parsed.data,
        epistemic_class: parsed.data.epistemic_class as any,
        actor_id: actorId,
        tenant_id: tenantId,
      });
      getAuditLog().record(
        actorId,
        'KNOWLEDGE_SUPERSEDED',
        result.new_record.record_id,
        `Superseded ${req.params.record_id} -> ${result.new_record.record_id} (v${result.new_record.metadata?.version || 2})`,
        'public',
        tenantId
      );
      res.status(201).json(result);
    } catch (err: any) {
      if (String(err?.message || '').includes('not found')) {
        return res.status(404).json({ detail: err.message });
      }
      res.status(400).json({ detail: err?.message || 'Supersede failed' });
    }
  });

  app.get('/v1/knowledge/:record_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const record = store.get(req.params.record_id, tenantIdOf(req));
    if (!record) return res.status(404).json({ detail: 'Knowledge record not found' });
    res.json({ ...record, evidence: store.listEvidenceForRecord(record.record_id) });
  });

  const handleRecordVerification = (req: Request, res: Response) => {
    const body = req.body || {};
    const status = String(body.status || VerificationStatus.HUMAN_REVIEWED).toUpperCase() as VerificationStatus;
    if (!Object.values(VerificationStatus).includes(status)) {
      return res.status(400).json({ detail: 'Invalid verification status' });
    }
    const tenantId = tenantIdOf(req);
    const reviewerId = body.reviewer_node_id || req.auth?.actor_id || 'human-expert-001';
    const updated = getKnowledgeStore().verifyRecord(
      req.params.record_id,
      status,
      reviewerId,
      body.review_notes || body.note || '',
      body.source_uri,
      tenantId
    );
    if (!updated) return res.status(404).json({ detail: 'Knowledge record not found' });
    let finalizedReport = null;
    if (updated.task_id) {
      finalizedReport = finalizeTaskOutcomeFromVerification(
        updated.task_id,
        status,
        reviewerId,
        body.review_notes || body.note || '',
        tenantId
      );
    }
    getAuditLog().record(reviewerId, 'KNOWLEDGE_VERIFIED', req.params.record_id, `Marked ${status}`, 'public', tenantId);
    res.json({ ...updated, final_outcome: finalizedReport?.final_outcome || null });
  };

  app.post('/v1/knowledge/:record_id/verify', rbacGuard('reviewer'), handleRecordVerification);
  app.post('/v1/knowledge/:record_id/review', rbacGuard('reviewer'), handleRecordVerification);

  app.post('/v1/knowledge/:record_id/nli-verify', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    const evidenceText = String(req.body?.evidence_text || '').trim();
    if (!evidenceText) {
      return res.status(400).json({ detail: 'evidence_text is required' });
    }
    const results = await verifyKnowledgeRecordWithNli(req.params.record_id, evidenceText, {
      source_uri: typeof req.body?.source_uri === 'string' ? req.body.source_uri : undefined,
      tenant_id: tenantIdOf(req),
      use_llm: req.body?.use_llm === true,
    });
    if (results.length === 0) return res.status(404).json({ detail: 'Knowledge record not found' });
    res.json({ record_id: req.params.record_id, verifications: results });
  });

  app.get('/v1/verification/nli', rbacGuard('readonly'), (req: Request, res: Response) => {
    const recordId = typeof req.query.record_id === 'string' ? req.query.record_id : undefined;
    const items = listNliVerifications({ record_id: recordId, tenant_id: tenantIdOf(req) });
    res.json(applyPaginationResponse(res, req, items, 50, (v) => v.created_at, (v) => v.verification_id));
  });

  app.post('/v1/verification/nli', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      claim_text: z.string().min(3).max(4000),
      evidence_text: z.string().max(8000).optional(),
      source_uri: z.string().url().max(500).optional(),
      doi: z.string().max(240).optional(),
      arxiv_id: z.string().max(120).optional(),
      ground_scholarly: z.boolean().optional(),
      claim_id: z.string().max(120).optional(),
      record_id: z.string().max(120).optional(),
      use_llm: z.boolean().optional(),
      verify_citation: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const verdict = await verifyClaimNli({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
    });
    res.json(verdict);
  });

  app.get('/v1/verification/nli/multi', rbacGuard('readonly'), (req: Request, res: Response) => {
    const recordId = typeof req.query.record_id === 'string' ? req.query.record_id : undefined;
    res.json(listMultiSourceNliVerifications({ record_id: recordId, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/verification/nli/multi', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      claim_text: z.string().min(3).max(4000),
      sources: z
        .array(
          z.object({
            source_id: z.string().max(80).optional(),
            source_uri: z.string().url().max(500).optional().nullable(),
            source_title: z.string().max(240).optional().nullable(),
            evidence_text: z.string().max(8000).optional(),
            published_at: z.string().max(60).optional().nullable(),
            doi: z.string().max(240).optional().nullable(),
            arxiv_id: z.string().max(120).optional().nullable(),
          })
        )
        .min(1)
        .max(10),
      claim_id: z.string().max(120).optional(),
      record_id: z.string().max(120).optional(),
      use_llm: z.boolean().optional(),
      verify_citations: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const result = await verifyMultiSourceNli({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
    });
    res.json(result);
  });

  app.get('/v1/verification/scholarly/search', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ detail: 'Query parameter q is required' });
    const rawProviders = typeof req.query.providers === 'string' ? req.query.providers : 'crossref,arxiv';
    const providers = rawProviders
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s): s is ScholarlyProvider => s === 'crossref' || s === 'arxiv');
    const limit = Math.min(10, Math.max(1, parseInt(String(req.query.limit || '4'), 10) || 4));
    const bypassCache = req.query.bypass_cache === 'true';
    const ttlRaw = req.query.ttl_seconds !== undefined ? parseInt(String(req.query.ttl_seconds), 10) : undefined;
    const results = await searchScholarlyLiterature(q, {
      providers: providers.length > 0 ? providers : ['crossref', 'arxiv'],
      limit,
      bypass_cache: bypassCache,
      ttl_seconds: ttlRaw && Number.isFinite(ttlRaw) && ttlRaw > 0 ? ttlRaw : undefined,
    });
    res.json({ query: q, providers: providers.length > 0 ? providers : ['crossref', 'arxiv'], count: results.length, results });
  });

  app.post('/v1/verification/scholarly/resolve', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      identifier: z.string().min(3).max(500),
      bypass_cache: z.boolean().optional(),
      ttl_seconds: z.number().int().min(1).max(604800).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid DOI, arXiv ID, or scholarly URL is required' });
    const resolved = await resolveScholarlyReference(parsed.data.identifier, {
      bypass_cache: parsed.data.bypass_cache,
      ttl_seconds: parsed.data.ttl_seconds,
    });
    if (!resolved) {
      return res.status(400).json({ detail: 'Could not recognize identifier as a Crossref DOI or arXiv ID' });
    }
    res.json(resolved);
  });

  app.get('/v1/verification/scholarly/cache', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getScholarlyCacheStats());
  });

  app.delete('/v1/verification/scholarly/cache', rbacGuard('admin'), (req: Request, res: Response) => {
    const rawProvider = typeof req.query.provider === 'string' ? req.query.provider.trim().toLowerCase() : '';
    const provider = rawProvider === 'crossref' || rawProvider === 'arxiv' ? (rawProvider as ScholarlyProvider) : undefined;
    const result = clearScholarlyCache(provider);
    getAuditLog().record(
      req.auth?.actor_id || 'admin',
      'SCHOLARLY_CACHE_CLEARED',
      provider || 'all',
      `Cleared ${result.deleted} scholarly cache entries`,
      'public',
      tenantIdOf(req)
    );
    res.json({ cleared: true, provider: provider || 'all', ...result });
  });

  app.get('/v1/verification/reverify/policies', rbacGuard('readonly'), (req: Request, res: Response) => {
    const tenantId = tenantIdOf(req);
    if (tenantId === 'default' && req.query.all === 'true') {
      return res.json(listReverificationPolicies());
    }
    res.json([getReverificationPolicy(tenantId)]);
  });

  app.put('/v1/verification/reverify/policies', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      tenant_id: z.string().min(1).max(64).optional(),
      stale_after_hours: z.number().int().min(0).max(8760).optional(),
      reverify_interval_minutes: z.number().int().min(1).max(10080).optional(),
      max_records_per_run: z.number().int().min(1).max(200).optional(),
      auto_reverify_enabled: z.boolean().optional(),
      ground_scholarly: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const reqTenant = tenantIdOf(req);
    const targetTenant = reqTenant === 'default' && parsed.data.tenant_id ? parsed.data.tenant_id : reqTenant;
    const policy = upsertReverificationPolicy({
      ...parsed.data,
      tenant_id: targetTenant,
      actor_id: req.auth?.actor_id || 'admin',
    });
    res.json(policy);
  });

  app.post('/v1/verification/reverify/sweep', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      tenant_id: z.string().min(1).max(64).optional(),
      all_tenants: z.boolean().optional(),
      dry_run: z.boolean().optional(),
      stale_after_hours: z.number().int().min(0).max(8760).optional(),
      max_records: z.number().int().min(1).max(200).optional(),
      record_ids: z.array(z.string().max(120)).max(50).optional(),
      ground_scholarly: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });

    const reqTenant = tenantIdOf(req);
    const effectiveTenant =
      reqTenant !== 'default'
        ? reqTenant
        : parsed.data.all_tenants
          ? undefined
          : parsed.data.tenant_id || 'default';

    const run = await runReverificationSweep({
      tenant_id: effectiveTenant,
      dry_run: parsed.data.dry_run === true,
      actor_id: req.auth?.actor_id || 'operator',
      stale_after_hours: parsed.data.stale_after_hours,
      max_records: parsed.data.max_records,
      record_ids: parsed.data.record_ids,
      ground_scholarly: parsed.data.ground_scholarly,
    });
    res.json(run);
  });

  app.get('/v1/verification/reverify/runs', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30));
    const tenantId = tenantIdOf(req);
    const filterTenant = tenantId === 'default' && req.query.all === 'true' ? undefined : tenantId;
    res.json({
      scheduler: getReverificationSchedulerStatus(),
      runs: listReverificationRuns(filterTenant, limit),
    });
  });

  app.post('/v1/verification/nli/ground', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      claim_text: z.string().min(3).max(4000),
      query: z.string().max(500).optional(),
      dois: z.array(z.string().max(240)).max(6).optional(),
      arxiv_ids: z.array(z.string().max(120)).max(6).optional(),
      providers: z.array(z.enum(['crossref', 'arxiv'])).min(1).max(2).optional(),
      limit: z.number().int().min(1).max(8).optional(),
      claim_id: z.string().max(120).optional(),
      record_id: z.string().max(120).optional(),
      use_llm: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const result = await groundClaimWithScholarlySources({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
    });
    res.json(result);
  });

  app.post('/v1/verification/citation', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      url: z.string().url().max(500),
      claim_text: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid http/https url required' });
    res.json(await verifyCitationUrl(parsed.data.url, parsed.data.claim_text));
  });

  app.post('/v1/verification/requests', rbacGuard('operator', 'knowledge:write'), (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(1).max(300),
      content: z.string().max(50000).optional(),
      claims: z.array(z.string().max(2000)).max(50).optional(),
      task_id: z.string().max(120).optional(),
      domain: z.string().max(80).optional(),
      epistemic_class: z.string().max(60).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const body = parsed.data;
    const record = getKnowledgeStore().ingest(
      body.title,
      body.content || '',
      body.claims || [],
      body.task_id,
      req.auth?.actor_id || 'verification-requester',
      body.domain || 'general',
      {
        epistemicClass: (body.epistemic_class as any) || 'UNVERIFIED',
        tenantId: tenantIdOf(req),
      }
    );
    res.json({ verification_id: record.record_id, ...record });
  });

  app.get('/v1/verification/:record_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const record = store.get(req.params.record_id, tenantIdOf(req));
    if (!record) return res.status(404).json({ detail: 'Verification record not found' });
    res.json({ verification_id: record.record_id, ...record, evidence: store.listEvidenceForRecord(record.record_id) });
  });

  app.post('/v1/verification/:record_id/review', rbacGuard('reviewer'), handleRecordVerification);

  app.post('/v1/evidence/:evidence_id/review', rbacGuard('reviewer'), (req: Request, res: Response) => {
    const body = req.body || {};
    const status = String(body.status || VerificationStatus.SUPPORTED).toUpperCase() as VerificationStatus;
    if (!Object.values(VerificationStatus).includes(status)) {
      return res.status(400).json({ detail: 'Invalid verification status' });
    }
    const updated = getKnowledgeStore().reviewEvidence(
      req.params.evidence_id,
      status,
      body.reviewer_node_id || req.auth?.actor_id || 'human-expert-001',
      body.note || '',
      body.source_uri,
      body.source_title
    );
    if (!updated) return res.status(404).json({ detail: 'Evidence record not found' });
    getAuditLog().record(body.reviewer_node_id || 'human-expert-001', 'EVIDENCE_REVIEWED', req.params.evidence_id, `Marked ${status}`);
    res.json(updated);
  });

  app.get('/v1/reproducibility', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getKnowledgeStore().listReproducibility());
  });

  app.get('/v1/reproducibility/:task_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const rec = getKnowledgeStore().getReproducibility(req.params.task_id);
    if (!rec) return res.status(404).json({ detail: 'Reproducibility record not found' });
    res.json(rec);
  });

  // Scoped Memory Intelligence (100% async dual-repo parity)
  app.get('/v1/memory', rbacGuard('readonly'), async (req: Request, res: Response) => {
    res.json(
      await getMemoryManager().listAsync({
        scope: req.query.scope as MemoryScope | undefined,
        owner_id: req.query.owner_id as string | undefined,
        q: req.query.q as string | undefined,
        tenant_id: tenantIdOf(req),
      })
    );
  });

  app.post('/v1/memory', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      scope: z.enum(['task', 'session', 'agent', 'project', 'organizational', 'long_term']),
      owner_id: z.string().min(1).max(100),
      key_name: z.string().min(1).max(140),
      value: z.any(),
      provenance: z.string().max(200).optional(),
      ttl_seconds: z.number().int().positive().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getMemoryManager().putAsync({ ...parsed.data, tenant_id: tenantIdOf(req) }));
  });

  app.delete('/v1/memory/:memory_id', rbacGuard('operator'), async (req: Request, res: Response) => {
    const deleted = await getMemoryManager().deleteAsync(req.params.memory_id, req.auth?.actor_id || 'api');
    if (!deleted) return res.status(404).json({ detail: 'Memory entry not found' });
    res.json({ deleted: true, memory_id: req.params.memory_id });
  });
}
