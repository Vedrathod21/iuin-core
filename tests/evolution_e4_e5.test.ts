import { describe, it, expect, beforeEach } from 'vitest';
import http from 'http';
import crypto from 'crypto';
import request from 'supertest';
import { exec, execSync } from 'child_process';
import { promisify } from 'util';
const execAsync = promisify(exec);
import { createApp } from '../src/app.js';
import { getDb, resetDbForTests } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetModelHubForTests } from '../src/modelHub.js';
import { resetAgentRouterForTests } from '../src/agents.js';
import { resetWorkflowEngineForTests } from '../src/workflows.js';
import { resetKnowledgeStoreForTests } from '../src/knowledge.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetDistributedForTests } from '../src/distributed.js';
import { resetMarketplaceForTests } from '../src/marketplace.js';
import { resetEventBusForTests } from '../src/events.js';
import { IUINClient } from '../sdk/iuin-client.js';

function resetAll() {
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.NODE_ENV = 'test';
  process.env.REQUIRE_API_KEY = 'false';
  process.env.MOCK_MODE = 'true';
  resetDbForTests();
  resetRegistriesForTests();
  resetModelHubForTests();
  resetAgentRouterForTests();
  resetWorkflowEngineForTests();
  resetKnowledgeStoreForTests();
  resetDomainRouterForTests();
  resetDistributedForTests();
  resetMarketplaceForTests();
  resetEventBusForTests();
}

describe('IUIN Evolution Stages E4 & E5', () => {
  beforeEach(() => {
    resetAll();
  });

  it('E4: Provisions, signs, rotates (with grace window), and revokes per-node Ed25519 UICP 0.2 keys', async () => {
    const app = createApp();

    // Provision managed Ed25519 keypair for node-fed-01
    const provRes = await request(app).post('/v1/uicp/keys/provision').send({ node_id: 'node-fed-01' });
    expect(provRes.status).toBe(201);
    expect(provRes.body.key.algorithm).toBe('Ed25519');
    expect(provRes.body.key.status).toBe('active');
    expect(provRes.body.private_key_pem).toContain('BEGIN PRIVATE KEY');
    const v1KeyId = provRes.body.key.key_id;

    // Sign a UICP envelope with Ed25519
    const baseEnvelope = {
      protocol: 'UICP',
      protocol_version: '0.2',
      message_id: 'msg-e4-ed25519-001',
      message_type: 'TASK_REQUEST',
      timestamp: new Date().toISOString(),
      source_node_id: 'node-fed-01',
      target_node_id: 'model-a',
      payload: { task_id: 'task-e4-1', title: 'Federated verify' },
    };

    const signRes = await request(app)
      .post('/v1/uicp/sign')
      .send({ message: baseEnvelope, algorithm: 'Ed25519', key_id: v1KeyId });
    expect(signRes.status).toBe(200);
    expect(signRes.body.security_context.signature_alg).toBe('Ed25519');
    expect(signRes.body.security_context.key_id).toBe(v1KeyId);

    const signedV1 = signRes.body;

    // Verify with require_ed25519=true & replay check
    const valOk = await request(app)
      .post('/v1/uicp/validate')
      .send({ message: signedV1, verify_signature: true, require_ed25519: true, check_replay: true });
    expect(valOk.status).toBe(200);
    expect(valOk.body.valid).toBe(true);
    expect(valOk.body.signature_valid).toBe(true);
    expect(valOk.body.signature_alg).toBe('Ed25519');

    // HMAC envelope must be rejected when require_ed25519=true
    const hmacSign = await request(app).post('/v1/uicp/sign').send({ message: baseEnvelope, algorithm: 'HMAC-SHA256' });
    const hmacReject = await request(app)
      .post('/v1/uicp/validate')
      .send({ message: hmacSign.body, verify_signature: true, require_ed25519: true });
    expect(hmacReject.body.valid).toBe(false);
    expect(hmacReject.body.error_code).toBe('INVALID_SIGNATURE_ALG');

    // Rotate node key with 3600s grace window — v1 remains valid during grace
    const rotRes = await request(app)
      .post('/v1/uicp/keys/node-fed-01/rotate')
      .send({ grace_period_seconds: 3600 });
    expect(rotRes.status).toBe(200);
    expect(rotRes.body.previous_key_id).toBe(v1KeyId);
    expect(rotRes.body.key.version).toBe(2);

    const graceVerify = await request(app)
      .post('/v1/uicp/validate')
      .send({ message: signedV1, verify_signature: true, require_ed25519: true });
    expect(graceVerify.body.valid).toBe(true);

    // Expire the grace key manually and confirm KEY_EXPIRED
    getDb()
      .prepare('UPDATE node_signing_keys SET expires_at = ? WHERE key_id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), v1KeyId);

    const expiredVerify = await request(app)
      .post('/v1/uicp/validate')
      .send({ message: signedV1, verify_signature: true, require_ed25519: true });
    expect(expiredVerify.body.valid).toBe(false);
    expect(expiredVerify.body.error_code).toBe('KEY_EXPIRED');

    // Revoke v2 key and confirm KEY_REVOKED
    const v2KeyId = rotRes.body.key.key_id;
    const signV2 = await request(app)
      .post('/v1/uicp/sign')
      .send({ message: { ...baseEnvelope, message_id: 'msg-e4-ed25519-002' }, algorithm: 'Ed25519', key_id: v2KeyId });
    expect(signV2.status).toBe(200);

    const revokeRes = await request(app).delete(`/v1/uicp/keys/${v2KeyId}`);
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.revoked).toBe(true);

    const revokedVerify = await request(app)
      .post('/v1/uicp/validate')
      .send({ message: signV2.body, verify_signature: true, require_ed25519: true });
    expect(revokedVerify.body.valid).toBe(false);
    expect(revokedVerify.body.error_code).toBe('KEY_REVOKED');

    // External public key registration also works (without storing private key)
    const extPair = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const extReg = await request(app)
      .post('/v1/uicp/keys/provision')
      .send({ node_id: 'external-edge-9', public_key_pem: extPair.publicKey });
    expect(extReg.status).toBe(201);
    expect(extReg.body.key.has_managed_private_key).toBe(false);
    expect(extReg.body.private_key_pem).toBeUndefined();
  });

  it('E4: Runs Multi-Source NLI entailment consensus, detects contested claims, and scores citation quality', async () => {
    const app = createApp();

    // Entailed consensus with authoritative sources
    const entailedRes = await request(app)
      .post('/v1/verification/nli/multi')
      .send({
        claim_text: 'Solar microgrids paired with LiFePO4 batteries reduce hospital outage risk.',
        verify_citations: false,
        sources: [
          {
            source_id: 'doe-report',
            source_uri: 'https://energy.gov/microgrid-hospital-study',
            published_at: new Date().toISOString(),
            evidence_text:
              'Department of Energy evaluations show solar microgrids paired with LiFePO4 batteries reduce hospital outage risk.',
          },
          {
            source_id: 'ieee-paper',
            source_uri: 'https://ieeexplore.ieee.org/document/102938',
            published_at: new Date().toISOString(),
            evidence_text:
              'Peer-reviewed IEEE benchmarks confirm solar microgrids with LiFePO4 batteries lower hospital outage risk.',
          },
        ],
      });
    expect(entailedRes.status).toBe(200);
    expect(entailedRes.body.consensus_label).toBe('entailed');
    expect(entailedRes.body.recommended_status).toBe('SUPPORTED');
    expect(entailedRes.body.average_citation_quality).toBeGreaterThan(0.5);
    expect(entailedRes.body.source_verdicts).toHaveLength(2);
    expect(entailedRes.body.source_verdicts[0].citation_quality.domain_authority).toBeGreaterThanOrEqual(0.8);

    // Contested claim with conflicting sources
    const contestedRes = await request(app)
      .post('/v1/verification/nli/multi')
      .send({
        claim_text: 'Firmware patch v4 enables zero-downtime migration.',
        verify_citations: false,
        sources: [
          {
            source_id: 'vendor-note',
            source_uri: 'https://mit.edu/systems/patch-v4',
            evidence_text: 'Firmware patch v4 enables zero-downtime migration across active clusters.',
          },
          {
            source_id: 'ops-incident',
            source_uri: 'https://blog.example.com/incident',
            evidence_text: 'Firmware patch v4 never supports zero-downtime migration and fails on active clusters.',
          },
        ],
      });
    expect(contestedRes.status).toBe(200);
    expect(contestedRes.body.consensus_label).toBe('contested');
    expect(contestedRes.body.recommended_status).toBe('PARTIALLY_SUPPORTED');

    const historyRes = await request(app).get('/v1/verification/nli/multi');
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.length).toBeGreaterThanOrEqual(2);
  });

  it('E4: Enforces retention TTL policies, dry-run/live sweeps, and isolated tenant purge', async () => {
    const app = createApp();

    // Seed data for two separate tenants ('tenant-alpha' and 'tenant-beta')
    await request(app).post('/v1/tasks').set('x-tenant-id', 'tenant-alpha').send({
      title: 'Alpha Task',
      question: 'Evaluate tenant alpha storage',
      execution_mode: 'mock',
      enable_uamie: false,
    });
    await request(app).post('/v1/tasks').set('x-tenant-id', 'tenant-beta').send({
      title: 'Beta Task',
      question: 'Evaluate tenant beta storage',
      execution_mode: 'mock',
      enable_uamie: false,
    });

    // Store expired memory entry + aged task for retention sweep test
    await request(app).post('/v1/memory').send({
      scope: 'session',
      owner_id: 'tenant-alpha',
      key_name: 'ephemeral-key',
      value: { ok: true },
      ttl_seconds: 1,
    });
    getDb()
      .prepare('UPDATE memory_entries SET expires_at = ? WHERE key_name = ?')
      .run(new Date(Date.now() - 10_000).toISOString(), 'ephemeral-key');

    const polRes = await request(app).put('/v1/admin/retention/policies').send({
      tenant_id: 'tenant-alpha',
      tasks_ttl_days: 30,
      memory_ttl_days: 7,
      auto_purge_enabled: true,
    });
    expect(polRes.status).toBe(200);
    expect(polRes.body.tasks_ttl_days).toBe(30);

    const drySweep = await request(app).post('/v1/admin/retention/sweep').send({ tenant_id: 'tenant-alpha', dry_run: true });
    expect(drySweep.status).toBe(200);
    expect(drySweep.body.dry_run).toBe(true);
    expect(drySweep.body.deleted_counts.expired_memory_entries).toBeGreaterThanOrEqual(1);

    const liveSweep = await request(app).post('/v1/admin/retention/sweep').send({ tenant_id: 'tenant-alpha', dry_run: false });
    expect(liveSweep.status).toBe(200);
    expect(liveSweep.body.deleted_counts.expired_memory_entries).toBeGreaterThanOrEqual(1);

    // Purge must reject mismatched confirm_tenant_id
    const badPurge = await request(app)
      .post('/v1/admin/tenants/tenant-alpha/purge')
      .send({ confirm_tenant_id: 'wrong-tenant' });
    expect(badPurge.status).toBe(400);

    // Full purge of tenant-alpha preserves tenant-beta untouched
    const purgeRes = await request(app)
      .post('/v1/admin/tenants/tenant-alpha/purge')
      .send({ confirm_tenant_id: 'tenant-alpha', dry_run: false });
    expect(purgeRes.status).toBe(200);
    expect(purgeRes.body.total_deleted).toBeGreaterThanOrEqual(1);

    const alphaTasks = await request(app).get('/v1/tasks').set('x-tenant-id', 'tenant-alpha');
    const betaTasks = await request(app).get('/v1/tasks').set('x-tenant-id', 'tenant-beta');
    expect(alphaTasks.body).toHaveLength(0);
    expect(betaTasks.body.length).toBeGreaterThanOrEqual(1);
  });

  it('E5: Serves all 15 modular Control Center sections including Visual DAG Builder and Knowledge Graph', async () => {
    const app = createApp();
    const res = await request(app).get('/').set('Accept', 'text/html');
    expect(res.status).toBe(200);

    const expectedViews = [
      'view-research',
      'view-network',
      'view-knowledge-graph',
      'view-verification',
      'view-domains',
      'view-uicp',
      'view-workflows',
      'view-tools',
      'view-models',
      'view-agents',
      'view-marketplace',
      'view-artifacts',
      'view-memory',
      'view-security',
      'view-developer',
    ];
    for (const viewId of expectedViews) {
      expect(res.text).toContain(`id="${viewId}"`);
    }
    expect(res.text).toContain('Visual DAG Workflow Builder');
    expect(res.text).toContain('Interactive Knowledge Graph');
    expect(res.text).toContain('Multi-Source NLI Entailment');
    expect(res.text).toContain('Per-Node Ed25519 Key Registry');

    // Also verify health reports E4 & E5 active phases
    const h = await request(app).get('/health');
    expect(h.body.phases_active).toContain('e4-federated-uicp-nli-retention');
    expect(h.body.phases_active).toContain('e5-15section-ui-sdk-failover');
  });

  it('E5: TypeScript & Python SDKs support live SSE task streaming parity and E4 operations', async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const sdk = new IUINClient({ baseUrl });
      const kinds: string[] = [];
      let completedTaskId = '';
      for await (const frame of sdk.runTaskAndStream({
        title: 'SDK Streaming Parity Test',
        question: 'Verify SSE stream completion event via TypeScript SDK',
        execution_mode: 'mock',
        enable_uamie: false,
      })) {
        kinds.push(frame.kind);
        if (frame.kind === 'completed') {
          completedTaskId = frame.payload.task_id;
        }
      }
      expect(kinds).toContain('submitted');
      expect(kinds).toContain('event');
      expect(kinds).toContain('completed');
      expect(completedTaskId).toMatch(/^task-/);

      // Verify Python SDK syntax & streaming parity against the same live server if python3 exists
      let hasPython = false;
      try {
        execSync('python3 --version', { stdio: 'ignore' });
        hasPython = true;
      } catch {
        hasPython = false;
      }
      if (hasPython) {
        const { stdout } = await execAsync(
          `python3 -c "import sys; sys.path.insert(0, 'sdk'); from iuin_sdk import IUINClient; c = IUINClient('${baseUrl}'); frames = [f['kind'] for f in c.run_task_and_stream('Py SDK Stream', 'Verify python SSE parity', execution_mode='mock')]; print(','.join(frames))"`,
          { encoding: 'utf-8' }
        );
        const pyOut = stdout.trim();
        expect(pyOut).toContain('submitted');
        expect(pyOut).toContain('completed');
      }
    } finally {
      (server as any).closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
