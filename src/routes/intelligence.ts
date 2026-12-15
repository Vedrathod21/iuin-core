import { Express, Request, Response } from 'express';
import { z } from 'zod';
import { UNIVERSAL_DOMAIN_NODE_TEMPLATE } from '../registry.js';
import { getModelHub } from '../modelHub.js';
import { getAgentRouter } from '../agents.js';
import { getWorkflowEngine } from '../workflows.js';
import { getToolRegistry } from '../tools.js';
import { getDomainRouter } from '../domains.js';
import { rbacGuard } from '../security.js';
import { applyPaginationResponse } from '../pagination.js';
import {
  runAutonomousCritiqueLoop,
  getCritiqueSession,
  listCritiqueSessions,
  approveCritiqueSession,
} from '../critique.js';
import { tenantIdOf } from './helpers.js';

export function registerIntelligenceRoutes(app: Express): void {
  // Model Hub
  app.get('/v1/models', rbacGuard('readonly'), (req: Request, res: Response) => {
    const hub = getModelHub();
    res.json(
      hub.list({
        provider: req.query.provider as any,
        capability: req.query.capability as string | undefined,
      })
    );
  });

  app.post('/v1/models', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      display_name: z.string().min(2).max(120),
      provider: z.enum(['gemini', 'openai_compatible', 'ollama', 'mock']),
      model_name: z.string().min(1).max(120),
      node_id: z.string().max(80).optional(),
      base_url: z.string().url().optional(),
      capabilities: z.array(z.string()).optional(),
      cost_per_1k_tokens: z.number().min(0).optional(),
      quality_score: z.number().min(0).max(1).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const created = getModelHub().register(parsed.data);
      res.json(created);
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.post('/v1/models/select', rbacGuard('readonly'), (req: Request, res: Response) => {
    const body = req.body || {};
    const selected = getModelHub().selectModels({
      strategy: body.strategy || 'balanced',
      capability: body.capability,
      count: body.count,
    });
    res.json({ strategy: body.strategy || 'balanced', models: selected });
  });

  app.get('/v1/models/telemetry', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100));
    res.json(getModelHub().getTelemetry(undefined, limit));
  });

  app.get('/v1/models/:model_id/telemetry', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100));
    res.json(getModelHub().getTelemetry(req.params.model_id, limit));
  });

  app.post('/v1/models/:model_id/benchmark', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const bench = await getModelHub().benchmark(req.params.model_id);
      res.json(bench);
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // Specialized Agents & Multi-Agent Delegation
  app.get('/v1/agents', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getAgentRouter().listAgents());
  });

  app.post('/v1/agents', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(2).max(100),
      role: z.string().min(2).max(200),
      capabilities: z.array(z.string()).min(1),
      allowed_tools: z.array(z.string()).optional(),
      requires_human_gate: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const agent = getAgentRouter().registerAgent(parsed.data);
    res.json({ agent_id: agent.agent_id, name: agent.name, role: agent.role, capabilities: agent.capabilities });
  });

  app.post('/v1/agents/plan', rbacGuard('operator'), async (req: Request, res: Response) => {
    const router = getAgentRouter();
    const title = (req.query.title as string) || req.body?.title || 'Untitled';
    const question = (req.query.question as string) || req.body?.question || '';
    const constraints = Array.isArray(req.body?.constraints) ? req.body.constraints : [];
    res.json(await router.runPlanning({ title, question, constraints }));
  });

  app.post('/v1/agents/research', rbacGuard('operator'), async (req: Request, res: Response) => {
    const title = (req.query.title as string) || req.body?.title || '';
    const question = (req.query.question as string) || req.body?.question || '';
    res.json(await getAgentRouter().runResearch({ title, question }));
  });

  app.post('/v1/agents/delegate', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const { from_agent_id, to_agent_id, task } = req.body || {};
      if (!from_agent_id || !to_agent_id) return res.status(400).json({ detail: 'from_agent_id and to_agent_id required' });
      res.json(await getAgentRouter().delegate(from_agent_id, to_agent_id, task || {}));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  app.post('/v1/agents/workflow', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      steps: z
        .array(
          z.object({
            agent_id: z.string().min(1).max(120),
            task: z.record(z.string(), z.any()).optional(),
            tool_calls: z
              .array(
                z.object({
                  tool_id: z.string().min(1).max(80),
                  input: z.record(z.string(), z.any()).optional(),
                })
              )
              .max(10)
              .optional(),
          })
        )
        .min(1)
        .max(10),
      initial_task: z.record(z.string(), z.any()).optional(),
      approve_human_gates: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const result = await getAgentRouter().delegateChain(parsed.data.steps, {
        initial_task: parsed.data.initial_task,
        approve_human_gates: parsed.data.approve_human_gates,
        tenantId: tenantIdOf(req),
      });
      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 400).json({ detail: err?.message || String(err) });
    }
  });

  app.post('/v1/agents/:agent_id/execute-with-tools', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      task: z.record(z.string(), z.any()).optional(),
      tool_calls: z
        .array(
          z.object({
            tool_id: z.string().min(1).max(80),
            input: z.record(z.string(), z.any()).optional(),
          })
        )
        .max(10)
        .optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const result = await getAgentRouter().executeWithTools(
        req.params.agent_id,
        parsed.data.task || req.body || {},
        parsed.data.tool_calls || [],
        { tenantId: tenantIdOf(req) }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 400).json({ detail: err?.message || String(err) });
    }
  });

  app.post('/v1/agents/critique', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(2).max(300),
      question: z.string().min(2).max(4000),
      context: z.string().max(3000).optional(),
      task_id: z.string().max(120).optional(),
      proposer_agent_id: z.string().max(120).optional(),
      critic_agent_ids: z.array(z.string().min(1).max(120)).max(6).optional(),
      max_rounds: z.number().int().min(1).max(5).optional(),
      consensus_threshold: z.number().min(0.5).max(0.99).optional(),
      require_human_gate: z.boolean().optional(),
      execution_mode: z.enum(['gemini', 'mock', 'external']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const session = await runAutonomousCritiqueLoop({
        ...parsed.data,
        tenant_id: tenantIdOf(req),
      });
      res.status(201).json(session);
    } catch (err: any) {
      res.status(500).json({ detail: err?.message || String(err) });
    }
  });

  app.get('/v1/agents/critique', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const sessions = await listCritiqueSessions(tenantIdOf(req), 200);
    res.json(
      applyPaginationResponse(
        res,
        req,
        sessions,
        50,
        (s) => s.updated_at || s.created_at,
        (s) => s.session_id
      )
    );
  });

  app.get('/v1/agents/critique/:session_id', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const session = await getCritiqueSession(req.params.session_id, tenantIdOf(req));
    if (!session) return res.status(404).json({ detail: 'Critique session not found' });
    res.json(session);
  });

  app.post('/v1/agents/critique/:session_id/approve', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    const schema = z.object({
      approved: z.boolean().optional(),
      notes: z.string().max(2000).optional(),
      reviewer_id: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const updated = await approveCritiqueSession(req.params.session_id, {
      approved: parsed.data.approved !== false,
      reviewer_id: parsed.data.reviewer_id || req.auth?.actor_id || 'human-expert-001',
      notes: parsed.data.notes,
      tenant_id: tenantIdOf(req),
    });
    if (!updated) return res.status(404).json({ detail: 'Critique session not found' });
    res.json(updated);
  });

  app.post('/v1/agents/:agent_id/run', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      res.json(await getAgentRouter().runAgent(req.params.agent_id, req.body || {}));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // Autonomous DAG Workflows
  app.get('/v1/workflows', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const items = await getWorkflowEngine().listAsync(tenantIdOf(req));
    res.json(
      applyPaginationResponse(res, req, items, 50, (w: any) => w.updated_at || w.created_at, (w: any) => w.workflow_id)
    );
  });

  app.get('/v1/workflows/:workflow_id', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const wf = await getWorkflowEngine().getAsync(req.params.workflow_id, tenantIdOf(req));
    if (!wf) return res.status(404).json({ detail: 'Workflow not found' });
    res.json(wf);
  });

  app.post('/v1/workflows', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(2).max(200),
      objective: z.string().min(2).max(4000),
      require_human_approval: z.boolean().optional(),
      auto_run: z.boolean().optional(),
      custom_steps: z.array(z.any()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getWorkflowEngine().createWorkflow({ ...parsed.data, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/workflows/:workflow_id/approve', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    try {
      const existing = await getWorkflowEngine().getAsync(req.params.workflow_id, tenantIdOf(req));
      if (!existing) return res.status(404).json({ detail: 'Workflow not found' });
      const stepId = req.body?.step_id || 'step-human-gate';
      const reviewerId = req.body?.reviewer_id || req.auth?.actor_id || 'human-expert-001';
      res.json(await getWorkflowEngine().approveStep(req.params.workflow_id, stepId, reviewerId));
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.post('/v1/workflows/:workflow_id/resume', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const existing = await getWorkflowEngine().getAsync(req.params.workflow_id, tenantIdOf(req));
      if (!existing) return res.status(404).json({ detail: 'Workflow not found' });
      res.json(await getWorkflowEngine().executeReadyWaves(req.params.workflow_id));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // Universal Tools
  app.get('/v1/tools', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getToolRegistry().list());
  });

  app.post('/v1/tools/:tool_id/execute', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const result = await getToolRegistry().execute(req.params.tool_id, req.body, req.auth?.actor_id || 'api-caller');
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  // Universal & Specialized Domains (async dual-repo parity)
  app.get('/v1/domains', rbacGuard('readonly'), async (_req: Request, res: Response) => {
    const domains = await getDomainRouter().listDomainsAsync();
    res.json(
      domains.map((d) => ({
        domain_id: d.domain_id,
        key: d.key,
        name: d.name,
        team_tier: d.team_tier,
        department: d.department,
        specializations: d.specializations,
        capabilities: d.capabilities,
        related_domains: d.related_domains || [],
        template_modules: d.template_modules || UNIVERSAL_DOMAIN_NODE_TEMPLATE,
        requires_human_oversight: Boolean(d.requires_human_oversight),
      }))
    );
  });

  app.post('/v1/domains', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      key: z.string().min(2).max(60),
      name: z.string().min(2).max(120),
      department: z.string().min(2).max(120),
      specializations: z.array(z.string()).min(1),
      keywords: z.array(z.string()).min(1),
      related_domains: z.array(z.string()).optional(),
      requires_human_oversight: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const d = getDomainRouter().registerDomain(parsed.data);
    res.json({ domain_id: d.domain_id, key: d.key, name: d.name, department: d.department });
  });

  const handleRunDomain = async (req: Request, res: Response) => {
    const title = (req.query.title as string) || req.body?.title || '';
    const question = (req.query.question as string) || req.body?.question || '';
    const context = (req.query.context as string) || req.body?.context || '';
    res.json(await getDomainRouter().runDomain(req.params.domain_key, { title, question, context }));
  };
  app.post('/v1/domains/:domain_key/run', rbacGuard('operator'), handleRunDomain);
  app.post('/v1/domains/:domain_key/evaluate', rbacGuard('operator'), handleRunDomain);
}
