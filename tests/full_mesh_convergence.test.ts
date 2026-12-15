import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDbForTests } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetAgentRouterForTests } from '../src/agents.js';
import { resetKnowledgeStoreForTests } from '../src/knowledge.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetDistributedForTests } from '../src/distributed.js';
import { resetMarketplaceForTests } from '../src/marketplace.js';
import { resetModelHubForTests } from '../src/modelHub.js';
import { resetWorkflowEngineForTests } from '../src/workflows.js';

function resetAll() {
  process.env.MOCK_MODE = 'true';
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.NODE_ENV = 'test';
  process.env.REQUIRE_API_KEY = 'false';
  process.env.JWT_SECRET = 'test-jwt-secret-mesh';
  resetDbForTests();
  resetRegistriesForTests();
  resetAgentRouterForTests();
  resetKnowledgeStoreForTests();
  resetDomainRouterForTests();
  resetDistributedForTests();
  resetMarketplaceForTests();
  resetModelHubForTests();
  resetWorkflowEngineForTests();
}

describe('Full IUIN Mesh Connectivity, Auth Aliases & Final Verified Outcome', () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    resetAll();
    app = createApp();
  });

  it('wires all Master Spec & Track 1-4 subsystems into the Universal Node Network converging on final-outcome-001', async () => {
    const wireRes = await request(app).post('/v1/network/wire-all');
    expect(wireRes.status).toBe(200);
    expect(wireRes.body.synced_categories.subsystems).toBeGreaterThanOrEqual(10);

    const netRes = await request(app).get('/v1/network');
    expect(netRes.status).toBe(200);
    const nodeIds = new Set<string>(netRes.body.nodes.map((n: any) => n.node_id));
    const expectedSubsystems = [
      'node-user-001',
      'iam-oidc-gateway-001',
      'tool-uicp-001',
      'workflow-dag-001',
      'security-sandbox-001',
      'knowledge-rag-001',
      'knowledge-neo4j-001',
      'verification-nli-001',
      'tool-artifacts-s3-001',
      'compute-dlq-001',
      'obs-otel-prom-001',
      'research-org-001',
      'final-outcome-001',
    ];
    for (const id of expectedSubsystems) {
      expect(nodeIds.has(id)).toBe(true);
    }

    const edges = new Set<string>(
      netRes.body.connections.map((c: any) => `${c.source_node_id} -> ${c.target_node_id}`)
    );
    expect(edges.has('node-user-001 -> iam-oidc-gateway-001')).toBe(true);
    expect(edges.has('iam-oidc-gateway-001 -> tool-uicp-001')).toBe(true);
    expect(edges.has('verification-nli-001 -> final-outcome-001')).toBe(true);
    expect(edges.has('knowledge-neo4j-001 -> final-outcome-001')).toBe(true);
    expect(edges.has('tool-artifacts-s3-001 -> final-outcome-001')).toBe(true);
    expect(edges.has('obs-otel-prom-001 -> final-outcome-001')).toBe(true);
    expect(edges.has('workflow-dag-001 -> final-outcome-001')).toBe(true);
  });

  it('supports /api/v1/auth/* compatibility rewrites and /auth/refresh alias', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'mesh.architect@iuin.org',
      password: 'MeshPassword123!',
      org_name: 'Mesh Org',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.access_token).toBeTruthy();
    expect(reg.body.refresh_token).toBeTruthy();

    const login = await request(app).post('/api/v1/auth/login').send({
      email: 'mesh.architect@iuin.org',
      password: 'MeshPassword123!',
    });
    expect(login.status).toBe(200);
    expect(login.body.access_token).toBeTruthy();

    const refreshed = await request(app).post('/api/v1/auth/refresh').send({
      refresh_token: login.body.refresh_token,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).toBeTruthy();
    expect(refreshed.body.refresh_token).not.toBe(login.body.refresh_token);
  });

  it('completes full collaborative pipeline -> NLI verification -> human finalization -> persisted artifact', async () => {
    const taskRes = await request(app)
      .post('/v1/tasks')
      .send({
        title: 'Clean Microgrid & Smart Cafe Architecture',
        question: 'Design a solar microgrid with FPGA edge telemetry for an urban eco-cafe.',
        professions: ['Electrical Engineer', 'Cafe Designer'],
        execution_mode: 'mock',
      });

    expect(taskRes.status).toBe(200);
    const report = taskRes.body.report;
    expect(report.model_results).toHaveLength(3);
    expect(report.final_outcome.connected_pipeline_stages).toHaveLength(6);
    expect(report.reproducibility.participating_nodes).toContain('iam-oidc-gateway-001');
    expect(report.reproducibility.participating_nodes).toContain('verification-nli-001');
    expect(report.reproducibility.participating_nodes).toContain('knowledge-rag-001');
    expect(report.reproducibility.participating_nodes).toContain('knowledge-neo4j-001');
    expect(report.reproducibility.participating_nodes).toContain('tool-artifacts-s3-001');
    expect(report.reproducibility.participating_nodes).toContain('final-outcome-001');

    // Verify NLI check against generated knowledge record
    const recordId = report.knowledge.record_id;
    const nliRes = await request(app).post('/v1/verification/nli').send({
      record_id: recordId,
      claim_text: report.executive_summary,
      evidence_text: report.executive_summary,
    });
    expect(nliRes.status).toBe(200);
    expect(nliRes.body.label).toBe('entailed');

    // Finalize task outcome as human expert
    const finRes = await request(app)
      .post(`/v1/tasks/${report.task_id}/finalize`)
      .send({
        status: 'HUMAN_REVIEWED',
        reviewer_node_id: 'human-expert-001',
        review_notes: 'Verified across 3 models and NLI check',
      });
    expect(finRes.status).toBe(200);
    expect(finRes.body.report.final_outcome.status).toBe('VERIFIED_FINAL_OUTCOME');

    // Persist deliverable PDF artifact
    const artRes = await request(app)
      .post(`/v1/tasks/${report.task_id}/artifacts`)
      .send({ format: 'pdf' });
    expect(artRes.status).toBe(201);
    expect(artRes.body.artifact_id).toBeTruthy();

    const dlRes = await request(app).get(`/v1/artifacts/${artRes.body.artifact_id}/download`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-type']).toContain('application/pdf');
  });
});
