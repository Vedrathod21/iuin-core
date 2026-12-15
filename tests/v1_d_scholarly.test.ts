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
import { resetKnowledgeStoreForTests } from '../src/knowledge.js';
import { resetEventBusForTests } from '../src/events.js';
import {
  extractDoi,
  extractArxivId,
  detectScholarlySource,
  stripXmlAndJats,
  parseCrossrefWork,
  parseArxivAtomFeed,
  resolveDoiCrossref,
  resolveArxivId,
  searchScholarlyLiterature,
  setScholarlyFetcherForTests,
} from '../src/scholarly.js';
import { verifyClaimNli, listNliVerifications, groundClaimWithScholarlySources } from '../src/verification.js';

const SAMPLE_CROSSREF_WORK = {
  DOI: '10.1038/nature12373',
  title: ['Nanophotonic quantum repeater efficiency in solid-state silicon cavities'],
  author: [
    { given: 'Elena', family: 'Vance' },
    { given: 'Marcus', family: 'Chen' },
  ],
  abstract:
    '<jats:p>Experimental demonstrations confirm nanophotonic quantum repeater nodes achieve 94 percent entanglement fidelity in silicon cavities at cryogenic temperatures.</jats:p>',
  'container-title': ['Nature Photonics'],
  published: { 'date-parts': [[2024, 5, 14]] },
  URL: 'https://doi.org/10.1038/nature12373',
  'is-referenced-by-count': 128,
  subject: ['Quantum Optics', 'Photonics'],
};

const SAMPLE_ARXIV_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/1706.03762v7</id>
    <published>2017-06-12T17:57:34Z</published>
    <title>Attention Is All You Need</title>
    <summary>We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely and enabling parallel sequence modeling.</summary>
    <author><name>Ashish Vaswani</name></author>
    <author><name>Noam Shazeer</name></author>
    <arxiv:journal_ref>NeurIPS 2017</arxiv:journal_ref>
    <category term="cs.CL" />
    <category term="cs.LG" />
  </entry>
</feed>`;

describe('IUIN v1.0-D: Scholarly & DOI Grounding Connectors (Crossref / arXiv)', () => {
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

    setScholarlyFetcherForTests(async (url: string) => {
      if (url.includes('api.crossref.org/works/10.1038%2Fnature12373')) {
        return new Response(JSON.stringify({ status: 'ok', message: SAMPLE_CROSSREF_WORK }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('api.crossref.org/works?query=')) {
        return new Response(JSON.stringify({ status: 'ok', message: { items: [SAMPLE_CROSSREF_WORK] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('api.crossref.org/works/')) {
        return new Response(JSON.stringify({ status: 'error' }), { status: 404 });
      }
      if (url.includes('export.arxiv.org/api/query')) {
        if (url.includes('9999.99999')) {
          return new Response('<feed xmlns="http://www.w3.org/2005/Atom"></feed>', {
            status: 200,
            headers: { 'Content-Type': 'application/atom+xml' },
          });
        }
        return new Response(SAMPLE_ARXIV_ATOM, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });
  });

  afterEach(() => {
    setScholarlyFetcherForTests(null);
  });

  it('Extracts DOIs, arXiv IDs, strips JATS XML, and parses Crossref/arXiv payloads', () => {
    expect(extractDoi('https://doi.org/10.1038/nature12373')).toBe('10.1038/nature12373');
    expect(extractDoi('doi:10.1109/5.771073.')).toBe('10.1109/5.771073');
    expect(extractDoi('not-a-doi')).toBeNull();

    expect(extractArxivId('https://arxiv.org/abs/1706.03762v7')).toBe('1706.03762v7');
    expect(extractArxivId('arXiv:2401.12345')).toBe('2401.12345');
    expect(extractArxivId('1706.03762')).toBe('1706.03762');
    expect(extractArxivId('hello world')).toBeNull();

    expect(detectScholarlySource('https://dx.doi.org/10.1038/nature12373')).toEqual({
      provider: 'crossref',
      identifier: '10.1038/nature12373',
    });
    expect(detectScholarlySource('https://arxiv.org/pdf/1706.03762.pdf')).toEqual({
      provider: 'arxiv',
      identifier: '1706.03762',
    });

    expect(stripXmlAndJats('<jats:p>Hello &amp; <jats:italic>world</jats:italic></jats:p>')).toBe('Hello & world');

    const crossrefRef = parseCrossrefWork(SAMPLE_CROSSREF_WORK, 200);
    expect(crossrefRef.provider).toBe('crossref');
    expect(crossrefRef.doi).toBe('10.1038/nature12373');
    expect(crossrefRef.authors).toEqual(['Elena Vance', 'Marcus Chen']);
    expect(crossrefRef.abstract).toContain('94 percent entanglement fidelity');
    expect(crossrefRef.citation_count).toBe(128);

    const arxivRefs = parseArxivAtomFeed(SAMPLE_ARXIV_ATOM, 200);
    expect(arxivRefs).toHaveLength(1);
    expect(arxivRefs[0].provider).toBe('arxiv');
    expect(arxivRefs[0].arxiv_id).toBe('1706.03762v7');
    expect(arxivRefs[0].title).toBe('Attention Is All You Need');
    expect(arxivRefs[0].categories).toEqual(['cs.CL', 'cs.LG']);
  });

  it('Resolves DOI and arXiv metadata and handles 404 / empty feeds gracefully', async () => {
    const doiRef = await resolveDoiCrossref('https://doi.org/10.1038/nature12373');
    expect(doiRef.reachable).toBe(true);
    expect(doiRef.venue).toBe('Nature Photonics');

    const missingDoi = await resolveDoiCrossref('10.9999/does-not-exist');
    expect(missingDoi.reachable).toBe(false);
    expect(missingDoi.status_code).toBe(404);

    const arxivRef = await resolveArxivId('1706.03762');
    expect(arxivRef.reachable).toBe(true);
    expect(arxivRef.authors).toContain('Ashish Vaswani');

    const missingArxiv = await resolveArxivId('9999.99999');
    expect(missingArxiv.reachable).toBe(false);
    expect(missingArxiv.error).toContain('No arXiv entry');

    const searchHits = await searchScholarlyLiterature('quantum repeater transformer', { limit: 4 });
    expect(searchHits.length).toBe(2);
    expect(searchHits.map((r) => r.provider).sort()).toEqual(['arxiv', 'crossref']);
  });

  it('Auto-grounds verifyClaimNli from DOI/arXiv and persists scholarly_json in SQLite', async () => {
    const verdict = await verifyClaimNli({
      claim_text:
        'Nanophotonic quantum repeater nodes achieve 94 percent entanglement fidelity in silicon cavities.',
      source_uri: 'https://doi.org/10.1038/nature12373',
      tenant_id: 'tenant-scholar',
    });

    expect(verdict.label).toBe('entailed');
    expect(verdict.scholarly_grounding).toBeDefined();
    expect(verdict.scholarly_grounding?.provider).toBe('crossref');
    expect(verdict.scholarly_grounding?.doi).toBe('10.1038/nature12373');
    expect(verdict.citation_quality).toBeDefined();
    expect(verdict.citation_quality!.domain_authority).toBeGreaterThanOrEqual(0.9);
    expect(verdict.citation_quality!.overall_score).toBeGreaterThan(0.75);

    const rows = getDb()
      .prepare('SELECT scholarly_json FROM nli_verifications WHERE verification_id = ?')
      .get(verdict.verification_id) as { scholarly_json: string | null } | undefined;
    expect(rows?.scholarly_json).toBeTruthy();
    const parsedCol = JSON.parse(rows!.scholarly_json!);
    expect(parsedCol.doi).toBe('10.1038/nature12373');

    const listed = listNliVerifications({ tenant_id: 'tenant-scholar' });
    expect(listed.length).toBeGreaterThanOrEqual(1);
    expect(listed[0].scholarly_grounding?.doi).toBe('10.1038/nature12373');

    const grounded = await groundClaimWithScholarlySources({
      claim_text: 'Transformer architecture enables parallel sequence modeling using attention mechanisms without recurrence.',
      arxiv_ids: ['1706.03762'],
      dois: ['10.1038/nature12373'],
      tenant_id: 'tenant-scholar',
    });
    expect(grounded.scholarly_references.length).toBe(2);
    expect(grounded.multi_nli).not.toBeNull();
    expect(grounded.multi_nli?.source_verdicts.length).toBe(2);
  });

  it('Exposes Scholarly Search, Resolve, and NLI Grounding HTTP endpoints with SSRF safety', async () => {
    const app = createApp();

    const searchRes = await request(app).get('/v1/verification/scholarly/search?q=transformer&providers=crossref,arxiv&limit=4');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.count).toBe(2);

    const resolveRes = await request(app)
      .post('/v1/verification/scholarly/resolve')
      .send({ identifier: '1706.03762' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.provider).toBe('arxiv');
    expect(resolveRes.body.title).toBe('Attention Is All You Need');

    const badResolve = await request(app)
      .post('/v1/verification/scholarly/resolve')
      .send({ identifier: 'not-valid-scholarly-id' });
    expect(badResolve.status).toBe(400);

    const groundRes = await request(app)
      .post('/v1/verification/nli/ground')
      .send({
        claim_text: 'Transformer models rely solely on attention mechanisms for parallel sequence modeling.',
        arxiv_ids: ['1706.03762'],
      });
    expect(groundRes.status).toBe(200);
    expect(groundRes.body.multi_nli.consensus_label).toBe('entailed');
    expect(groundRes.body.scholarly_references[0].arxiv_id).toBe('1706.03762v7');

    const nliDoiRes = await request(app)
      .post('/v1/verification/nli')
      .send({
        claim_text: 'Nanophotonic quantum repeater nodes achieve 94 percent entanglement fidelity in silicon cavities.',
        doi: '10.1038/nature12373',
      });
    expect(nliDoiRes.status).toBe(200);
    expect(nliDoiRes.body.scholarly_grounding.doi).toBe('10.1038/nature12373');

    // SSRF guard must still block private/metadata IPs
    const ssrfRes = await request(app)
      .post('/v1/verification/citation')
      .send({ url: 'http://169.254.169.254/latest/meta-data/' });
    expect(ssrfRes.status).toBe(200);
    expect(ssrfRes.body.reachable).toBe(false);
    expect(String(ssrfRes.body.error || '').toLowerCase()).toContain('blocked');

    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.phases_active).toContain('v1.0-d-scholarly-grounding-e2e');
  });
});
