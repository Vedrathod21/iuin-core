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

describe('IUIN Phases 8–22 End-to-End Integration', () => {
  beforeEach(() => {
    resetAll();
  });

  it('Phase 8: /health, /ready, storage migrations & backup export work cleanly', async () => {
    const app = createApp();
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.phases_active).toContain('22-observability-backup');

    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.checks.sqlite_storage).toBe('ok');
    expect(ready.body.storage.migrations_applied.length).toBeGreaterThanOrEqual(2);

    const backup = await request(app).get('/v1/admin/backup');
    expect(backup.status).toBe(200);
    expect(backup.body.storage_engine).toBe('sqlite-wal');
  });

  it('Phase 1-7 + UAMIE + DOCX/PDF export + Idempotency-Key work end-to-end', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/v1/tasks')
      .set('Idempotency-Key', 'idem-test-001')
      .send({
        title: 'Solar Clinic Microgrid',
        question: 'Design an open-source solar microgrid with battery storage',
        professions: ['Electrical Grid Engineer', 'Energy Economist'],
        execution_mode: 'mock',
        enable_uamie: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.deduplicated).toBe(false);
    const taskId = res.body.task_id;
    expect(res.body.report.model_results).toHaveLength(3);
    expect(res.body.report.uamie.professional_team).toHaveLength(2);

    // Idempotency deduplication check
    const res2 = await request(app)
      .post('/v1/tasks')
      .set('Idempotency-Key', 'idem-test-001')
      .send({ title: 'Ignored', question: 'Ignored' });
    expect(res2.status).toBe(200);
    expect(res2.body.deduplicated).toBe(true);
    expect(res2.body.task_id).toBe(taskId);

    const parseBinary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    // DOCX & PDF binary export checks
    const docx = await request(app).get(`/v1/tasks/${taskId}/export/docx`).buffer(true).parse(parseBinary);
    expect(docx.status).toBe(200);
    expect(docx.headers['content-type']).toContain('wordprocessingml');
    expect(Buffer.from(docx.body).slice(0, 2).toString()).toBe('PK');

    const pdf = await request(app).get(`/v1/tasks/${taskId}/export/pdf`).buffer(true).parse(parseBinary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pdf.body).slice(0, 4).toString()).toBe('%PDF');
  });

  it('Phase 9 & 10: Model Hub selection/benchmark and 10-agent delegation work', async () => {
    const app = createApp();
    const models = await request(app).get('/v1/models');
    expect(models.status).toBe(200);
    expect(models.body.length).toBeGreaterThanOrEqual(4);

    const bench = await request(app).post('/v1/models/hub-model-a/benchmark');
    expect(bench.status).toBe(200);
    expect(bench.body.reachable).toBe(true);

    const selected = await request(app).post('/v1/models/select').send({ strategy: 'latency', count: 2 });
    expect(selected.status).toBe(200);
    expect(selected.body.models).toHaveLength(2);

    const agents = await request(app).get('/v1/agents');
    expect(agents.status).toBe(200);
    expect(agents.body.length).toBeGreaterThanOrEqual(10);

    const secRun = await request(app)
      .post('/v1/agents/agent-security-001/run')
      .send({ title: 'Scan test', question: 'Normal clean task' });
    expect(secRun.status).toBe(200);
    expect(secRun.body.output.prompt_injection_flagged).toBe(false);
  });

  it('Phase 11: Autonomous Workflow pauses at human gate and resumes upon approval', async () => {
    const app = createApp();
    const created = await request(app).post('/v1/workflows').send({
      title: 'Safety Review Workflow',
      objective: 'Evaluate electrical microgrid compliance',
      require_human_approval: true,
    });
    expect(created.status).toBe(200);
    expect(created.body.status).toBe('awaiting_approval');

    const approved = await request(app)
      .post(`/v1/workflows/${created.body.workflow_id}/approve`)
      .send({ step_id: 'step-human-gate', reviewer_id: 'human-expert-001' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('completed');
  });

  it('Phase 12 & 13: Vector RAG document chunking, semantic search, and verification work', async () => {
    const app = createApp();
    const doc = await request(app).post('/v1/knowledge/ingest-document').send({
      title: 'Microgrid Thermal Envelope Guide',
      text: 'Lithium iron phosphate battery racks require passive airflow ventilation and thermal runaway barriers in community microgrids.',
      domain: 'renewable_energy',
    });
    expect(doc.status).toBe(200);
    expect(doc.body.chunks_created).toBe(1);

    const search = await request(app).get('/v1/knowledge/semantic?q=battery+thermal+ventilation');
    expect(search.status).toBe(200);
    expect(search.body.length).toBeGreaterThanOrEqual(1);
    expect(search.body[0].similarity_score).toBeGreaterThan(0);

    const graph = await request(app).get('/v1/knowledge/graph');
    expect(graph.status).toBe(200);
    expect(graph.body.node_count).toBeGreaterThanOrEqual(1);
  });

  it('Phase 14 & 15: Remote worker lease protocol & sandboxed tools work cleanly', async () => {
    const app = createApp();
    const worker = await request(app).post('/v1/workers/register').send({
      name: 'Remote Worker Node',
      region: 'eu-west',
      has_gpu: false,
    });
    expect(worker.status).toBe(200);
    expect(worker.body.worker_token).toBeTruthy();

    const job = await request(app).post('/v1/workers/jobs').send({
      task_id: 'task-lease-1',
      job_type: 'compute_eval',
      payload: { target: 'demo' },
    });
    expect(job.status).toBe(200);

    const lease = await request(app)
      .post(`/v1/workers/${worker.body.worker_id}/lease`)
      .send({ lease_seconds: 60 });
    expect(lease.status).toBe(200);
    expect(lease.body.leased).toBe(true);

    const complete = await request(app)
      .post(`/v1/workers/${worker.body.worker_id}/complete`)
      .send({ job_id: lease.body.job.job_id, success: true, result: { ok: true } });
    expect(complete.status).toBe(200);
    expect(complete.body.status).toBe('completed');

    // Phase 15: Safe calculator tool (no eval!)
    const calc = await request(app)
      .post('/v1/tools/calculator_eval/execute')
      .send({ expression: '(10 + 5) * 4' });
    expect(calc.status).toBe(200);
    expect(calc.body.output.value).toBe(60);

    const badCalc = await request(app)
      .post('/v1/tools/calculator_eval/execute')
      .send({ expression: 'process.exit(1)' });
    expect(badCalc.status).toBe(400);
  });

  it('Phase 16, 17, 18 & 22: Custom domains, Marketplace 2.0 security gate, memory & metrics', async () => {
    const app = createApp();
    // Phase 16: Custom domain registration
    const dom = await request(app).post('/v1/domains').send({
      key: 'ocean_engineering',
      name: 'Ocean & Marine Systems',
      department: 'Technical Engineering Department',
      specializations: ['hydrodynamics', 'offshore_wind'],
      keywords: ['ocean', 'marine', 'offshore'],
      requires_human_oversight: true,
    });
    expect(dom.status).toBe(200);

    // Phase 17: Marketplace unreviewed install blocked, passes after security review
    const pub = await request(app).post('/v1/marketplace').send({
      name: 'Marine Sensor Plugin',
      listing_type: 'tool',
      capabilities: ['ocean_sensing'],
    });
    expect(pub.status).toBe(200);

    const blockedInstall = await request(app).post(`/v1/marketplace/${pub.body.listing_id}/install`);
    expect(blockedInstall.status).toBe(400);

    await request(app).post(`/v1/marketplace/${pub.body.listing_id}/review`).send({ decision: 'passed' });
    const okInstall = await request(app).post(`/v1/marketplace/${pub.body.listing_id}/install`);
    expect(okInstall.status).toBe(200);

    // Phase 18: Scoped memory
    const mem = await request(app).post('/v1/memory').send({
      scope: 'project',
      owner_id: 'proj-alpha',
      key_name: 'design_constraint',
      value: { max_watts: 120 },
      ttl_seconds: 3600,
    });
    expect(mem.status).toBe(200);

    // Phase 22: Metrics & /v2 alias
    const metrics = await request(app).get('/v2/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.body.total_requests).toBeGreaterThan(5);
  });

  it('Connects all 5 departments, 20 domains, UICP & final outcome hub via nodes and synthesizes final_outcome', async () => {
    const app = createApp();
    const wired = await request(app).post('/v1/network/wire-all');
    expect(wired.status).toBe(200);
    expect(wired.body.departments).toBe(5);
    expect(wired.body.domains).toBeGreaterThanOrEqual(20);
    expect(wired.body.total_nodes).toBeGreaterThanOrEqual(45);
    expect(wired.body.total_connections).toBeGreaterThanOrEqual(80);

    const bp = await request(app).get('/v1/blueprint');
    expect(bp.status).toBe(200);
    expect(bp.body.roadmap_phases).toHaveLength(6);
    expect(bp.body.proposed_stack.length).toBeGreaterThanOrEqual(4);

    const net = await request(app).get('/v1/network');
    expect(net.status).toBe(200);
    expect(net.body.nodes.some((n: any) => n.node_id === 'dept-concept-design')).toBe(true);
    expect(net.body.nodes.some((n: any) => n.node_id === 'final-outcome-001')).toBe(true);
    expect(net.body.connections.some((c: any) => c.source_node_id === 'domain-interior-001' && c.target_node_id === 'domain-cafe-001')).toBe(true);

    const taskRes = await request(app).post('/v1/tasks').send({
      title: 'Master Connected Interior + Cafe + Logic Task',
      question: 'Unify interior acoustics, cafe workflow, and low-power RTL sensing.',
      target_domains: ['interior_design', 'cafe_design', 'logic_design'],
      execution_mode: 'mock',
    });
    expect(taskRes.status).toBe(200);
    const report = taskRes.body.report;
    expect(report.final_outcome).toBeTruthy();
    expect(report.final_outcome.connected_pipeline_stages).toHaveLength(6);
    expect(report.final_outcome.action_checklist.length).toBeGreaterThan(0);
    expect(report.reproducibility.participating_nodes).toContain('final-outcome-001');
    expect(report.reproducibility.connections_traversed).toContain('verification-001 -> final-outcome-001');
  });

  it('Aligns with Master Blueprint v1.0 & Master Engineering Spec v1.0 (/api/v1, Phases 0-7, Domain Specializations, UNS discovery)', async () => {
    const app = createApp();

    // /api/v1 compatibility alias & Master Blueprint v1.0 payload
    const bp = await request(app).get('/api/v1/blueprint');
    expect(bp.status).toBe(200);
    expect(bp.body.master_blueprint_version).toBe('1.0');
    expect(bp.body.foundational_decisions).toHaveLength(8);
    expect(bp.body.core_objectives).toHaveLength(14);
    expect(bp.body.engineering_roadmap).toHaveLength(8);
    expect(bp.body.engineering_roadmap[0].phase).toBe(0);
    expect(bp.body.engineering_roadmap[7].phase).toBe(7);
    expect(bp.body.domain_node_template).toHaveLength(10);
    expect(bp.body.model_collaboration_modules).toHaveLength(14);
    expect(bp.body.agent_categories).toHaveLength(10);
    expect(bp.body.central_intelligence_office_roles).toHaveLength(10);
    expect(bp.body.uamie_execution_stages).toHaveLength(20);
    expect(bp.body.completion_matrix.length).toBeGreaterThanOrEqual(12);

    // Full §3.1 domain specializations & §3.3 10-module template
    const doms = await request(app).get('/api/v1/domains');
    expect(doms.status).toBe(200);
    const interior = doms.body.find((d: any) => d.key === 'interior_design');
    const cafe = doms.body.find((d: any) => d.key === 'cafe_design');
    const logic = doms.body.find((d: any) => d.key === 'logic_design');
    expect(interior.specializations).toHaveLength(18);
    expect(cafe.specializations).toHaveLength(20);
    expect(logic.specializations).toHaveLength(19);
    expect(interior.template_modules).toHaveLength(10);

    // UNS node discovery filters
    const filteredNodes = await request(app).get('/api/v1/nodes?protocol_version=0.2&domain=interior_design');
    expect(filteredNodes.status).toBe(200);
    expect(filteredNodes.body.some((n: any) => n.node_id === 'domain-interior-001')).toBe(true);

    // UAMIE v1.0 10-role CIO, feature intelligence & response summary check
    const uamieTask = await request(app).post('/api/v1/tasks').send({
      title: 'UAMIE v1.0 Completeness Verification',
      question: 'Design a smart modular cafe interior with low-power RTL occupancy sensing.',
      professions: ['Interior Architect', 'Embedded Logic Engineer'],
      execution_mode: 'mock',
      enable_uamie: true,
    });
    expect(uamieTask.status).toBe(200);
    expect(uamieTask.body.report.uamie.central_intelligence_office).toHaveLength(10);
    expect(uamieTask.body.report.uamie.feature_intelligence.existing_features.length).toBeGreaterThan(0);
    expect(uamieTask.body.report.uamie.response_summary.next_development_opportunity.length).toBeGreaterThan(10);
  });

  it('Universal Node Mesh: wires all 9 node types + subsystems, auto-wires dynamic additions, traverses full mesh, and upgrades final_outcome on human verification', async () => {
    const app = createApp();

    // 1. Sync full platform node mesh
    const wired = await request(app).post('/v1/network/wire-all');
    expect(wired.status).toBe(200);
    expect(wired.body.synced_categories.models).toBeGreaterThanOrEqual(4);
    expect(wired.body.synced_categories.agents).toBeGreaterThanOrEqual(10);
    expect(wired.body.synced_categories.domains).toBeGreaterThanOrEqual(20);
    expect(wired.body.synced_categories.workers).toBeGreaterThanOrEqual(3);
    expect(wired.body.synced_categories.tools).toBeGreaterThanOrEqual(1);
    for (const nt of ['ai_model', 'ai_agent', 'human', 'research', 'tool', 'compute', 'domain', 'knowledge', 'verification']) {
      expect(wired.body.by_type[nt]).toBeGreaterThanOrEqual(1);
    }

    // 2. Dynamic subsystem registrations auto-create & wire Universal Nodes
    const newModel = await request(app).post('/v1/models').send({
      display_name: 'DeepSeek Open Research 32B',
      provider: 'ollama',
      model_name: 'deepseek-r1:32b',
      capabilities: ['reasoning', 'research'],
    });
    expect(newModel.status).toBe(200);

    const newAgent = await request(app).post('/v1/agents').send({
      name: 'Climate Simulation Agent',
      role: 'Runs atmospheric boundary validation',
      capabilities: ['climate_sim'],
      requires_human_gate: true,
    });
    expect(newAgent.status).toBe(200);

    const newWorker = await request(app).post('/v1/workers/register').send({
      name: 'NodeMesh Edge GPU Worker',
      region: 'ap-south',
      cpu_cores: 8,
      has_gpu: true,
      gpu_memory_gb: 24,
    });
    expect(newWorker.status).toBe(200);

    const pubPlugin = await request(app).post('/v1/marketplace').send({
      name: 'Thermal Acoustic Solver Plugin',
      listing_type: 'tool',
      capabilities: ['thermal_acoustics'],
    });
    expect(pubPlugin.status).toBe(200);
    await request(app).post(`/v1/marketplace/${pubPlugin.body.listing_id}/review`).send({ decision: 'passed' });
    const instPlugin = await request(app).post(`/v1/marketplace/${pubPlugin.body.listing_id}/install`);
    expect(instPlugin.status).toBe(200);

    const net = await request(app).get('/v1/network');
    expect(net.status).toBe(200);
    const nodeIds = new Set((net.body.nodes || []).map((n: any) => n.node_id));
    expect(nodeIds.has('node-user-001')).toBe(true);
    expect(nodeIds.has('tool-registry-001')).toBe(true);
    expect(nodeIds.has('memory-hub-001')).toBe(true);
    expect(nodeIds.has('gemini-cloud-001')).toBe(true);
    expect(nodeIds.has(newModel.body.node_id)).toBe(true);
    expect(nodeIds.has(newAgent.body.agent_id)).toBe(true);
    expect(nodeIds.has(newWorker.body.worker_id)).toBe(true);
    expect(nodeIds.has(`mkt-node-${pubPlugin.body.listing_id}`)).toBe(true);

    // 3. Seed scoped memory + execute collaborative task across full connected mesh
    await request(app).post('/v1/memory').send({
      scope: 'global',
      owner_id: 'iuin',
      key_name: 'thermal_standard',
      value: { min_ventilation_ach: 6 },
    });

    const taskRes = await request(app).post('/v1/tasks').send({
      title: 'Full Mesh Connected Architecture Synthesis',
      question: 'Synthesize software data analytics, Python coding verification, and acoustic cafe design into a verified architecture.',
      target_domains: ['cafe_design', 'software_engineering'],
      execution_mode: 'mock',
    });
    expect(taskRes.status).toBe(200);
    const report = taskRes.body.report;
    const participants: string[] = report.reproducibility.participating_nodes;
    expect(participants).toContain('agent-security-001');
    expect(participants).toContain('agent-reasoning-001');
    expect(participants).toContain('agent-verification-001');
    expect(participants).toContain('agent-orchestrator-001');
    expect(participants).toContain('tool-registry-001');
    expect(participants).toContain('memory-hub-001');
    expect(participants).toContain(`mkt-node-${pubPlugin.body.listing_id}`);
    expect(participants).toContain('final-outcome-001');
    expect(report.final_outcome.status).toBe('READY_FOR_HUMAN_EXPERT_REVIEW');

    // 4. Human expert verifies linked knowledge record -> final_outcome upgrades to VERIFIED_FINAL_OUTCOME
    const verifyRes = await request(app)
      .post(`/v1/knowledge/${report.knowledge.record_id}/verify`)
      .send({
        status: 'HUMAN_REVIEWED',
        reviewer_node_id: 'human-expert-001',
        review_notes: 'All safety and engineering checks passed.',
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.final_outcome.status).toBe('VERIFIED_FINAL_OUTCOME');

    const refreshedTask = await request(app).get(`/v1/tasks/${report.task_id}`);
    expect(refreshedTask.status).toBe(200);
    expect(refreshedTask.body.report.human_review_status).toBe('HUMAN_REVIEWED');
    expect(refreshedTask.body.report.final_outcome.status).toBe('VERIFIED_FINAL_OUTCOME');
    expect(refreshedTask.body.report.final_outcome.connected_pipeline_stages[4].status).toBe('completed');
    expect(refreshedTask.body.report.final_outcome.connected_pipeline_stages[5].status).toBe('verified');
    expect(
      refreshedTask.body.report.uicp_trace.some(
        (env: any) => env.message_type === 'RESULT_SUBMITTED' && env.target_node_id === 'final-outcome-001'
      )
    ).toBe(true);

    // 5. Direct finalize endpoint works & uninstall removes marketplace node
    const taskRes2 = await request(app).post('/v1/tasks').send({
      title: 'Direct Finalize Outcome Check',
      question: 'Verify direct task finalization path.',
      execution_mode: 'mock',
    });
    expect(taskRes2.status).toBe(200);
    const finalizedRes = await request(app)
      .post(`/v1/tasks/${taskRes2.body.task_id}/finalize`)
      .send({ status: 'HUMAN_REVIEWED', review_notes: 'Direct signoff' });
    expect(finalizedRes.status).toBe(200);
    expect(finalizedRes.body.report.final_outcome.status).toBe('VERIFIED_FINAL_OUTCOME');

    const uninst = await request(app).delete(`/v1/marketplace/${pubPlugin.body.listing_id}/install`);
    expect(uninst.status).toBe(200);
    const netAfter = await request(app).get('/v1/network');
    expect(netAfter.body.nodes.some((n: any) => n.node_id === `mkt-node-${pubPlugin.body.listing_id}`)).toBe(false);
  });

  it('Document 04 REST APIs (/api/v1/nodes/:id/capabilities, /capabilities, /tasks/:id/results, /knowledge/documents|search|review, /verification/*) work cleanly', async () => {
    const app = createApp();

    const capCreate = await request(app).post('/api/v1/capabilities').send({
      name: 'thermal_cfd',
      version: '1.0',
      description: 'Computational fluid dynamics airflow verification',
      supported_operations: ['airflow_eval'],
    });
    expect(capCreate.status).toBe(200);
    expect(capCreate.body.name).toBe('thermal_cfd');

    const nodeCaps = await request(app).get('/api/v1/nodes/model-a/capabilities');
    expect(nodeCaps.status).toBe(200);
    expect(nodeCaps.body.node_id).toBe('model-a');
    expect(nodeCaps.body.schemas.length).toBeGreaterThan(0);

    const taskRes = await request(app).post('/api/v1/tasks').send({
      title: 'Doc04 Results Check',
      question: 'Verify REST /tasks/:id/results and /verification endpoints.',
      execution_mode: 'mock',
    });
    expect(taskRes.status).toBe(200);

    const results = await request(app).get(`/api/v1/tasks/${taskRes.body.task_id}/results`);
    expect(results.status).toBe(200);
    expect(results.body.model_results).toHaveLength(3);
    expect(results.body.final_outcome).toBeTruthy();

    const doc = await request(app).post('/api/v1/knowledge/documents').send({
      title: 'Doc04 Knowledge Document',
      text: 'Standardized UICP v0.2 capability routing ensures reproducible execution across distributed model nodes.',
      domain: 'software_engineering',
    });
    expect(doc.status).toBe(200);

    const search = await request(app).get('/api/v1/knowledge/search?q=UICP+capability&mode=semantic');
    expect(search.status).toBe(200);
    expect(search.body.length).toBeGreaterThanOrEqual(1);

    const verReq = await request(app).post('/api/v1/verification/requests').send({
      title: 'Independent Safety Claim Check',
      content: 'Airflow exchange meets 6 ACH baseline',
      claims: ['Airflow >= 6 ACH verified'],
      task_id: taskRes.body.task_id,
    });
    expect(verReq.status).toBe(200);

    const verGet = await request(app).get(`/api/v1/verification/${verReq.body.verification_id}`);
    expect(verGet.status).toBe(200);
    expect(verGet.body.evidence.length).toBe(1);

    const verRev = await request(app)
      .post(`/api/v1/verification/${verReq.body.verification_id}/review`)
      .send({ status: 'HUMAN_REVIEWED', review_notes: 'Approved via Doc04 API' });
    expect(verRev.status).toBe(200);
    expect(verRev.body.final_outcome.status).toBe('VERIFIED_FINAL_OUTCOME');
  });
});




