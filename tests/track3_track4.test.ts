import http from 'http';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetDbForTests } from '../src/storage.js';
import { resetKnowledgeStoreForTests } from '../src/knowledge.js';
import { resetEmbeddingCountersForTests } from '../src/embeddings.js';

describe('Track 3 & Track 4: Neural RAG, Neo4j, NLI, S3, OTel & Prometheus', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv };
    process.env.IUIN_DB_PATH = ':memory:';
    process.env.MOCK_MODE = 'true';
    process.env.REQUIRE_API_KEY = 'false';
    process.env.NODE_ENV = 'test';
    delete process.env.S3_BUCKET;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    delete process.env.S3_ENDPOINT;
    delete process.env.NEO4J_URI;
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    delete process.env.EMBEDDING_BASE_URL;
    delete process.env.OLLAMA_BASE_URL;
    resetDbForTests();
    resetKnowledgeStoreForTests();
    resetEmbeddingCountersForTests();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    resetDbForTests();
  });

  it('generates 128-d normalized embeddings locally and projects OpenAI-compatible vectors cleanly', async () => {
    const app = createApp();

    // 1. Local hash embedding
    const localRes = await request(app)
      .post('/v1/embeddings')
      .send({ text: 'Photonic interconnects reduce thermal dissipation in edge clusters', provider: 'local_hash' });
    expect(localRes.status).toBe(200);
    expect(localRes.body.provider).toBe('local_hash');
    expect(localRes.body.vector.length).toBe(128);

    // 2. Mock OpenAI-compatible 768-d embedding endpoint (verifying projection -> 128-d)
    const mockOpenAi = http.createServer((req, res) => {
      if (req.url === '/v1/embeddings' && req.method === 'POST') {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            data: [{ embedding: Array.from({ length: 768 }, (_, i) => Math.sin(i + 1)) }],
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => mockOpenAi.listen(0, '127.0.0.1', resolve));
    const port = (mockOpenAi.address() as { port: number }).port;

    try {
      // Allow localhost mock endpoint for custom test sidecar
      process.env.ALLOW_LOCAL_EMBEDDING_URL = 'true';
      const oaRes = await request(app)
        .post('/v1/embeddings')
        .send({
          text: 'Distributed consensus with pgvector cosine ranking',
          provider: 'openai_compatible',
          base_url: `http://127.0.0.1:${port}/v1`,
          model: 'text-embedding-3-small',
          allow_fallback: false,
        });
      expect(oaRes.status).toBe(200);
      expect(oaRes.body.provider).toBe('openai_compatible');
      expect(oaRes.body.raw_dimensions).toBe(768);
      expect(oaRes.body.normalized_dimensions).toBe(128);
      expect(oaRes.body.fallback_used).toBe(false);

      // Verify document ingestion & semantic RAG search work end-to-end
      const ingest = await request(app).post('/v1/knowledge/ingest-document').send({
        title: 'Thermal FPGA Architecture',
        text: 'FPGA environmental telemetry lowers standby power consumption below 120 milliwatts using clock gating.',
        domain: 'electrical_engineering',
      });
      expect(ingest.status).toBe(200);
      expect(ingest.body.chunks_created).toBeGreaterThanOrEqual(1);

      const search = await request(app).get('/v1/knowledge/semantic?q=FPGA+telemetry+power&top_k=3');
      expect(search.status).toBe(200);
      expect(Array.isArray(search.body)).toBe(true);
      expect(search.body.length).toBeGreaterThanOrEqual(1);
    } finally {
      await new Promise<void>((resolve) => mockOpenAi.close(() => resolve()));
    }
  });

  it('syncs Neo4j knowledge graph gracefully with fallback when unconfigured or unreachable', async () => {
    const app = createApp();
    await request(app).post('/v1/knowledge').send({
      title: 'Edge Telemetry Spec',
      content: 'Low-voltage sensors monitor particulate air quality.',
      claims: ['Sensors sample at 1Hz'],
      domain: 'iot',
    });

    const unconfSync = await request(app).post('/v1/knowledge/neo4j/sync');
    expect(unconfSync.status).toBe(200);
    expect(unconfSync.body.synced).toBe(false);
    expect(unconfSync.body.mode).toBe('local_snapshot_fallback');

    process.env.NEO4J_URI = 'bolt://127.0.0.1:59998';
    const graphRes = await request(app).get('/v1/knowledge/neo4j/graph');
    expect(graphRes.status).toBe(200);
    expect(graphRes.body.source).toBe('local_snapshot_fallback');
    expect(graphRes.body.nodes.length).toBeGreaterThanOrEqual(1);
  });

  it('classifies NLI entailment vs contradiction, blocks SSRF citation URLs, and persists NLI records', async () => {
    const app = createApp();

    const entailed = await request(app).post('/v1/verification/nli').send({
      claim_text: 'Commercial kitchen ventilation requires balanced makeup air units',
      evidence_text: 'ASHRAE standards confirm commercial kitchen ventilation requires balanced makeup air units for negative pressure control.',
    });
    expect(entailed.status).toBe(200);
    expect(entailed.body.label).toBe('entailed');
    expect(entailed.body.confidence).toBeGreaterThan(0.5);

    const contradicted = await request(app).post('/v1/verification/nli').send({
      claim_text: 'Lithium storage cells must always exceed 80 volts',
      evidence_text: 'Safety policy states lithium storage cells must never exceed 48 volts indoors.',
    });
    expect(contradicted.status).toBe(200);
    expect(contradicted.body.label).toBe('contradicted');

    // SSRF-guarded citation verification blocks loopback/metadata targets
    const ssrfCit = await request(app).post('/v1/verification/citation').send({
      url: 'http://127.0.0.1:3000/health',
      claim_text: 'System is healthy',
    });
    expect(ssrfCit.status).toBe(200);
    expect(ssrfCit.body.reachable).toBe(false);
    expect(String(ssrfCit.body.error || '').toLowerCase()).toContain('blocked');

    const history = await request(app).get('/v1/verification/nli');
    expect(history.status).toBe(200);
    expect(history.body.length).toBeGreaterThanOrEqual(2);
  });

  it('persists artifacts via real AWS SigV4 S3 requests and supports local fallback + task exports', async () => {
    const storedObjects = new Map<string, { body: Buffer; auth: string; contentSha: string }>();
    const mockS3 = http.createServer((req, res) => {
      const key = req.url || '/';
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.from(c)));
        req.on('end', () => {
          storedObjects.set(key, {
            body: Buffer.concat(chunks),
            auth: String(req.headers.authorization || ''),
            contentSha: String(req.headers['x-amz-content-sha256'] || ''),
          });
          res.setHeader('ETag', '"mock-etag-001"');
          res.statusCode = 200;
          res.end();
        });
        return;
      }
      if (req.method === 'GET') {
        const obj = storedObjects.get(key);
        if (!obj) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.statusCode = 200;
        res.end(obj.body);
        return;
      }
      res.statusCode = 405;
      res.end();
    });

    await new Promise<void>((resolve) => mockS3.listen(0, '127.0.0.1', resolve));
    const s3Port = (mockS3.address() as { port: number }).port;

    try {
      process.env.S3_BUCKET = 'iuin-artifacts-test';
      process.env.S3_REGION = 'us-east-1';
      process.env.S3_ACCESS_KEY_ID = 'test-access-key';
      process.env.S3_SECRET_ACCESS_KEY = 'test-secret-key';
      process.env.S3_ENDPOINT = `http://127.0.0.1:${s3Port}`;
      process.env.S3_FORCE_PATH_STYLE = 'true';

      const app = createApp();

      // Upload custom artifact to S3 mock
      const payloadText = 'IUIN Verified Engineering Artifact';
      const upload = await request(app).post('/v1/artifacts').send({
        filename: 'spec-summary.txt',
        kind: 'spec',
        content_type: 'text/plain',
        content_base64: Buffer.from(payloadText).toString('base64'),
      });
      expect(upload.status).toBe(201);
      expect(upload.body.storage_backend).toBe('s3');
      expect(upload.body.s3_bucket).toBe('iuin-artifacts-test');

      // Verify genuine AWS SigV4 headers reached S3 server
      const storedKey = Array.from(storedObjects.keys())[0];
      const captured = storedObjects.get(storedKey)!;
      expect(captured.auth).toContain('AWS4-HMAC-SHA256 Credential=test-access-key/');
      expect(captured.auth).toContain('SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date');
      expect(captured.contentSha.length).toBe(64);

      // Download back through API
      const dl = await request(app).get(`/v1/artifacts/${upload.body.artifact_id}/download`);
      expect(dl.status).toBe(200);
      expect(dl.text).toBe(payloadText);

      // Task export PDF with ?persist=true
      const taskRes = await request(app).post('/v1/tasks').send({
        title: 'S3 Export Test',
        question: 'Validate artifact export persistence',
        execution_mode: 'mock',
        enable_uamie: false,
      });
      expect(taskRes.status).toBe(200);
      const taskId = taskRes.body.task_id;

      const pdfRes = await request(app).get(`/v1/tasks/${taskId}/export/pdf?persist=true`);
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers['x-artifact-id']).toBeTruthy();
      expect(pdfRes.headers['x-artifact-backend']).toBe('s3');
    } finally {
      await new Promise<void>((resolve) => mockS3.close(() => resolve()));
    }
  });

  it('exposes Prometheus /metrics and exports W3C traceparent spans via OTLP HTTP/JSON', async () => {
    const receivedOtlp: any[] = [];
    const mockOtel = http.createServer((req, res) => {
      if (req.url === '/v1/traces' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.from(c)));
        req.on('end', () => {
          receivedOtlp.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          res.statusCode = 200;
          res.end('{"partialSuccess":{}}');
        });
        return;
      }
      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => mockOtel.listen(0, '127.0.0.1', resolve));
    const otelPort = (mockOtel.address() as { port: number }).port;

    try {
      process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${otelPort}`;
      process.env.OTEL_SERVICE_NAME = 'iuin-core-test';

      const app = createApp();
      const traceId = '0123456789abcdef0123456789abcdef';
      const parentSpan = '1111222233334444';

      const healthRes = await request(app)
        .get('/health')
        .set('traceparent', `00-${traceId}-${parentSpan}-01`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));

      const flushRes = await request(app).post('/v1/otel/flush');
      expect(flushRes.status).toBe(200);
      expect(flushRes.body.exported).toBeGreaterThanOrEqual(1);
      expect(receivedOtlp.length).toBeGreaterThanOrEqual(1);
      expect(receivedOtlp[0].resourceSpans[0].scopeSpans[0].spans[0].traceId).toBe(traceId);

      const promRes = await request(app).get('/metrics');
      expect(promRes.status).toBe(200);
      expect(promRes.headers['content-type']).toContain('text/plain');
      expect(promRes.text).toContain('iuin_http_requests_total');
      expect(promRes.text).toContain('iuin_http_request_duration_ms_bucket');
      expect(promRes.text).toContain('iuin_embeddings_total');
      expect(promRes.text).toContain('iuin_nli_verifications_total');
    } finally {
      await new Promise<void>((resolve) => mockOtel.close(() => resolve()));
    }
  });

  it('ships valid Grafana dashboard JSON, Helm manifests, and GitHub Actions CI workflow', () => {
    const dashboardPath = path.resolve(process.cwd(), 'ops/grafana/iuin-core-dashboard.json');
    const helmChartPath = path.resolve(process.cwd(), 'ops/helm/iuin-core/Chart.yaml');
    const ciPath = path.resolve(process.cwd(), '.github/workflows/ci.yml');

    expect(fs.existsSync(dashboardPath)).toBe(true);
    expect(fs.existsSync(helmChartPath)).toBe(true);
    expect(fs.existsSync(ciPath)).toBe(true);

    const parsedDash = JSON.parse(fs.readFileSync(dashboardPath, 'utf8'));
    expect(parsedDash.panels.length).toBeGreaterThanOrEqual(6);
  });

  it('exports resetPostgresForTests and upgrades 002 PostgreSQL tables before indexing in 007_v1_hardening.sql', async () => {
    const pgMod = await import('../src/postgresStorage.js');
    expect(typeof pgMod.resetPostgresForTests).toBe('function');
    await expect(pgMod.resetPostgresForTests()).resolves.toBeUndefined();

    const mig007 = fs.readFileSync(
      path.resolve(process.cwd(), 'database/migrations/007_v1_hardening.sql'),
      'utf8'
    );
    const alterMktIdx = mig007.indexOf('ALTER TABLE marketplace_listings');
    const idxMktIdx = mig007.indexOf('idx_pg_marketplace_type_status');
    expect(alterMktIdx).toBeGreaterThan(-1);
    expect(idxMktIdx).toBeGreaterThan(alterMktIdx);

    const alterMemIdx = mig007.indexOf('ALTER TABLE memory_entries');
    const idxMemIdx = mig007.indexOf('idx_pg_memory_scope_owner');
    expect(alterMemIdx).toBeGreaterThan(-1);
    expect(idxMemIdx).toBeGreaterThan(alterMemIdx);
  });
});
