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

function resetAll() {
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.NODE_ENV = 'test';
  process.env.REQUIRE_API_KEY = 'false';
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

describe('Master Engineering Spec Section 7.6 & 7.7 Acceptance Criteria', () => {
  beforeEach(() => {
    resetAll();
  });

  it('7.7.1–7.7.9: Executes 3-model parallel collaboration, comparison, evidence tracking, report, and audit trace', async () => {
    const app = createApp();
    const res = await request(app).post('/v1/tasks').send({
      title: 'Acceptance Baseline Task',
      question: 'Evaluate decentralized fault isolation in hybrid energy microgrids.',
      constraints: ['Require independent model analysis', 'Preserve reproducibility'],
      execution_mode: 'mock',
    });

    expect(res.status).toBe(200);
    const report = res.body.report;

    // Unique task ID generated
    expect(report.task_id).toMatch(/^task-/);
    // Three independent models respond
    expect(report.model_results).toHaveLength(3);
    expect(report.model_results.every((m: any) => m.status === 'completed')).toBe(true);
    // Distributed parallel execution record created
    expect(report.distributed_execution).toBeTruthy();
    expect(report.distributed_execution.status).toBe('completed');
    // Cross-model comparison captures common & unique differences
    expect(Array.isArray(report.comparison.common_findings)).toBe(true);
    expect(typeof report.comparison.agreement_score).toBe('number');
    // Evidence tracking & structured report produced
    expect(report.knowledge).toBeTruthy();
    expect(report.knowledge.evidence_stubs).toBeGreaterThan(0);
    expect(report.verification_notes.length).toBeGreaterThan(0);
    expect(report.executive_summary.length).toBeGreaterThan(20);
    // Audit logging & decision trace available
    expect(report.decision_log.length).toBeGreaterThan(0);
    expect(report.uicp_trace.length).toBeGreaterThan(0);

    const auditRes = await request(app).get('/v1/audit');
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.some((e: any) => e.action === 'TASK_EXECUTED' && e.target_id === report.task_id)).toBe(true);
  });

  it('7.7.2 & 7.7.10: Records model failure cleanly and rejects invalid task requests with standard error', async () => {
    const app = createApp();
    // Invalid request returns standard 400 error payload
    const bad = await request(app).post('/v1/tasks').send({ title: 'No Question' });
    expect(bad.status).toBe(400);
    expect(typeof bad.body.detail).toBe('string');

    // SSRF target rejected at registration
    const ssrfModel = await request(app)
      .post('/v1/models')
      .send({
        display_name: 'Blocked Endpoint Probe',
        provider: 'openai_compatible',
        model_name: 'test-model',
        base_url: 'http://169.254.169.254/latest',
      });
    expect(ssrfModel.status).toBe(400);

    // Unreachable public external endpoint records failed probe cleanly
    const extModel = await request(app)
      .post('/v1/models')
      .send({
        display_name: 'Unreachable Probe Model',
        provider: 'openai_compatible',
        model_name: 'unreachable-model',
        base_url: 'https://nonexistent.invalid/v1',
      });
    expect(extModel.status).toBe(200);
    const bench = await request(app).post(`/v1/models/${extModel.body.model_id}/benchmark`);
    expect(bench.status).toBe(200);
    expect(bench.body.reachable).toBe(false);
  });

  it('7.6: Preserves identical reproducibility input_hash across identical deterministic runs', async () => {
    const app = createApp();
    const payload = {
      title: 'Reproducibility Check',
      question: 'Verify deterministic SHA-256 input digest stability.',
      constraints: ['Deterministic check'],
      execution_mode: 'mock',
    };

    const r1 = await request(app).post('/v1/tasks').send(payload);
    const r2 = await request(app).post('/v1/tasks').send(payload);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.task_id).not.toBe(r2.body.task_id);
    expect(r1.body.report.reproducibility.input_hash).toBe(r2.body.report.reproducibility.input_hash);
    expect(r1.body.report.reproducibility.model_versions).toEqual(r2.body.report.reproducibility.model_versions);
  });
});
