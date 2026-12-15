import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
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
import { getEventBus, resetEventBusForTests } from '../src/events.js';
import { getPluginSandbox } from '../src/sandbox.js';

function resetAll() {
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.NODE_ENV = 'test';
  process.env.REQUIRE_API_KEY = 'false';
  delete process.env.STRICT_WASM_SANDBOX;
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

describe('IUIN Evolution Stages E1, E2 & E3', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    delete process.env.STRICT_WASM_SANDBOX;
  });

  it('E1: Maintains SHA-256 hash-chained audit logs and detects database tampering', async () => {
    const app = createApp();

    const taskRes = await request(app).post('/v1/tasks').send({
      title: 'Audit Chain Check',
      question: 'Verify cryptographic audit hash chain continuity',
      execution_mode: 'mock',
      enable_uamie: false,
    });
    expect(taskRes.status).toBe(200);

    const okVerify = await request(app).get('/v1/audit/verify');
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.valid).toBe(true);
    expect(okVerify.body.checked_count).toBeGreaterThanOrEqual(1);
    expect(okVerify.body.head_hash).toBeTruthy();

    // Tamper directly with an audit event payload in SQLite
    const db = getDb();
    const row = db
      .prepare('SELECT id, event_id, data_json FROM audit_events WHERE event_hash IS NOT NULL LIMIT 1')
      .get() as { id: number; event_id: string; data_json: string };
    const parsed = JSON.parse(row.data_json);
    parsed.detail = 'TAMPERED_DETAIL';
    db.prepare('UPDATE audit_events SET data_json = ? WHERE id = ?').run(JSON.stringify(parsed), row.id);

    const tamperedVerify = await request(app).get('/v1/audit/verify');
    expect(tamperedVerify.status).toBe(200);
    expect(tamperedVerify.body.valid).toBe(false);
    expect(tamperedVerify.body.broken_at_event_id).toBe(row.event_id);
  });

  it('E1: Accepts async POST /v1/tasks (202), emits task.progress events, and completes', async () => {
    const app = createApp();
    const observed: Array<{ type: string; target_id: string }> = [];
    const listener = (evt: { type: string; target_id: string }) => {
      observed.push(evt);
    };
    getEventBus().on('iuin_event', listener);

    const accepted = await request(app).post('/v1/tasks').send({
      title: 'Async Microgrid Research',
      question: 'Design resilient edge microgrid telemetry',
      execution_mode: 'mock',
      enable_uamie: false,
      async: true,
    });
    expect(accepted.status).toBe(202);
    expect(accepted.body.status).toBe('running');
    expect(accepted.body.links.events).toContain(`/v1/events/stream?task_id=${accepted.body.task_id}`);

    const taskId = accepted.body.task_id;
    let finalReport: any = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const poll = await request(app).get(`/v1/tasks/${taskId}`);
      if (poll.status === 200 && poll.body.status !== 'running') {
        finalReport = poll.body;
        break;
      }
    }
    getEventBus().off('iuin_event', listener);

    expect(finalReport).toBeTruthy();
    expect(finalReport.status).toBe('completed');
    expect(finalReport.report.model_results).toHaveLength(3);

    const taskEvents = observed.filter((e) => e.target_id === taskId);
    expect(taskEvents.some((e) => e.type === 'task.accepted')).toBe(true);
    expect(taskEvents.some((e) => e.type === 'task.progress')).toBe(true);
    expect(taskEvents.some((e) => e.type === 'task.completed')).toBe(true);
  });

  it('E2: Records persistent model_telemetry with latency, tokens & cost and supports strategy routing', async () => {
    const app = createApp();

    const res = await request(app).post('/v1/tasks').send({
      title: 'Cost-Optimized Telemetry Test',
      question: 'Evaluate distributed open-source research consensus',
      execution_mode: 'mock',
      selection_strategy: 'cost',
      enable_uamie: false,
    });
    expect(res.status).toBe(200);
    expect(res.body.report.model_results).toHaveLength(3);
    for (const mr of res.body.report.model_results) {
      expect(mr.prompt_tokens).toBeGreaterThan(0);
      expect(mr.completion_tokens).toBeGreaterThan(0);
      expect(typeof mr.estimated_cost_usd).toBe('number');
    }

    const telemetryAll = await request(app).get('/v1/models/telemetry');
    expect(telemetryAll.status).toBe(200);
    expect(telemetryAll.body.summary.total_runs).toBeGreaterThanOrEqual(3);
    expect(telemetryAll.body.summary.total_prompt_tokens).toBeGreaterThan(0);
    expect(telemetryAll.body.summary.p95_latency_ms).toBeGreaterThanOrEqual(0);

    const telemetryOne = await request(app).get('/v1/models/hub-model-a/telemetry');
    expect(telemetryOne.status).toBe(200);
    expect(telemetryOne.body.summary.total_runs).toBeGreaterThanOrEqual(1);
  });

  it('E3: Enforces agent allowed_tools permissions and multi-agent human gates', async () => {
    const app = createApp();

    // Authorized tool execution
    const okToolLoop = await request(app)
      .post('/v1/agents/agent-data-001/execute-with-tools')
      .send({
        task: { title: 'Sizing Calculation' },
        tool_calls: [{ tool_id: 'calculator_eval', input: { expression: '12 * 15 + 20' } }],
      });
    expect(okToolLoop.status).toBe(200);
    expect(okToolLoop.body.tool_results).toHaveLength(1);
    expect(okToolLoop.body.tool_results[0].output.value).toBe(200);

    // Unauthorized tool privilege escalation attempt
    const deniedToolLoop = await request(app)
      .post('/v1/agents/agent-data-001/execute-with-tools')
      .send({
        task: { title: 'Unauthorized Fetch' },
        tool_calls: [{ tool_id: 'http_fetch_guarded', input: { url: 'https://example.com' } }],
      });
    expect(deniedToolLoop.status).toBe(403);
    expect(deniedToolLoop.body.detail).toContain('Tool permission denied');

    // Multi-agent delegation chain pauses at gated verification agent unless approved
    const haltedChain = await request(app)
      .post('/v1/agents/workflow')
      .send({
        initial_task: { title: 'Safety Review Pipeline', question: 'Check battery thermal margin' },
        steps: [
          { agent_id: 'agent-planning-001' },
          { agent_id: 'agent-verification-001' },
        ],
        approve_human_gates: false,
      });
    expect(haltedChain.status).toBe(200);
    expect(haltedChain.body.status).toBe('awaiting_human_approval');
    expect(haltedChain.body.halted_at_agent_id).toBe('agent-verification-001');
    expect(haltedChain.body.steps).toHaveLength(1);

    const approvedChain = await request(app)
      .post('/v1/agents/workflow')
      .send({
        initial_task: { title: 'Safety Review Pipeline', question: 'Check battery thermal margin' },
        steps: [
          { agent_id: 'agent-planning-001' },
          { agent_id: 'agent-verification-001' },
        ],
        approve_human_gates: true,
      });
    expect(approvedChain.status).toBe(200);
    expect(approvedChain.body.status).toBe('completed');
    expect(approvedChain.body.steps).toHaveLength(2);
  });

  it('E3: Hardens node:vm plugin sandbox against Reflect/Proxy/timers and enforces STRICT_WASM_SANDBOX', async () => {
    const app = createApp();

    const scanReflect = await request(app)
      .post('/v1/sandbox/validate')
      .send({ code: 'return Reflect.ownKeys(this);' });
    expect(scanReflect.status).toBe(200);
    expect(scanReflect.body.clean).toBe(false);
    expect(scanReflect.body.findings).toContain('reflect_proxy_access');

    const scanTimers = await request(app)
      .post('/v1/sandbox/validate')
      .send({ code: 'setTimeout(() => {}, 10); return { ok: true };' });
    expect(scanTimers.status).toBe(200);
    expect(scanTimers.body.clean).toBe(false);
    expect(scanTimers.body.findings).toContain('timer_access');

    // Clean plugin runs inside node:vm isolated context inside worker thread
    const vmOk = await getPluginSandbox().executeIsolatedJs({
      code: 'const hasGlobal = typeof process !== "undefined"; console.log("vm-ok"); return { sum: Number(input.a) + Number(input.b), hasGlobal };',
      input: { a: 8, b: 13 },
    });
    expect(vmOk.status).toBe('completed');
    expect(vmOk.output).toEqual({ sum: 21, hasGlobal: false });
    expect(vmOk.logs).toContain('vm-ok');

    // Named run(input) plugin entrypoint (used by Control Center View 8 default snippet)
    const runFnRes = await request(app)
      .post('/v1/sandbox/js')
      .send({
        code: 'function run(input) { return { sum: Number(input.a || 0) + Number(input.b || 0) }; } // trailing comment',
        input: { a: 19, b: 23 },
      });
    expect(runFnRes.status).toBe(200);
    expect(runFnRes.body.status).toBe('completed');
    expect(runFnRes.body.output).toEqual({ sum: 42 });

    const asyncRunFnRes = await request(app)
      .post('/v1/sandbox/js')
      .send({
        code: 'async function run(input, console) { console.log("async-run"); return { product: Number(input.a) * Number(input.b) }; }',
        input: { a: 6, b: 7 },
      });
    expect(asyncRunFnRes.status).toBe(200);
    expect(asyncRunFnRes.body.status).toBe('completed');
    expect(asyncRunFnRes.body.output).toEqual({ product: 42 });
    expect(asyncRunFnRes.body.logs).toContain('async-run');

    // Control Center HTML default #pluginCodeInput executes cleanly via /v1/sandbox/js & /v1/sandbox/wasm
    const uiHtml = await request(app).get('/');
    expect(uiHtml.status).toBe(200);
    const match = uiHtml.text.match(/<textarea id="pluginCodeInput"[^>]*>([\s\S]*?)<\/textarea>/);
    expect(match).not.toBeNull();
    const uiPluginCode = match![1].trim();
    const uiValidate = await request(app).post('/v1/sandbox/validate').send({ code: uiPluginCode });
    expect(uiValidate.body.clean).toBe(true);
    const uiJsExec = await request(app).post('/v1/sandbox/js').send({ code: uiPluginCode, input: { a: 19, b: 23 } });
    expect(uiJsExec.status).toBe(200);
    expect(uiJsExec.body.status).toBe('completed');
    expect(uiJsExec.body.output).toEqual({ sum: 42 });
    const uiWasmExec = await request(app).post('/v1/sandbox/wasm').send({
      wasm_base64: 'AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=',
      export_fn: 'add',
      args: [19, 23],
    });
    expect(uiWasmExec.status).toBe(200);
    expect(uiWasmExec.body.output).toBe(42);

    // STRICT_WASM_SANDBOX blocks JS execution
    process.env.STRICT_WASM_SANDBOX = 'true';
    const strictBlocked = await getPluginSandbox().executeIsolatedJs({
      code: 'return { ok: true };',
      input: {},
    });
    expect(strictBlocked.status).toBe('blocked');
    expect(strictBlocked.error).toContain('STRICT_WASM_SANDBOX');
  });
});
