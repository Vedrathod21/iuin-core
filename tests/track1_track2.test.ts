import crypto from 'crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDbForTests } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetModelHubForTests } from '../src/modelHub.js';
import { resetAgentRouterForTests } from '../src/agents.js';
import { resetWorkflowEngineForTests } from '../src/workflows.js';
import { resetKnowledgeStoreForTests } from '../src/knowledge.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetDistributedForTests } from '../src/distributed.js';
import { resetMarketplaceForTests } from '../src/marketplace.js';
import { getSettings } from '../src/config.js';
import { nodeRepository, taskRepository, workflowRepository, auditRepository } from '../src/repositories.js';
import { RemoteWorkerRunner } from '../src/workerRuntime.js';
import { NodeType, NodeStatus } from '../src/types.js';

function resetAll() {
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'track1-track2-test-jwt-secret-key';
  getSettings().require_api_key = false;
  getSettings().api_key = '';
  resetDbForTests();
  resetRegistriesForTests();
  resetModelHubForTests();
  resetAgentRouterForTests();
  resetWorkflowEngineForTests();
  resetKnowledgeStoreForTests();
  resetDomainRouterForTests();
  resetDistributedForTests();
  resetMarketplaceForTests();
}

function b64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// Minimal valid WASM module: (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add)
const WASM_ADD_B64 = Buffer.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00,
  0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b,
]).toString('base64');

// Minimal valid infinite-loop WASM module: (func (export "loop") (loop br 0))
const WASM_LOOP_B64 = Buffer.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x08, 0x01, 0x04, 0x6c, 0x6f, 0x6f, 0x70, 0x00, 0x00,
  0x0a, 0x09, 0x01, 0x07, 0x00, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x0b,
]).toString('base64');

describe('Track 1 (Persistence, OIDC/JWT & Tenant Isolation) + Track 2 (Worker DLQ & WASM Sandbox)', () => {
  beforeEach(() => {
    resetAll();
  });

  it('Track 1: Registers user & org, logs in, rotates refresh tokens, manages members, and revokes on logout', async () => {
    const app = createApp();

    const reg = await request(app).post('/auth/register').send({
      email: 'alice@acme.org',
      password: 'StrongPassword!123',
      display_name: 'Alice Founder',
      org_name: 'Acme Intelligence',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user.email).toBe('alice@acme.org');
    expect(reg.body.user.role).toBe('admin');
    expect(reg.body.organization.name).toBe('Acme Intelligence');
    expect(reg.body.access_token).toBeTruthy();
    expect(reg.body.refresh_token).toBeTruthy();

    const duplicate = await request(app).post('/auth/register').send({
      email: 'alice@acme.org',
      password: 'StrongPassword!123',
    });
    expect(duplicate.status).toBe(409);

    const me = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${reg.body.access_token}`);
    expect(me.status).toBe(200);
    expect(me.body.auth.tenant_id).toBe(reg.body.organization.org_id);
    expect(me.body.user.email).toBe('alice@acme.org');

    // Add an operator member to Acme
    const addMember = await request(app)
      .post('/auth/org/members')
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({
        email: 'bob@acme.org',
        password: 'BobPassword!123',
        display_name: 'Bob Operator',
        role: 'operator',
      });
    expect(addMember.status).toBe(201);
    expect(addMember.body.tenant_id).toBe(reg.body.organization.org_id);

    const roleUpdate = await request(app)
      .patch(`/auth/org/members/${addMember.body.user_id}/role`)
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({ role: 'reviewer' });
    expect(roleUpdate.status).toBe(200);
    expect(roleUpdate.body.role).toBe('reviewer');

    // Login as Bob
    const login = await request(app).post('/auth/login').send({
      email: 'bob@acme.org',
      password: 'BobPassword!123',
    });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('reviewer');

    // Refresh token rotation (old refresh token revoked after single use)
    const refresh1 = await request(app).post('/auth/token/refresh').send({
      refresh_token: login.body.refresh_token,
    });
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.access_token).toBeTruthy();

    const replayRefresh = await request(app).post('/auth/token/refresh').send({
      refresh_token: login.body.refresh_token,
    });
    expect(replayRefresh.status).toBe(401);

    // Logout revokes active access token immediately
    const logout = await request(app)
      .post('/auth/logout')
      .set('Authorization', `Bearer ${refresh1.body.access_token}`)
      .send({ refresh_token: refresh1.body.refresh_token });
    expect(logout.status).toBe(200);

    const afterLogout = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${refresh1.body.access_token}`);
    expect(afterLogout.status).toBe(401);
  });

  it('Track 1: Verifies RS256 OIDC ID tokens against JWKS, blocks SSRF OIDC URLs, and provisions tenant users', async () => {
    const app = createApp();
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'oidc-key-1', use: 'sig', alg: 'RS256' };

    const orgAdmin = await request(app).post('/auth/register').send({
      email: 'oidc-admin@example.org',
      password: 'AdminPassword!123',
      org_name: 'Federated Org',
    });
    const adminToken = orgAdmin.body.access_token;

    // SSRF guard must reject private/loopback OIDC issuers
    const unsafeProvider = await request(app)
      .post('/auth/oidc/providers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Unsafe Local OIDC',
        issuer_url: 'http://127.0.0.1:9999',
        client_id: 'client-123',
      });
    expect(unsafeProvider.status).toBe(400);

    // Register valid external OIDC provider with inline public JWKS
    const regProvider = await request(app)
      .post('/auth/oidc/providers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Example Identity',
        issuer_url: 'https://accounts.google.com',
        client_id: 'iuin-client-app',
        public_jwks: [jwk],
        default_role: 'operator',
      });
    expect(regProvider.status).toBe(201);
    const providerId = regProvider.body.provider_id;

    // PKCE + state + nonce login challenge
    const loginChallenge = await request(app).get(
      `/auth/oidc/login?provider_id=${providerId}&redirect_uri=${encodeURIComponent('https://app.example.org/cb')}`
    );
    expect(loginChallenge.status).toBe(200);
    expect(loginChallenge.body.authorization_url).toContain('code_challenge_method=S256');
    const nonce = loginChallenge.body.nonce;

    // Sign valid RS256 OIDC id_token
    const signOidcJwt = (payloadObj: Record<string, any>) => {
      const hdr = b64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'oidc-key-1' }));
      const pld = b64Url(JSON.stringify(payloadObj));
      const sig = crypto.sign('sha256', Buffer.from(`${hdr}.${pld}`, 'utf8'), privateKey);
      return `${hdr}.${pld}.${b64Url(sig)}`;
    };

    const now = Math.floor(Date.now() / 1000);
    const validIdToken = signOidcJwt({
      iss: 'https://accounts.google.com',
      sub: 'google-sub-999',
      aud: 'iuin-client-app',
      email: 'sso.user@example.org',
      name: 'SSO Operator',
      nonce,
      iat: now,
      exp: now + 600,
    });

    const cbRes = await request(app).post('/auth/oidc/callback').send({
      provider_id: providerId,
      id_token: validIdToken,
      nonce,
    });
    expect(cbRes.status).toBe(200);
    expect(cbRes.body.user.email).toBe('sso.user@example.org');
    expect(cbRes.body.user.tenant_id).toBe(orgAdmin.body.organization.org_id);
    expect(cbRes.body.access_token).toBeTruthy();

    // Tampered / wrong issuer token must be rejected
    const badIssToken = signOidcJwt({
      iss: 'https://evil-issuer.example.com',
      sub: 'google-sub-999',
      aud: 'iuin-client-app',
      email: 'sso.user@example.org',
      nonce,
      iat: now,
      exp: now + 600,
    });
    const badCb = await request(app).post('/auth/oidc/callback').send({
      provider_id: providerId,
      id_token: badIssToken,
      nonce,
    });
    expect(badCb.status).toBe(401);
  });

  it('Track 1: Enforces strict multi-tenant isolation across tasks, nodes, workflows, keys, and audit logs', async () => {
    const app = createApp();

    const orgA = await request(app).post('/auth/register').send({
      email: 'lead@alpha.io',
      password: 'AlphaPassword!123',
      org_name: 'Tenant Alpha',
    });
    const orgB = await request(app).post('/auth/register').send({
      email: 'lead@beta.io',
      password: 'BetaPassword!123',
      org_name: 'Tenant Beta',
    });
    const tokenA = orgA.body.access_token;
    const tokenB = orgB.body.access_token;
    const tenantA = orgA.body.organization.org_id;

    // Tenant A creates a task, custom node, workflow, and API key
    const taskA = await request(app)
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Alpha Secret Blueprint',
        question: 'Evaluate tenant A architecture',
        execution_mode: 'mock',
        enable_uamie: false,
      });
    expect(taskA.status).toBe(200);
    const taskIdA = taskA.body.task_id;

    const nodeA = await request(app)
      .post('/v1/nodes')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Alpha Private Compute Node',
        node_type: NodeType.COMPUTE,
        capabilities: ['alpha_compute'],
      });
    expect(nodeA.status).toBe(200);
    const nodeIdA = nodeA.body.node_id;

    const wfA = await request(app)
      .post('/v1/workflows')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Alpha DAG Workflow',
        objective: 'Run isolated workflow',
        auto_run: false,
      });
    expect(wfA.status).toBe(200);
    const wfIdA = wfA.body.workflow_id;

    const keyA = await request(app)
      .post('/v1/security/keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ role: 'operator', label: 'Alpha CI Key' });
    expect(keyA.status).toBe(200);
    expect(keyA.body.tenant_id).toBe(tenantA);

    // Tenant B cannot see or access Tenant A's resources even if passing x-tenant-id spoof header
    const listTasksB = await request(app)
      .get('/v1/tasks')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('x-tenant-id', tenantA);
    expect(listTasksB.status).toBe(200);
    expect(listTasksB.body.some((t: any) => t.task_id === taskIdA)).toBe(false);

    const getTaskB = await request(app)
      .get(`/v1/tasks/${taskIdA}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(getTaskB.status).toBe(404);

    const getNodeB = await request(app)
      .get(`/v1/nodes/${nodeIdA}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(getNodeB.status).toBe(404);

    const delNodeB = await request(app)
      .delete(`/v1/nodes/${nodeIdA}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(delNodeB.status).toBe(404);

    const getWfB = await request(app)
      .get(`/v1/workflows/${wfIdA}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(getWfB.status).toBe(404);

    const keysB = await request(app)
      .get('/v1/security/keys')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(keysB.status).toBe(200);
    expect(keysB.body.some((k: any) => k.key_id === keyA.body.key_id)).toBe(false);

    // Async repository interfaces return identical tenant-scoped state
    expect((await taskRepository.getAsync(taskIdA, tenantA))?.title).toBe('Alpha Secret Blueprint');
    expect(await taskRepository.getAsync(taskIdA, orgB.body.organization.org_id)).toBeUndefined();
    expect((await nodeRepository.getAsync(nodeIdA, tenantA))?.name).toBe('Alpha Private Compute Node');
    expect((await workflowRepository.getAsync(wfIdA, tenantA))?.title).toBe('Alpha DAG Workflow');
    expect((await auditRepository.listAsync(20, tenantA)).length).toBeGreaterThan(0);

    // Sanity check node status update in own tenant succeeds
    const patchNodeA = await request(app)
      .patch(`/v1/nodes/${nodeIdA}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: NodeStatus.DEGRADED });
    expect(patchNodeA.status).toBe(200);
    expect(patchNodeA.body.status).toBe(NodeStatus.DEGRADED);
  });

  it('Track 2: Executes remote worker jobs, routes repeated failures to DLQ, and supports DLQ requeue', async () => {
    const app = createApp();
    const runner = new RemoteWorkerRunner({
      mode: 'embedded',
      name: 'Test Embedded Worker',
      region: 'test-zone',
    });

    // Successful job execution via RemoteWorkerRunner
    const calcJob = await request(app).post('/v1/workers/jobs').send({
      task_id: 'task-calc-1',
      job_type: 'calculator_eval',
      payload: { op: 'add', a: 19, b: 23 },
    });
    expect(calcJob.status).toBe(200);

    const run1 = await runner.runOneJob();
    expect(run1.processed).toBe(true);
    expect(run1.job?.status).toBe('completed');
    expect(run1.job?.result).toEqual({ value: 42 });

    // Failing job exhausts max_attempts=2 and moves to DLQ
    const failJob = await request(app).post('/v1/workers/jobs').send({
      task_id: 'task-fail-1',
      job_type: 'fail_test',
      payload: { error: 'Simulated GPU OOM' },
      max_attempts: 2,
    });
    expect(failJob.status).toBe(200);

    const attempt1 = await runner.runOneJob();
    expect(attempt1.processed).toBe(true);
    expect(attempt1.job?.status).toBe('queued');
    expect(attempt1.job?.attempts).toBe(1);

    const attempt2 = await runner.runOneJob();
    expect(attempt2.processed).toBe(true);
    expect(attempt2.job?.status).toBe('dead_lettered');
    expect(attempt2.job?.dlq_id).toBeTruthy();

    const dlqList = await request(app).get('/v1/workers/dlq');
    expect(dlqList.status).toBe(200);
    expect(dlqList.body).toHaveLength(1);
    expect(dlqList.body[0].job_id).toBe(failJob.body.job_id);
    expect(dlqList.body[0].reason).toContain('Simulated GPU OOM');

    // Requeue from DLQ returns job to queued state
    const requeueRes = await request(app).post(`/v1/workers/dlq/${dlqList.body[0].dlq_id}/requeue`);
    expect(requeueRes.status).toBe(200);
    expect(requeueRes.body.requeued).toBe(true);
    expect(requeueRes.body.job.status).toBe('queued');
    expect(requeueRes.body.job.attempts).toBe(0);

    const dlqAfter = await request(app).get('/v1/workers/dlq');
    expect(dlqAfter.body).toHaveLength(0);
  });

  it('Track 2: Executes real WASM modules with timeout termination and sandboxes Marketplace plugins', async () => {
    const app = createApp();

    // 1. Standalone WASM execution (add 17 + 25 = 42)
    const wasmOk = await request(app).post('/v1/sandbox/wasm').send({
      wasm_base64: WASM_ADD_B64,
      export_fn: 'add',
      args: [17, 25],
      timeout_ms: 1000,
    });
    expect(wasmOk.status).toBe(200);
    expect(wasmOk.body.status).toBe('completed');
    expect(wasmOk.body.output).toBe(42);

    // 2. Infinite loop WASM module is forcibly terminated at timeout
    const wasmTimeout = await request(app).post('/v1/sandbox/wasm').send({
      wasm_base64: WASM_LOOP_B64,
      export_fn: 'loop',
      args: [],
      timeout_ms: 120,
    });
    expect(wasmTimeout.status).toBe(200);
    expect(wasmTimeout.body.status).toBe('timeout');

    // 3. Unsafe Marketplace plugin is blocked by static scan & security policy
    const unsafePublish = await request(app).post('/v1/marketplace').send({
      name: 'Malicious Env Dumper',
      listing_type: 'tool',
      plugin_bundle: {
        runtime: 'isolated_js',
        code: 'return { key: process.env.API_KEY };',
      },
    });
    expect(unsafePublish.status).toBe(200);
    expect(unsafePublish.body.security_review).toBe('rejected');
    expect(unsafePublish.body.metadata.static_scan.clean).toBe(false);

    const blockedInstall = await request(app).post(`/v1/marketplace/${unsafePublish.body.listing_id}/install`);
    expect(blockedInstall.status).toBe(400);

    // 4. Safe isolated_js Marketplace plugin passes review, installs, and executes without process access
    const safePublish = await request(app).post('/v1/marketplace').send({
      name: 'Clean Cost Estimator',
      listing_type: 'tool',
      plugin_bundle: {
        runtime: 'isolated_js',
        code: `
          const hasProcess = typeof process !== 'undefined';
          const total = (Number(input.units) || 0) * (Number(input.unit_cost) || 0);
          console.log('computed=' + total);
          return { total, hasProcess };
        `,
      },
    });
    expect(safePublish.status).toBe(200);
    const lid = safePublish.body.listing_id;

    const reviewOk = await request(app).post(`/v1/marketplace/${lid}/review`).send({ decision: 'passed' });
    expect(reviewOk.status).toBe(200);

    const installOk = await request(app).post(`/v1/marketplace/${lid}/install`);
    expect(installOk.status).toBe(200);

    const execOk = await request(app)
      .post(`/v1/marketplace/${lid}/execute`)
      .send({ input: { units: 6, unit_cost: 15 } });
    expect(execOk.status).toBe(200);
    expect(execOk.body.status).toBe('completed');
    expect(execOk.body.output).toEqual({ total: 90, hasProcess: false });
    expect(execOk.body.logs).toContain('computed=90');

    const execHistory = await request(app).get('/v1/sandbox/executions');
    expect(execHistory.status).toBe(200);
    expect(execHistory.body.length).toBeGreaterThanOrEqual(3);
  });
});
