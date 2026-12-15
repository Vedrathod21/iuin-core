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
} from '../verification.js';
import {
  resolveScholarlyReference,
  searchScholarlyLiterature,
  ScholarlyProvider,
} from '../scholarly.js';
import { VerificationStatus } from '../types.js';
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
          embeddingProvider: body.embedding_provider,
          tenantId: tenantIdOf(req),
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

  app.get('/v1/knowledge', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const tenantId = tenantIdOf(req);
    const domain = req.query.domain as string | undefined;
    const q = req.query.q as string | undefined;
    const items = q ? store.search(q, tenantId, domain) : store.list(domain, tenantId);
    res.json(applyPaginationResponse(res, req, items, 50, (r) => r.created_at, (r) => r.record_id));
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
    const results = await searchScholarlyLiterature(q, {
      providers: providers.length > 0 ? providers : ['crossref', 'arxiv'],
      limit,
    });
    res.json({ query: q, providers: providers.length > 0 ? providers : ['crossref', 'arxiv'], count: results.length, results });
  });

  app.post('/v1/verification/scholarly/resolve', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      identifier: z.string().min(3).max(500),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid DOI, arXiv ID, or scholarly URL is required' });
    const resolved = await resolveScholarlyReference(parsed.data.identifier);
    if (!resolved) {
      return res.status(400).json({ detail: 'Could not recognize identifier as a Crossref DOI or arXiv ID' });
    }
    res.json(resolved);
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
