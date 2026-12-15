import { SubtaskInfo, NodeType } from './types.js';
import { secureId, detectPromptInjection, sanitizeUntrustedText } from './security.js';
import { getAuditLog, getNodeRegistry } from './registry.js';
import { getToolRegistry } from './tools.js';

export interface AgentResult {
  agent_id: string;
  agent_name?: string;
  status: string;
  output: Record<string, any>;
  subtasks?: SubtaskInfo[];
  delegations?: Array<{ target_agent_id: string; reason: string }>;
  notes: string[];
  latency_ms?: number;
}

export interface AgentDescriptor {
  agent_id: string;
  name: string;
  role: string;
  capabilities: string[];
  allowed_tools: string[];
  requires_human_gate: boolean;
  runs_completed: number;
  status: 'active' | 'busy' | 'suspended';
  execute(task: Record<string, any>): Promise<AgentResult>;
}

export class PlanningAgent implements AgentDescriptor {
  agent_id = 'agent-planning-001';
  name = 'Planning Agent';
  role = 'Task decomposition & dependency DAG planner';
  capabilities = ['planning_agent', 'logical_analysis', 'workflow_generation'];
  allowed_tools = ['knowledge_rag_search'];
  requires_human_gate = false;
  runs_completed = 0;
  status: 'active' = 'active';

  async execute(task: {
    title?: string;
    question?: string;
    description?: string;
    constraints?: string[];
  }): Promise<AgentResult> {
    const t0 = Date.now();
    const question = sanitizeUntrustedText(task.question || task.description || '', 2000);
    const constraints = Array.isArray(task.constraints) ? task.constraints : [];

    const baseId = secureId('st').slice(-6);
    const subtasks: SubtaskInfo[] = [
      {
        subtask_id: `st-${baseId}-01`,
        title: 'Independent research analysis',
        description: `Analyse: ${question.slice(0, 120)}`,
        required_capability: 'scientific_research',
        depends_on: [],
        priority: 'high',
      },
      {
        subtask_id: `st-${baseId}-02`,
        title: 'Risk and limitation identification',
        description: 'Identify technical risks, constraints and limitations',
        required_capability: 'logical_analysis',
        depends_on: [],
        priority: 'high',
      },
      {
        subtask_id: `st-${baseId}-03`,
        title: 'Evidence and verification preparation',
        description: 'Extract claims and prepare verification notes',
        required_capability: 'verification',
        depends_on: [`st-${baseId}-01`],
        priority: 'normal',
      },
      {
        subtask_id: `st-${baseId}-04`,
        title: 'Synthesis and report generation',
        description: 'Combine findings into structured report',
        required_capability: 'summarization',
        depends_on: [`st-${baseId}-01`, `st-${baseId}-02`, `st-${baseId}-03`],
        priority: 'high',
      },
    ];

    if (constraints.length > 0) {
      subtasks.push({
        subtask_id: `st-${baseId}-05`,
        title: 'Constraint compliance check',
        description: `Verify constraints: ${constraints.slice(0, 3).join('; ')}`,
        required_capability: 'logical_analysis',
        depends_on: [`st-${baseId}-04`],
        priority: 'normal',
      });
    }

    this.runs_completed += 1;
    return {
      agent_id: this.agent_id,
      agent_name: this.name,
      status: 'completed',
      output: {
        plan_id: secureId('plan'),
        strategy: 'parallel_research_then_synthesize',
        subtask_count: subtasks.length,
      },
      subtasks,
      delegations: [
        { target_agent_id: 'agent-research-001', reason: 'Execute literature & baseline framing' },
        { target_agent_id: 'agent-security-001', reason: 'Screen task constraints and prompt boundaries' },
      ],
      notes: [
        'Deterministic DAG decomposition; combine with Gemini Live mode for dynamic reasoning.',
      ],
      latency_ms: Date.now() - t0,
    };
  }
}

export class ResearchAgent implements AgentDescriptor {
  agent_id = 'agent-research-001';
  name = 'Research Agent';
  role = 'Structured evidence framing & risk extraction';
  capabilities = ['research_agent', 'scientific_research'];
  allowed_tools = ['knowledge_rag_search', 'http_fetch_guarded'];
  requires_human_gate = false;
  runs_completed = 0;
  status: 'active' = 'active';

  async execute(task: {
    title?: string;
    question?: string;
    description?: string;
  }): Promise<AgentResult> {
    const t0 = Date.now();
    const title = sanitizeUntrustedText(task.title || '', 200);
    const question = sanitizeUntrustedText(task.question || task.description || '', 1200);

    this.runs_completed += 1;
    return {
      agent_id: this.agent_id,
      agent_name: this.name,
      status: 'completed',
      output: {
        title,
        question,
        findings: [
          'Multi-model collaboration reduces single-point cognitive failure.',
          'Capability-based routing enables specialized subtask execution.',
          'Evidence provenance is required before knowledge ingestion.',
        ],
        risks: [
          'Unverified claims can pollute shared knowledge stores.',
          'Agent loops without human checkpoints risk runaway cost.',
        ],
        recommendations: [
          'Require evidence records for every high-confidence claim.',
          'Insert human review gates for safety-critical outputs.',
        ],
        evidence_status: 'UNVERIFIED',
        method: 'structured_research_agent',
      },
      delegations: [{ target_agent_id: 'agent-verification-001', reason: 'Assess claims before ingestion' }],
      notes: ['Baseline research synthesis; attach external sources via Knowledge RAG or Human Verification.'],
      latency_ms: Date.now() - t0,
    };
  }
}

class SpecializedAgent implements AgentDescriptor {
  agent_id: string;
  name: string;
  role: string;
  capabilities: string[];
  allowed_tools: string[];
  requires_human_gate: boolean;
  runs_completed = 0;
  status: 'active' = 'active';
  private handler: (task: Record<string, any>) => Record<string, any>;

  constructor(cfg: {
    agent_id: string;
    name: string;
    role: string;
    capabilities: string[];
    allowed_tools: string[];
    requires_human_gate?: boolean;
    handler: (task: Record<string, any>) => Record<string, any>;
  }) {
    this.agent_id = cfg.agent_id;
    this.name = cfg.name;
    this.role = cfg.role;
    this.capabilities = cfg.capabilities;
    this.allowed_tools = cfg.allowed_tools;
    this.requires_human_gate = Boolean(cfg.requires_human_gate);
    this.handler = cfg.handler;
  }

  async execute(task: Record<string, any>): Promise<AgentResult> {
    const t0 = Date.now();
    this.runs_completed += 1;
    return {
      agent_id: this.agent_id,
      agent_name: this.name,
      status: 'completed',
      output: this.handler(task),
      notes: [`Executed ${this.name} with controlled tool permissions: [${this.allowed_tools.join(', ')}]`],
      latency_ms: Date.now() - t0,
    };
  }
}

export class AgentRouter {
  private agents = new Map<string, AgentDescriptor>();
  private planningAgent = new PlanningAgent();
  private researchAgent = new ResearchAgent();

  constructor() {
    const defaults: AgentDescriptor[] = [
      this.planningAgent,
      this.researchAgent,
      new SpecializedAgent({
        agent_id: 'agent-orchestrator-001',
        name: 'Master Orchestrator Agent',
        role: 'Coordinates multi-agent delegation, workflows, and cross-model arbitration',
        capabilities: ['orchestration', 'delegation', 'workflow_control'],
        allowed_tools: ['knowledge_rag_search', 'doc_exporter'],
        handler: (t) => ({
          objective: t.title || 'Untitled',
          delegation_plan: ['agent-planning-001', 'agent-research-001', 'agent-verification-001', 'agent-security-001'],
          checkpoint_policy: 'human_gate_on_high_risk',
        }),
      }),
      new SpecializedAgent({
        agent_id: 'agent-reasoning-001',
        name: 'Reasoning & First-Principles Agent',
        role: 'Analyzes assumptions, causal chains, and quantitative trade-offs',
        capabilities: ['logical_analysis', 'first_principles', 'tradeoff_analysis'],
        allowed_tools: ['calculator_eval'],
        handler: (t) => ({
          premise: t.question || t.title || '',
          reasoning_checks: ['Identify implicit boundary conditions', 'Separate established facts from estimates'],
        }),
      }),
      new SpecializedAgent({
        agent_id: 'agent-coding-001',
        name: 'Coding & Architecture Agent',
        role: 'Evaluates APIs, data schemas, and static code safety',
        capabilities: ['code_review', 'api_design', 'schema_design'],
        allowed_tools: ['code_analyzer', 'json_transform'],
        handler: (t) => ({
          target: t.title || 'Module',
          architecture_notes: ['Enforce typed validation boundaries', 'Avoid dynamic eval/shell sinks'],
        }),
      }),
      new SpecializedAgent({
        agent_id: 'agent-data-001',
        name: 'Data Analysis Agent',
        role: 'Computes quantitative metrics, scenario scorecards, and normalization',
        capabilities: ['data_analysis', 'quantitative_scoring'],
        allowed_tools: ['calculator_eval', 'json_transform'],
        handler: (t) => ({
          subject: t.title || 'Dataset',
          methodology: 'Weighted multi-criteria feasibility/cost/energy scoring (analytical baseline)',
        }),
      }),
      new SpecializedAgent({
        agent_id: 'agent-verification-001',
        name: 'Verification & Evidence Agent',
        role: 'Performs claim extraction, contradiction checks, and source readiness audit',
        capabilities: ['verification', 'contradiction_detection', 'evidence_tracking'],
        allowed_tools: ['knowledge_rag_search'],
        requires_human_gate: true,
        handler: (t) => ({
          subject: t.title || 'Claims',
          policy: 'Never auto-promote unsupported claims to VERIFIED; route to human-expert-001',
        }),
      }),
      new SpecializedAgent({
        agent_id: 'agent-security-001',
        name: 'Security & Guardrails Agent',
        role: 'Screens prompts for injection, SSRF URLs, and least-privilege violations',
        capabilities: ['security_audit', 'prompt_defense', 'access_control'],
        allowed_tools: ['code_analyzer'],
        requires_human_gate: true,
        handler: (t) => {
          const text = [t.title || '', t.question || '', t.context || ''].join('\n');
          const scan = detectPromptInjection(text);
          return {
            prompt_injection_flagged: scan.flagged,
            matched_rules: scan.matches,
            action: scan.flagged ? 'SANITIZE_AND_RESTRICT_TOOLS' : 'ALLOW_WITH_LEAST_PRIVILEGE',
          };
        },
      }),
      new SpecializedAgent({
        agent_id: 'agent-memory-001',
        name: 'Memory & Context Agent',
        role: 'Manages scoped task/session/project/organizational memory retention',
        capabilities: ['memory_management', 'context_compression'],
        allowed_tools: ['knowledge_rag_search'],
        handler: (t) => ({
          recommended_scopes: ['task', 'project', 'organizational'],
          retention_note: 'Apply TTL to transient session memory; preserve verified project provenance',
        }),
      }),
      new SpecializedAgent({
        agent_id: 'agent-creative-001',
        name: 'Creative & Innovation Agent',
        role: 'Synthesizes cross-domain concepts and unconventional alternatives',
        capabilities: ['creative_synthesis', 'innovation_lab'],
        allowed_tools: ['doc_exporter'],
        handler: (t) => ({
          topic: t.title || 'Concept',
          framing: 'Pair proven baseline option with clearly labeled experimental hypotheses',
        }),
      }),
    ];

    for (const a of defaults) {
      this.agents.set(a.agent_id, a);
    }
  }

  listAgents() {
    return Array.from(this.agents.values()).map((a) => ({
      agent_id: a.agent_id,
      name: a.name,
      role: a.role,
      capabilities: a.capabilities,
      allowed_tools: a.allowed_tools,
      requires_human_gate: a.requires_human_gate,
      runs_completed: a.runs_completed,
      status: a.status,
    }));
  }

  getAgent(agentId: string): AgentDescriptor | null {
    return this.agents.get(agentId) || null;
  }

  findByCapability(capability: string): AgentDescriptor[] {
    return Array.from(this.agents.values()).filter((a) => a.capabilities.includes(capability));
  }

  registerAgent(input: {
    name: string;
    role: string;
    capabilities: string[];
    allowed_tools?: string[];
    requires_human_gate?: boolean;
  }): AgentDescriptor {
    const id = secureId('agent');
    const desc = new SpecializedAgent({
      agent_id: id,
      name: input.name,
      role: input.role,
      capabilities: input.capabilities,
      allowed_tools: input.allowed_tools || [],
      requires_human_gate: input.requires_human_gate,
      handler: (t) => ({ custom_agent: input.name, received_task: t.title || t.question || 'ok' }),
    });
    this.agents.set(id, desc);
    const reg = getNodeRegistry();
    reg.ensureNode({
      node_id: id,
      name: input.name,
      node_type: NodeType.AI_AGENT,
      owner_id: 'agent-router',
      description: input.role,
      capabilities: input.capabilities,
      endpoints: { run: `/v1/agents/${id}/run` },
      metadata: { allowed_tools: input.allowed_tools || [], requires_human_gate: Boolean(input.requires_human_gate) },
    });
    reg.connect('agent-planning-001', id, 'capability_route');
    if (input.requires_human_gate) {
      reg.connect(id, 'verification-001', 'enforces_safety_and_evidence');
    }
    getAuditLog().record('agent-router', 'AGENT_REGISTERED', id, `Registered specialized agent '${input.name}'`);
    return desc;
  }

  async runAgent(agentId: string, task: Record<string, any>): Promise<AgentResult> {
    const agent = this.agents.get(agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    const result = await agent.execute(task);
    getAuditLog().record(agent.agent_id, 'AGENT_EXECUTED', String(task.title || 'task'), `Status: ${result.status}`);
    return result;
  }

  async delegate(fromAgentId: string, toAgentId: string, task: Record<string, any>): Promise<AgentResult> {
    getAuditLog().record(fromAgentId, 'AGENT_DELEGATED', toAgentId, `Delegated subtask '${task.title || 'subtask'}'`);
    return this.runAgent(toAgentId, task);
  }

  async executeWithTools(
    agentId: string,
    task: Record<string, any>,
    toolCalls: Array<{ tool_id: string; input?: Record<string, any> }> = [],
    opts?: { tenantId?: string }
  ): Promise<{
    agent_id: string;
    agent_result: AgentResult;
    tool_results: Array<{ tool_id: string; status: string; latency_ms: number; output: Record<string, any> }>;
    human_gate_required: boolean;
  }> {
    const agent = this.agents.get(agentId);
    if (!agent) {
      const err = new Error(`Agent not found: ${agentId}`);
      (err as any).statusCode = 404;
      throw err;
    }
    if (agent.status === 'suspended') {
      const err = new Error(`Agent '${agentId}' is suspended`);
      (err as any).statusCode = 403;
      throw err;
    }

    const tenantId = opts?.tenantId || 'default';
    const toolReg = getToolRegistry();
    const toolResults: Array<{ tool_id: string; status: string; latency_ms: number; output: Record<string, any> }> = [];

    for (const call of toolCalls.slice(0, 10)) {
      if (!agent.allowed_tools.includes(call.tool_id)) {
        getAuditLog().record(
          agent.agent_id,
          'AGENT_TOOL_DENIED',
          call.tool_id,
          `Blocked unauthorized tool '${call.tool_id}' for agent '${agent.agent_id}' (allowed: [${agent.allowed_tools.join(', ')}])`,
          'public',
          tenantId
        );
        const err = new Error(
          `Tool permission denied: agent '${agent.agent_id}' cannot execute '${call.tool_id}' (allowed: [${agent.allowed_tools.join(', ')}])`
        );
        (err as any).statusCode = 403;
        throw err;
      }

      const execRes = await toolReg.execute(call.tool_id, call.input || {}, agent.agent_id);
      toolResults.push(execRes);
    }

    const agentResult = await agent.execute({
      ...task,
      tool_results: toolResults,
    });
    getAuditLog().record(
      agent.agent_id,
      'AGENT_TOOL_LOOP_COMPLETED',
      String(task.title || 'task'),
      `Completed with ${toolResults.length} authorized tool execution(s)`,
      'public',
      tenantId
    );

    return {
      agent_id: agent.agent_id,
      agent_result: agentResult,
      tool_results: toolResults,
      human_gate_required: agent.requires_human_gate,
    };
  }

  async delegateChain(
    steps: Array<{
      agent_id: string;
      task?: Record<string, any>;
      tool_calls?: Array<{ tool_id: string; input?: Record<string, any> }>;
    }>,
    opts?: {
      initial_task?: Record<string, any>;
      approve_human_gates?: boolean;
      tenantId?: string;
    }
  ): Promise<{
    workflow_id: string;
    status: 'completed' | 'awaiting_human_approval';
    halted_at_agent_id?: string | null;
    steps: Array<{
      step_index: number;
      agent_id: string;
      agent_result: AgentResult;
      tool_results: Array<{ tool_id: string; status: string; latency_ms: number; output: Record<string, any> }>;
    }>;
    final_output: Record<string, any> | null;
  }> {
    const workflowId = secureId('agchain');
    const tenantId = opts?.tenantId || 'default';
    const completedSteps: Array<{
      step_index: number;
      agent_id: string;
      agent_result: AgentResult;
      tool_results: Array<{ tool_id: string; status: string; latency_ms: number; output: Record<string, any> }>;
    }> = [];
    let priorOutput: Record<string, any> | null = null;

    for (let i = 0; i < Math.min(steps.length, 10); i++) {
      const st = steps[i];
      const agent = this.agents.get(st.agent_id);
      if (!agent) {
        const err = new Error(`Agent not found: ${st.agent_id}`);
        (err as any).statusCode = 404;
        throw err;
      }

      if (agent.requires_human_gate && opts?.approve_human_gates !== true) {
        getAuditLog().record(
          agent.agent_id,
          'AGENT_CHAIN_HUMAN_GATE',
          workflowId,
          `Paused multi-agent chain at gated agent '${agent.agent_id}' pending human approval`,
          'public',
          tenantId
        );
        return {
          workflow_id: workflowId,
          status: 'awaiting_human_approval',
          halted_at_agent_id: agent.agent_id,
          steps: completedSteps,
          final_output: priorOutput,
        };
      }

      const stepTask = {
        ...(opts?.initial_task || {}),
        ...(st.task || {}),
        ...(priorOutput ? { prior_step_output: priorOutput } : {}),
      };
      const res = await this.executeWithTools(st.agent_id, stepTask, st.tool_calls || [], { tenantId });
      completedSteps.push({
        step_index: i + 1,
        agent_id: st.agent_id,
        agent_result: res.agent_result,
        tool_results: res.tool_results,
      });
      priorOutput = res.agent_result.output;

      if (i + 1 < steps.length) {
        getAuditLog().record(
          st.agent_id,
          'AGENT_DELEGATED',
          steps[i + 1].agent_id,
          `Chained workflow ${workflowId} step ${i + 1} -> ${i + 2}`,
          'public',
          tenantId
        );
      }
    }

    return {
      workflow_id: workflowId,
      status: 'completed',
      halted_at_agent_id: null,
      steps: completedSteps,
      final_output: priorOutput,
    };
  }

  async runPlanning(task: { title?: string; question?: string; constraints?: string[] }): Promise<AgentResult> {
    return this.planningAgent.execute(task);
  }

  async runResearch(task: { title?: string; question?: string }): Promise<AgentResult> {
    return this.researchAgent.execute(task);
  }
}

let agentRouterInstance: AgentRouter | null = null;

export function getAgentRouter(): AgentRouter {
  if (!agentRouterInstance) {
    agentRouterInstance = new AgentRouter();
  }
  return agentRouterInstance;
}

export function resetAgentRouterForTests(): void {
  agentRouterInstance = null;
}
