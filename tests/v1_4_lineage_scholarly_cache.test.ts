import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { getSettings } from '../src/config.js';
import { getDb, resetDbForTests } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetMarketplaceForTests } from '../src/marketplace.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetDistributedForTests } from '../src/distributed.js';
import { resetModelHubForTests } from '../src/modelHub.js';
import { resetAgentRouterForTests } from '../src/agents.js';
import { resetWorkflowEngineForTests } from '../src/workflows.js';
import { resetKnowledgeStoreForTests, getKnowledgeStore } from '../src/knowledge.js';
import { resetEventBusForTests } from '../src/events.js';
import {
  resolveDoiCrossref,
  resolveArxivId,
  searchScholarlyLiterature,
  setScholarlyFetcherForTests,
  setScholarlyBackoffConfigForTests,
  resetScholarlyForTests,
  getScholarlyCacheStats,
} from '../src/scholarly.js';
import { verifyClaimNli, compareAndLinkClaims } from '../src/verification.js';
import { runReverificationSweep } from '../src/reverification.js';

const CROSSREF_DOI = '10.1038/nature12373';
const CROSSREF_WORK = {
  DOI: CROSSREF_DOI,
  title: ['Nanophotonic quantum repeater efficiency in silicon cavities'],
  author: [{ given: 'Elena', family: 'Vance' }],
  abstract:
    '<jats:p>Experimental demonstrations confirm nanophotonic quantum repeater nodes achieve 94 percent entanglement fidelity in silicon cavities at cryogenic temperatures.</jats:p>',
  'container-title': ['Nature Photonics'],
  published: { 'date-parts': [[2025, 4, 10]] },
  URL: `https://doi.org/${CROSSREF_DOI}`,
  'is-referenced-by-count': 84,
  subject: ['Quantum Optics'],
};

const ARXIV_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/1706.03762v7</id>
    <published>2017-06-12T17:57:34Z</published>
    <title>Attention Is All You Need</title>
    <summary>We propose the Transformer architecture based solely on attention mechanisms, dispensing with recurrence and convolutions entirely and enabling parallel sequence modeling.</summary>
    <author><name>Ashish Vaswani</name></author>
    <arxiv:journal_ref>NeurIPS 2017</arxiv:journal_ref>
    <category term="cs.CL" />
  </entry>
</feed>`;

describe('IUIN v1.4: Versioned Knowledge Lineage, Scholarly Caching & Automated Re-Verification', () => {
  beforeEach(() => {
    process.env.IUIN_DB_PATH = ':memory:';
    process.env.NODE_ENV = 'test';
    getSettings().require_api_key = false;
    getSettings().api_key = '';
    resetDbForTests();
    resetRegistriesForTests();
    resetMarketplaceForTests();
    resetDomainRouterForTests();
    resetDistributedForTests();
    resetModelHubForTests();
    resetAgentRouterForTests();
    resetWorkflowEngineForTests();
    resetKnowledgeStoreForTests();
    resetEventBusForTests();
    resetScholarlyForTests();
    setScholarlyBackoffConfigForTests({ baseDelayMs: 5, maxInlineWaitMs: 60, defaultRetries: 2 });
  });

  afterEach(() => {
    resetScholarlyForTests();
  });

  it('Builds versioned SUPERSEDES chains and claim-level SUPPORTS / CONTRADICTS lineage edges with Neo4j & tenant isolation', async () => {
    const app = createApp();
    const store = getKnowledgeStore();

    // 1. Ingest v1 & auto-supersede with v2 via duplicate title
    const v1 = await store.ingestAsync(
      'Solid-State Electrolyte Conductivity',
      'Initial lab results measured 2.4 mS/cm ionic conductivity at room temperature.',
      ['Garnet solid-state electrolytes achieve 2.4 mS/cm ionic conductivity at 25C.'],
      null,
      'node-alpha',
      'materials_science',
      { tenantId: 'tenant-lin' }
    );
    expect(v1.metadata?.version).toBe(1);
    expect(v1.metadata?.is_latest_version).toBe(true);

    const supRes = await request(app)
      .post(`/v1/knowledge/${v1.record_id}/supersede`)
      .set('x-tenant-id', 'tenant-lin')
      .send({
        content: 'Updated annealed garnet measurements reach 4.1 mS/cm ionic conductivity at 25C.',
        claims: ['Annealed garnet solid-state electrolytes achieve 4.1 mS/cm ionic conductivity at 25C.'],
        rationale: 'Re-measured after grain-boundary annealing.',
      });
    expect(supRes.status).toBe(201);
    expect(supRes.body.new_record.metadata.version).toBe(2);
    expect(supRes.body.new_record.metadata.supersedes_record_id).toBe(v1.record_id);
    expect(supRes.body.previous_record.metadata.is_latest_version).toBe(false);
    expect(supRes.body.previous_record.metadata.superseded_by).toBe(supRes.body.new_record.record_id);
    expect(supRes.body.edge?.relation_type).toBe('SUPERSEDES');

    const v2Id = supRes.body.new_record.record_id;

    // 2. NLI verification automatically records SUPPORTS and CONTRADICTS edges
    const supNli = await verifyClaimNli({
      record_id: v2Id,
      claim_id: supRes.body.new_record.evidence_ids[0],
      claim_text: 'Annealed garnet solid-state electrolytes achieve 4.1 mS/cm ionic conductivity at 25C.',
      evidence_text: 'Annealed garnet solid-state electrolytes consistently achieve 4.1 mS/cm ionic conductivity at 25C in impedance tests.',
      source_uri: 'https://nature.com/articles/garnet-4-1',
      tenant_id: 'tenant-lin',
      verify_citation: false,
    });
    expect(supNli.label).toBe('entailed');
    expect(supNli.lineage_edge?.relation_type).toBe('SUPPORTS');

    // Auto-NLI claim comparison between records via API
    const peerContradict = await store.ingestAsync(
      'Garnet Annealing Critique',
      'Room temperature garnet conductivity never reaches 4.1 mS/cm; annealed garnet solid-state electrolytes achieve 1.2 mS/cm.',
      ['Annealed garnet solid-state electrolytes cannot exceed 1.2 mS/cm ionic conductivity at 25C.'],
      null,
      'node-beta',
      'materials_science',
      { tenantId: 'tenant-lin' }
    );

    const autoEdgeRes = await request(app)
      .post('/v1/knowledge/lineage')
      .set('x-tenant-id', 'tenant-lin')
      .send({
        source_record_id: v2Id,
        target_record_id: peerContradict.record_id,
        auto_nli: true,
      });
    expect(autoEdgeRes.status).toBe(201);
    expect(autoEdgeRes.body.lineage_edge?.relation_type).toBe('CONTRADICTS');

    // 3. Record lineage endpoint & chronological version chain
    const linRes = await request(app)
      .get(`/v1/knowledge/${v2Id}/lineage`)
      .set('x-tenant-id', 'tenant-lin');
    expect(linRes.status).toBe(200);
    expect(linRes.body.version).toBe(2);
    expect(linRes.body.is_latest_version).toBe(true);
    expect(linRes.body.version_chain.map((v: any) => v.record_id)).toEqual([v1.record_id, v2Id]);
    expect(linRes.body.summary.supports).toBeGreaterThanOrEqual(1);
    expect(linRes.body.summary.contradicts).toBeGreaterThanOrEqual(1);
    expect(linRes.body.summary.supersedes).toBeGreaterThanOrEqual(1);

    // 4. Cursor pagination & strict tenant isolation on /v1/knowledge/lineage
    const page1 = await request(app)
      .get('/v1/knowledge/lineage?paginated=true&limit=2')
      .set('x-tenant-id', 'tenant-lin');
    expect(page1.status).toBe(200);
    expect(page1.body.items.length).toBe(2);
    expect(page1.body.has_more).toBe(true);
    expect(page1.body.next_cursor).toBeTruthy();

    const page2 = await request(app)
      .get(`/v1/knowledge/lineage?paginated=true&limit=2&cursor=${encodeURIComponent(page1.body.next_cursor)}`)
      .set('x-tenant-id', 'tenant-lin');
    expect(page2.status).toBe(200);
    expect(page2.body.items.length).toBeGreaterThanOrEqual(1);

    const otherTenantLin = await request(app)
      .get(`/v1/knowledge/${v2Id}/lineage`)
      .set('x-tenant-id', 'tenant-other');
    expect(otherTenantLin.status).toBe(404);

    // 5. Knowledge Graph snapshot & Neo4j sync include lineage edges
    const graphRes = await request(app)
      .get('/v1/knowledge/graph')
      .set('x-tenant-id', 'tenant-lin');
    expect(graphRes.status).toBe(200);
    expect(graphRes.body.lineage_edge_count).toBeGreaterThanOrEqual(3);
    const relSet = new Set(graphRes.body.edges.map((e: any) => e.relation));
    expect(relSet.has('SUPPORTS')).toBe(true);
    expect(relSet.has('CONTRADICTS')).toBe(true);
    expect(relSet.has('SUPERSEDES')).toBe(true);

    const neoSyncRes = await request(app)
      .post('/v1/knowledge/neo4j/sync')
      .set('x-tenant-id', 'tenant-lin');
    expect(neoSyncRes.status).toBe(200);
    expect(neoSyncRes.body.lineage_edges_synced).toBeGreaterThanOrEqual(3);
  });

  it('Caches Crossref & arXiv responses with TTL, handles 429 Retry-After & 503 backoff, and falls back to stale cache on failure', async () => {
    let crossrefCalls = 0;
    let arxivCalls = 0;
    let failMode: 'none' | 'retry_then_ok' | 'always_429' = 'none';
    let attemptCounter = 0;

    setScholarlyFetcherForTests(async (url: string) => {
      if (url.includes('api.crossref.org/works/')) {
        crossrefCalls += 1;
        if (failMode === 'always_429') {
          return new Response('Rate Limited', {
            status: 429,
            headers: { 'Retry-After': '0' },
          });
        }
        if (failMode === 'retry_then_ok') {
          attemptCounter += 1;
          if (attemptCounter === 1) {
            return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '0' } });
          }
          if (attemptCounter === 2) {
            return new Response('Service Unavailable', { status: 503 });
          }
        }
        return new Response(JSON.stringify({ status: 'ok', message: CROSSREF_WORK }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('export.arxiv.org/api/query')) {
        arxivCalls += 1;
        return new Response(ARXIV_XML, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    // 1. First Crossref lookup misses cache, second hits SQLite cache without invoking upstream fetcher
    const first = await resolveDoiCrossref(CROSSREF_DOI);
    expect(first.reachable).toBe(true);
    expect(first.cached).toBe(false);
    expect(crossrefCalls).toBe(1);

    const second = await resolveDoiCrossref(CROSSREF_DOI);
    expect(second.reachable).toBe(true);
    expect(second.cached).toBe(true);
    expect(second.stale_fallback).toBe(false);
    expect(crossrefCalls).toBe(1);

    // 2. arXiv search caching
    const s1 = await searchScholarlyLiterature('transformer attention', { providers: ['arxiv'], limit: 2 });
    const s2 = await searchScholarlyLiterature('transformer attention', { providers: ['arxiv'], limit: 2 });
    expect(s1.length).toBe(1);
    expect(s1[0].cached).toBe(false);
    expect(s2[0].cached).toBe(true);
    expect(arxivCalls).toBe(1);

    // 3. Bypass cache + HTTP 429 Retry-After + 503 exponential backoff recovery
    failMode = 'retry_then_ok';
    attemptCounter = 0;
    const retried = await resolveDoiCrossref(CROSSREF_DOI, { bypass_cache: true, max_retries: 2 });
    expect(retried.reachable).toBe(true);
    expect(retried.cached).toBe(false);
    expect(attemptCounter).toBe(3);

    // 4. Stale-while-error fallback when cached entry expires and upstream returns 429 persistently
    getDb()
      .prepare('UPDATE scholarly_cache SET expires_at = ? WHERE cache_key = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), `crossref:resolve:${CROSSREF_DOI}`);

    failMode = 'always_429';
    const staleFallback = await resolveDoiCrossref(CROSSREF_DOI, { max_retries: 1 });
    expect(staleFallback.reachable).toBe(true);
    expect(staleFallback.cached).toBe(true);
    expect(staleFallback.stale_fallback).toBe(true);
    expect(staleFallback.title).toContain('Nanophotonic quantum repeater');

    const stats = getScholarlyCacheStats();
    expect(stats.stats.cache_hits).toBeGreaterThanOrEqual(2);
    expect(stats.stats.stale_fallbacks).toBeGreaterThanOrEqual(1);
    expect(stats.stats.rate_limit_backoffs).toBeGreaterThanOrEqual(2);
    expect(stats.cache.total_entries).toBeGreaterThanOrEqual(2);

    // 5. Cache stats & clear HTTP endpoints
    const app = createApp();
    const cacheGet = await request(app).get('/v1/verification/scholarly/cache');
    expect(cacheGet.status).toBe(200);
    expect(cacheGet.body.cache.by_provider.crossref.entries).toBeGreaterThanOrEqual(1);

    const cacheDel = await request(app).delete('/v1/verification/scholarly/cache?provider=arxiv');
    expect(cacheDel.status).toBe(200);
    expect(cacheDel.body.cleared).toBe(true);
    expect(cacheDel.body.deleted).toBeGreaterThanOrEqual(1);

    // Unused helper sanity check
    const arx = await resolveArxivId('1706.03762');
    expect(arx.reachable).toBe(true);
  });

  it('Runs automated re-verification scheduler sweeps (dry-run & live), updates contested/supported statuses, and reports /health phase', async () => {
    setScholarlyFetcherForTests(async (url: string) => {
      if (url.includes('api.crossref.org/works/')) {
        return new Response(JSON.stringify({ status: 'ok', message: CROSSREF_WORK }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const app = createApp();
    const store = getKnowledgeStore();

    // Record A: UNVERIFIED claim grounded by Crossref DOI (should be promoted to SUPPORTED)
    const recSupported = await store.ingestAsync(
      'Quantum Repeater Fidelity',
      'Nanophotonic quantum repeater nodes achieve 94 percent entanglement fidelity in silicon cavities.',
      ['Nanophotonic quantum repeater nodes achieve 94 percent entanglement fidelity in silicon cavities.'],
      null,
      'node-q',
      'quantum_optics',
      {
        tenantId: 'tenant-rev',
        sourceUri: `https://doi.org/${CROSSREF_DOI}`,
      }
    );

    // Record B: Claim contradicted by Crossref DOI evidence (claims 40 percent & unsupported vs 94 percent)
    const recContradicted = await store.ingestAsync(
      'Quantum Repeater Contradicted Claim',
      'Nanophotonic quantum repeater nodes achieve 40 percent entanglement fidelity in silicon cavities.',
      ['Nanophotonic quantum repeater nodes achieve 40 percent entanglement fidelity in silicon cavities.'],
      null,
      'node-q',
      'quantum_optics',
      {
        tenantId: 'tenant-rev',
        sourceUri: `https://doi.org/${CROSSREF_DOI}`,
      }
    );

    // 1. Configure policy via PUT /v1/verification/reverify/policies
    const putPol = await request(app)
      .put('/v1/verification/reverify/policies')
      .set('x-tenant-id', 'tenant-rev')
      .send({
        stale_after_hours: 24,
        reverify_interval_minutes: 30,
        max_records_per_run: 20,
        auto_reverify_enabled: true,
        ground_scholarly: true,
      });
    expect(putPol.status).toBe(200);
    expect(putPol.body.stale_after_hours).toBe(24);
    expect(putPol.body.reverify_interval_minutes).toBe(30);

    // 2. Dry-run sweep inspects candidates without mutating records
    const dryRes = await request(app)
      .post('/v1/verification/reverify/sweep')
      .set('x-tenant-id', 'tenant-rev')
      .send({ dry_run: true, stale_after_hours: 0 });
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.dry_run).toBe(true);
    expect(dryRes.body.checked_count).toBe(2);
    expect(dryRes.body.updated_count).toBe(0);
    expect(store.get(recSupported.record_id, 'tenant-rev')?.verification_status).toBe('UNVERIFIED');

    // 3. Live sweep promotes supported record and flags contradicted record + emits lineage edges
    const liveRes = await request(app)
      .post('/v1/verification/reverify/sweep')
      .set('x-tenant-id', 'tenant-rev')
      .send({ dry_run: false, stale_after_hours: 0 });
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.checked_count).toBe(2);
    expect(liveRes.body.updated_count).toBe(2);
    expect(liveRes.body.contradicted_count).toBe(1);
    expect(liveRes.body.edges_created).toBeGreaterThanOrEqual(2);

    const updatedSup = store.get(recSupported.record_id, 'tenant-rev')!;
    const updatedCon = store.get(recContradicted.record_id, 'tenant-rev')!;
    expect(updatedSup.verification_status).toBe('SUPPORTED');
    expect(updatedSup.metadata?.reverification_count).toBe(1);
    expect(updatedCon.verification_status).toBe('CONTRADICTED');

    const supLineage = store.getKnowledgeLineage(recSupported.record_id, 'tenant-rev');
    const conLineage = store.getKnowledgeLineage(recContradicted.record_id, 'tenant-rev');
    expect(supLineage?.summary.supports).toBeGreaterThanOrEqual(1);
    expect(conLineage?.summary.contradicts).toBeGreaterThanOrEqual(1);

    // 4. Verify run history & direct compareAndLinkClaims helper + /health phase flag
    const runsRes = await request(app)
      .get('/v1/verification/reverify/runs')
      .set('x-tenant-id', 'tenant-rev');
    expect(runsRes.status).toBe(200);
    expect(runsRes.body.runs.length).toBeGreaterThanOrEqual(2);

    const directSweep = await runReverificationSweep({ tenant_id: 'tenant-rev', dry_run: true, stale_after_hours: 0 });
    expect(directSweep.checked_count).toBe(2);

    const cmp = await compareAndLinkClaims({
      source_record_id: recSupported.record_id,
      target_record_id: recContradicted.record_id,
      tenant_id: 'tenant-rev',
    });
    expect(cmp.verification.label).toBe('contradicted');

    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.phases_active).toContain('v1.4-knowledge-lineage-scholarly-cache');
  });
});
