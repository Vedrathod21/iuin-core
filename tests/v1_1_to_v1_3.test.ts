import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDbForTests, getDb } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetMarketplaceForTests } from '../src/marketplace.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetModelHubForTests } from '../src/modelHub.js';
import { resetAgentRouterForTests } from '../src/agents.js';
import { resetWorkflowEngineForTests } from '../src/workflows.js';
import { resetKnowledgeStoreForTests, sanitizeFts5Query, getKnowledgeStore } from '../src/knowledge.js';
import { resetDistributedForTests, getWorkerPool } from '../src/distributed.js';
import { resetEventBusForTests } from '../src/events.js';
import { getSettings } from '../src/config.js';
import { issueApiKey, listApiKeys } from '../src/security.js';
import { resetLoginRateLimitForTests } from '../src/auth.js';
import { resetSandboxRunnerCircuitForTests, getPluginSandbox, validatePluginSource } from '../src/sandbox.js';
import { createSandboxRunnerApp } from '../sandbox-runner/server.js';
import { putArtifact, downloadArtifactBuffer } from '../src/s3.js';

const ADD_WASM_BASE64 = 'AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=';

describe('IUIN Core v1.1–v1.3 Hardening, Hybrid RAG, Cross-Critique & Sandbox Sidecar', () => {
  let tempArtifactDir: string | null = null;
  const openServers: http.Server[] = [];

  beforeEach(() => {
    process.env.IUIN_DB_PATH = ':memory:';
    process.env.NODE_ENV = 'test';
    getSettings().require_api_key = false;
    getSettings().api_key = '';
    delete process.env.CORS_STRICT;
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.SANDBOX_RUNNER_URL;
    delete process.env.SANDBOX_RUNNER_TOKEN;
    delete process.env.SANDBOX_SIDECAR_FALLBACK;
    delete process.env.CLUSTER_STRICT_READINESS;
    delete process.env.DATABASE_URL;
    delete process.env.IUIN_ARTIFACTS_DIR;
    resetDbForTests();
    resetRegistriesForTests();
    resetModelHubForTests();
    resetAgentRouterForTests();
    resetWorkflowEngineForTests();
    resetKnowledgeStoreForTests();
    resetMarketplaceForTests();
    resetDomainRouterForTests();
    resetDistributedForTests();
    resetEventBusForTests();
    resetLoginRateLimitForTests();
    resetSandboxRunnerCircuitForTests();
  });

  afterEach(async () => {
    delete process.env.CORS_STRICT;
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.SANDBOX_RUNNER_URL;
    delete process.env.SANDBOX_RUNNER_TOKEN;
    delete process.env.SANDBOX_SIDECAR_FALLBACK;
    delete process.env.CLUSTER_STRICT_READINESS;
    delete process.env.DATABASE_URL;
    delete process.env.IUIN_ARTIFACTS_DIR;
    resetSandboxRunnerCircuitForTests();
    resetLoginRateLimitForTests();
    while (openServers.length > 0) {
      const srv = openServers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    if (tempArtifactDir && fs.existsSync(tempArtifactDir)) {
      fs.rmSync(tempArtifactDir, { recursive: true, force: true });
      tempArtifactDir = null;
    }
  });

  // ---------------- v1.1-A: Security & Structural Hardening ----------------

  it('v1.1-A: Enforces API key scopes, expiration, last_used_at, strict CORS, and 400 on malformed JSON', async () => {
    getSettings().require_api_key = true;
    process.env.CORS_STRICT = 'true';
    process.env.ALLOWED_ORIGINS = 'https://trusted.example.com';

    const scopedKey = issueApiKey('operator', 'tasks-only', 'tenant-alpha', {
      scopes: ['tasks:write', 'tasks:read'],
      expires_in_days: 7,
    });
    const expiredKey = issueApiKey('admin', 'already-expired', 'tenant-alpha', {
      scopes: ['*'],
      expires_in_days: 1,
    });
    getDb()
      .prepare('UPDATE api_keys SET expires_at = ? WHERE key_id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), expiredKey.key_id);

    const app = createApp();

    // Strict CORS rejects untrusted Origin
    const badCors = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');
    expect(badCors.status).toBe(403);

    const okCors = await request(app)
      .get('/health')
      .set('Origin', 'https://trusted.example.com');
    expect(okCors.status).toBe(200);
    expect(okCors.headers['access-control-allow-origin']).toBe('https://trusted.example.com');

    // Malformed JSON -> 400
    const badJson = await request(app)
      .post('/v1/knowledge')
      .set('x-api-key', scopedKey.raw_key)
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(badJson.status).toBe(400);

    // Expired API key -> 401
    const expRes = await request(app).get('/v1/tasks').set('x-api-key', expiredKey.raw_key);
    expect(expRes.status).toBe(401);
    expect(expRes.body.detail).toContain('expired');

    // Scoped key blocked from knowledge:write -> 403
    const forbiddenRes = await request(app)
      .post('/v1/knowledge')
      .set('x-api-key', scopedKey.raw_key)
      .send({ title: 'Should Be Blocked', content: 'Missing knowledge:write scope' });
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.detail).toContain('knowledge:write');

    // Scoped key allowed on tasks:read -> 200 and updates last_used_at
    const okRes = await request(app).get('/v1/tasks').set('x-api-key', scopedKey.raw_key);
    expect(okRes.status).toBe(200);
    const keyMeta = listApiKeys('tenant-alpha').find((k) => k.key_id === scopedKey.key_id);
    expect(keyMeta?.last_used_at).toBeTruthy();
    expect(keyMeta?.scopes).toEqual(['tasks:write', 'tasks:read']);
  });

  it('v1.1-A: Enforces 5-attempt/15m login lockout (HTTP 429) and OIDC single-use state + nonce anti-replay', async () => {
    const app = createApp();
    const reg = await request(app).post('/auth/register').send({
      email: 'lockout@example.com',
      password: 'StrongPassword!123',
      org_name: 'Lockout Org',
    });
    expect(reg.status).toBe(201);

    for (let i = 0; i < 4; i++) {
      const fail = await request(app).post('/auth/login').send({
        email: 'lockout@example.com',
        password: 'wrong-password',
      });
      expect(fail.status).toBe(401);
    }

    // 5th failed attempt triggers lockout (429)
    const fifth = await request(app).post('/auth/login').send({
      email: 'lockout@example.com',
      password: 'wrong-password',
    });
    expect(fifth.status).toBe(429);

    // Even valid password is locked until window clears
    const lockedValid = await request(app).post('/auth/login').send({
      email: 'lockout@example.com',
      password: 'StrongPassword!123',
    });
    expect(lockedValid.status).toBe(429);

    // OIDC state & nonce anti-replay
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pubJwk = publicKey.export({ format: 'jwk' }) as Record<string, any>;
    pubJwk.kid = 'rsa-replay-1';
    pubJwk.use = 'sig';

    const providerRes = await request(app)
      .post('/auth/oidc/providers')
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({
        name: 'Anti-Replay IdP',
        issuer_url: 'https://accounts.google.com',
        client_id: 'iuin-client-1',
        public_jwks: [pubJwk],
      });
    expect(providerRes.status).toBe(201);
    const providerId = providerRes.body.provider_id;

    const loginUrlRes = await request(app)
      .get('/auth/oidc/login')
      .query({ provider_id: providerId, redirect_uri: 'https://app.example.org/cb' });
    expect(loginUrlRes.status).toBe(200);
    const { state, nonce } = loginUrlRes.body;

    const signIdToken = (n: string) => {
      const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'rsa-replay-1' })).toString('base64url');
      const p = Buffer.from(
        JSON.stringify({
          iss: 'https://accounts.google.com',
          sub: 'oidc-usr-1',
          aud: 'iuin-client-1',
          email: 'oidc-user@example.org',
          nonce: n,
          exp: Math.floor(Date.now() / 1000) + 600,
        })
      ).toString('base64url');
      const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url');
      return `${h}.${p}.${sig}`;
    };

    const idToken = signIdToken(nonce);
    const firstCb = await request(app)
      .post('/auth/oidc/callback')
      .send({ provider_id: providerId, id_token: idToken, state, nonce });
    expect(firstCb.status).toBe(200);

    // Replay same state + nonce must fail (401)
    const replayStateCb = await request(app)
      .post('/auth/oidc/callback')
      .send({ provider_id: providerId, id_token: idToken, state, nonce });
    expect(replayStateCb.status).toBe(401);

    // Even without state, reusing the consumed nonce must fail (401)
    const replayNonceCb = await request(app)
      .post('/auth/oidc/callback')
      .send({ provider_id: providerId, id_token: idToken, nonce });
    expect(replayNonceCb.status).toBe(401);
  });

  it('v1.1-A: Isolates knowledge/backups/workers by tenant and contains S3 local paths + header filenames', async () => {
    tempArtifactDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iuin-art-test-'));
    process.env.IUIN_ARTIFACTS_DIR = tempArtifactDir;
    delete process.env.IUIN_DB_PATH;
    const tempDbPath = path.join(tempArtifactDir, 'test.db');
    process.env.IUIN_DB_PATH = tempDbPath;
    resetDbForTests();

    const app = createApp();
    // Create knowledge in tenant-a vs tenant-b
    await request(app)
      .post('/v1/knowledge')
      .set('x-tenant-id', 'tenant-a')
      .send({ title: 'Tenant A Secret', content: 'Confidential plan for tenant A only.' });
    await request(app)
      .post('/v1/knowledge')
      .set('x-tenant-id', 'tenant-b')
      .send({ title: 'Tenant B Secret', content: 'Confidential plan for tenant B only.' });

    const listA = await request(app).get('/v1/knowledge').set('x-tenant-id', 'tenant-a');
    expect(listA.status).toBe(200);
    expect(listA.body.every((r: any) => r.title !== 'Tenant B Secret')).toBe(true);

    // Cross-tenant full backup rejected for non-default tenant
    const badBackup = await request(app)
      .get('/v1/admin/backup?scope=all')
      .set('x-tenant-id', 'tenant-a');
    expect(badBackup.status).toBe(403);

    const okBackup = await request(app)
      .get('/v1/admin/backup')
      .set('x-tenant-id', 'tenant-a');
    expect(okBackup.status).toBe(200);
    expect(okBackup.body.scope).toBe('tenant');

    // Artifact filename header sanitization & local path traversal containment
    const art = await putArtifact({
      tenant_id: 'tenant-a',
      kind: 'report',
      filename: '../../evil\r\nX-Inject: 1.txt',
      content_type: 'text/plain',
      data: Buffer.from('safe-content', 'utf8'),
    });
    expect(art.local_path).toBeTruthy();
    expect(path.resolve(art.local_path!).startsWith(path.resolve(tempArtifactDir))).toBe(true);
    const dlRes = await request(app)
      .get(`/v1/artifacts/${art.artifact_id}/download`)
      .set('x-tenant-id', 'tenant-a');
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-disposition']).not.toContain('..');
    expect(dlRes.headers['content-disposition']).not.toContain('\n');

    // Tampered local_path outside base dir must fail containment check
    getDb()
      .prepare('UPDATE artifacts SET local_path = ? WHERE artifact_id = ?')
      .run('/etc/passwd', art.artifact_id);
    await expect(downloadArtifactBuffer(art.artifact_id, 'tenant-a')).rejects.toThrow(
      /outside the allowed storage directory/
    );

    // Worker tenant binding
    const worker = getWorkerPool().register({
      name: 'tenant-a-worker',
      region: 'us-east',
      cpu_cores: 2,
      memory_gb: 4,
      tenant_id: 'tenant-a',
    });
    expect(getWorkerPool().getWorkerTenantId(worker.worker_id)).toBe('tenant-a');
    const hbBad = await request(app)
      .post(`/v1/workers/${worker.worker_id}/heartbeat`)
      .set('x-worker-token', 'wrong-token');
    expect(hbBad.status).toBe(401);
  });

  // ---------------- v1.1-B: Cursor Pagination & Hybrid FTS5 RAG ----------------

  it('v1.1-B: Supports dual-mode cursor pagination across list routes and SQLite FTS5 + Cosine RRF hybrid RAG', async () => {
    const app = createApp();
    const store = getKnowledgeStore();

    for (let i = 1; i <= 5; i++) {
      store.ingest(
        `Thermal Microgrid Brief ${i}`,
        `Microgrid node ${i} balances LiFePO4 battery dispatch and FPGA edge telemetry.`,
        [`Microgrid node ${i} claim`],
        null,
        'test',
        'energy',
        { tenantId: 'default' }
      );
    }

    // Default array mode preserved when ?paginated=true and ?cursor= are omitted
    const legacyRes = await request(app).get('/v1/knowledge');
    expect(legacyRes.status).toBe(200);
    expect(Array.isArray(legacyRes.body)).toBe(true);
    expect(legacyRes.headers['x-total-count']).toBeDefined();

    // Paginated envelope mode traverses all items cleanly
    const page1 = await request(app).get('/v1/knowledge?paginated=true&limit=2');
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.has_more).toBe(true);
    expect(page1.body.next_cursor).toBeTruthy();
    expect(page1.headers['x-has-more']).toBe('true');

    const page2 = await request(app).get(
      `/v1/knowledge?limit=2&cursor=${encodeURIComponent(page1.body.next_cursor)}`
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(2);
    const ids1 = new Set(page1.body.items.map((x: any) => x.record_id));
    expect(page2.body.items.some((x: any) => ids1.has(x.record_id))).toBe(false);

    // Verify FTS5 query sanitizer handles punctuation/boolean operators safely
    expect(sanitizeFts5Query('LiFePO4 AND "micro-grid" OR (telemetry!)')).toBe(
      '"lifepo4" OR "micro" OR "grid" OR "telemetry"'
    );

    // Hybrid RAG endpoint (/v1/knowledge/hybrid & /v1/knowledge/search?mode=hybrid)
    const hyRes = await request(app).get('/v1/knowledge/hybrid?q=LiFePO4+FPGA+telemetry&top_k=3');
    expect(hyRes.status).toBe(200);
    expect(hyRes.body.mode).toBe('hybrid_rrf');
    expect(hyRes.body.hits.length).toBeGreaterThan(0);
    expect(hyRes.body.hits[0].hybrid_score).toBeGreaterThan(0);
    expect(hyRes.body.hits[0].bm25_score).toBeGreaterThan(0);

    const searchHy = await request(app).get('/v1/knowledge/search?q=LiFePO4+telemetry&mode=hybrid&top_k=2');
    expect(searchHy.status).toBe(200);
    expect(Array.isArray(searchHy.body)).toBe(true);
    expect(searchHy.body[0].hybrid_score).toBeGreaterThan(0);
  });

  // ---------------- v1.2: Autonomous Multi-Agent Cross-Critique ----------------

  it('v1.2: Runs Proposer -> Cross-Critic -> Refiner consensus loops, human-gate escalation, and task integration', async () => {
    const app = createApp();

    // Converges cleanly at standard threshold
    const convergedRes = await request(app).post('/v1/agents/critique').send({
      title: 'Zero-Trust Key Rotation Plan',
      question: 'Evaluate scoped API key TTL enforcement and isolated worker execution.',
      execution_mode: 'mock',
      max_rounds: 3,
      consensus_threshold: 0.72,
    });
    expect(convergedRes.status).toBe(201);
    expect(convergedRes.body.status).toBe('converged');
    expect(convergedRes.body.rounds.length).toBeGreaterThanOrEqual(1);
    expect(convergedRes.body.rounds[0].critiques.length).toBeGreaterThanOrEqual(3);

    // High consensus threshold triggers human gate -> approve endpoint resolves it
    const gatedRes = await request(app).post('/v1/agents/critique').send({
      title: 'High-Assurance Escalation Check',
      question: 'Should autonomous deployment proceed without additional field trials?',
      execution_mode: 'mock',
      max_rounds: 2,
      consensus_threshold: 0.99,
      require_human_gate: true,
    });
    expect(gatedRes.status).toBe(201);
    expect(gatedRes.body.status).toBe('awaiting_human_gate');

    const approveRes = await request(app)
      .post(`/v1/agents/critique/${gatedRes.body.session_id}/approve`)
      .send({ approved: true, notes: 'Cleared by lead reviewer' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe('approved');
    expect(approveRes.body.review_notes).toContain('Cleared');

    // Cursor pagination on /v1/agents/critique
    const listCrit = await request(app).get('/v1/agents/critique?paginated=true&limit=1');
    expect(listCrit.status).toBe(200);
    expect(listCrit.body.items).toHaveLength(1);
    expect(listCrit.body.has_more).toBe(true);

    // Orchestrator integration via POST /v1/tasks enable_critique_loop
    const taskRes = await request(app).post('/v1/tasks').send({
      title: 'Critique-Enabled Research',
      question: 'Compare LiFePO4 storage vs pumped hydro for clinic backup.',
      execution_mode: 'mock',
      enable_critique_loop: true,
      critique_max_rounds: 2,
    });
    expect(taskRes.status).toBe(200);
    expect(taskRes.body.report?.critique_session_id).toBeTruthy();
    expect(taskRes.body.report?.critique_summary?.rounds_executed).toBeGreaterThanOrEqual(1);

    // Invalid critique request payload fails closed with 400
    const badCritique = await request(app).post('/v1/agents/critique').send({
      title: 'X',
      question: '',
      max_rounds: 99,
    });
    expect(badCritique.status).toBe(400);
  });

  // ---------------- v1.3: Isolated Sandbox Sidecar, Circuit Breaker & Strict Readiness ----------------

  it('v1.3: Executes WASM/JS via authenticated sandbox sidecar, enforces static scanner, trips circuit breaker, and enforces strict /ready', async () => {
    // Hardened static scanner catches Reflect, Proxy, globalThis bracket escapes
    expect(validatePluginSource('return Reflect.get(globalThis, "process");').clean).toBe(false);
    expect(validatePluginSource('const p = new Proxy({}, {}); return p;').clean).toBe(false);
    expect(validatePluginSource('return globalThis["process"].env;').clean).toBe(false);
    expect(validatePluginSource('function run(input) { return { ok: input.x + 1 }; }').clean).toBe(true);

    // Spin up real isolated sandbox-runner HTTP service on an ephemeral loopback port
    const sidecarApp = createSandboxRunnerApp({ token: 'sidecar-secret-token' });
    const server = http.createServer(sidecarApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    openServers.push(server);
    const addr = server.address() as { port: number };
    const sidecarUrl = `http://127.0.0.1:${addr.port}`;

    // Wrong token -> 401 directly from sidecar
    const unauthSidecar = await fetch(`${sidecarUrl}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sandbox-Token': 'wrong' },
      body: JSON.stringify({ runtime: 'wasm', wasm_base64: ADD_WASM_BASE64, export_fn: 'add', args: [1, 2] }),
    });
    expect(unauthSidecar.status).toBe(401);

    process.env.SANDBOX_RUNNER_URL = sidecarUrl;
    process.env.SANDBOX_RUNNER_TOKEN = 'sidecar-secret-token';
    resetSandboxRunnerCircuitForTests();

    const app = createApp();

    // WASM execution routed through authenticated sidecar
    const wasmRes = await request(app).post('/v1/sandbox/wasm').send({
      wasm_base64: ADD_WASM_BASE64,
      export_fn: 'add',
      args: [19, 23],
    });
    expect(wasmRes.status).toBe(200);
    expect(wasmRes.body.status).toBe('completed');
    expect(wasmRes.body.output).toBe(42);
    expect(wasmRes.body.logs).toContain('[sandbox-runner-sidecar]');

    // Isolated JS execution routed through authenticated sidecar (both top-level return and function run(input))
    const jsRes = await request(app).post('/v1/sandbox/js').send({
      code: 'return { doubled: Number(input.v || 0) * 2 };',
      input: { v: 21 },
    });
    expect(jsRes.status).toBe(200);
    expect(jsRes.body.status).toBe('completed');
    expect(jsRes.body.output).toEqual({ doubled: 42 });
    expect(jsRes.body.logs).toContain('[sandbox-runner-sidecar]');

    const jsRunRes = await request(app).post('/v1/sandbox/js').send({
      code: 'function run(input) { return { sum: Number(input.a || 0) + Number(input.b || 0) }; }',
      input: { a: 19, b: 23 },
    });
    expect(jsRunRes.status).toBe(200);
    expect(jsRunRes.body.status).toBe('completed');
    expect(jsRunRes.body.output).toEqual({ sum: 42 });
    expect(jsRunRes.body.logs).toContain('[sandbox-runner-sidecar]');

    // Circuit breaker opens after 3 consecutive unreachable sidecar failures
    const deadServer = http.createServer((_req, res) => {
      res.statusCode = 500;
      res.end('boom');
    });
    await new Promise<void>((resolve) => deadServer.listen(0, '127.0.0.1', () => resolve()));
    const deadPort = (deadServer.address() as { port: number }).port;
    await new Promise<void>((resolve) => deadServer.close(() => resolve()));

    process.env.SANDBOX_RUNNER_URL = `http://127.0.0.1:${deadPort}`;
    resetSandboxRunnerCircuitForTests();

    for (let i = 0; i < 3; i++) {
      const failRes = await getPluginSandbox().executeWasm({
        wasm_base64: ADD_WASM_BASE64,
        export_fn: 'add',
        args: [1, 2],
      });
      expect(failRes.status).toBe('error');
    }

    const statusRes = await request(app).get('/v1/sandbox/runner/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.circuit_state).toBe('open');
    expect(statusRes.body.consecutive_failures).toBe(3);

    // Strict readiness returns 503 when sidecar circuit is open or configured DATABASE_URL is down
    process.env.CLUSTER_STRICT_READINESS = 'true';
    const readyOpen = await request(app).get('/ready');
    expect(readyOpen.status).toBe(503);
    expect(readyOpen.body.status).toBe('degraded');
    expect(readyOpen.body.checks.sandbox_sidecar).toBe('open');

    delete process.env.SANDBOX_RUNNER_URL;
    process.env.DATABASE_URL = 'postgresql://iuin:iuin@127.0.0.1:59999/iuin';
    const readyNoPg = await request(app).get('/ready');
    expect(readyNoPg.status).toBe(503);
    expect(readyNoPg.body.checks.postgres).toBe('degraded');
  });
});
