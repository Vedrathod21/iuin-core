import { AgentPlanSummary, SubtaskInfo } from './types.js';

function generateShortId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 8)}`;
}

export interface AgentResult {
  agent_id: string;
  status: string;
  output: Record<string, any>;
  subtasks?: SubtaskInfo[];
  notes: string[];
}

export class PlanningAgent {
  agent_id = 'agent-planning-001';
  name = 'Planning Agent';
  capabilities = ['planning_agent', 'logical_analysis'];

  async execute(task: {
    title?: string;
    question?: string;
    description?: string;
    constraints?: string[];
  }): Promise<AgentResult> {
    const title = task.title || 'Untitled';
    const question = task.question || task.description || '';
    const constraints = task.constraints || [];

    const baseId = Math.random().toString(36).substring(2, 8);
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

    return {
      agent_id: this.agent_id,
      status: 'completed',
      output: {
        plan_id: generateShortId('plan'),
        strategy: 'parallel_research_then_synthesize',
        subtask_count: subtasks.length,
      },
      subtasks,
      notes: [
        'Decomposition is rule-based (prototype).',
        'Production version will use LLM-assisted planning with dependency graphs.',
      ],
    };
  }
}

export class ResearchAgent {
  agent_id = 'agent-research-001';
  name = 'Research Agent';
  capabilities = ['research_agent', 'scientific_research'];

  async execute(task: {
    title?: string;
    question?: string;
    description?: string;
  }): Promise<AgentResult> {
    const title = task.title || '';
    const question = task.question || task.description || '';

    const findings = [
      'Multi-model collaboration reduces single-point cognitive failure.',
      'Capability-based routing enables specialized subtask execution.',
      'Evidence provenance is required before knowledge ingestion.',
    ];
    const risks = [
      'Unverified claims can pollute shared knowledge stores.',
      'Agent loops without human checkpoints risk runaway cost.',
    ];
    const recommendations = [
      'Require evidence records for every high-confidence claim.',
      'Insert human review gates for safety-critical outputs.',
    ];

    return {
      agent_id: this.agent_id,
      status: 'completed',
      output: {
        title,
        question,
        findings,
        risks,
        recommendations,
        evidence_status: 'UNVERIFIED',
        method: 'prototype_structured_research',
      },
      notes: [
        'No live web or paper retrieval performed in this prototype agent.',
        'Replace with RAG + literature tools in later phases.',
      ],
    };
  }
}

export class AgentRouter {
  private planningAgent = new PlanningAgent();
  private researchAgent = new ResearchAgent();

  listAgents() {
    return [
      {
        agent_id: this.planningAgent.agent_id,
        name: this.planningAgent.name,
        capabilities: this.planningAgent.capabilities,
      },
      {
        agent_id: this.researchAgent.agent_id,
        name: this.researchAgent.name,
        capabilities: this.researchAgent.capabilities,
      },
    ];
  }

  getAgent(agentId: string) {
    if (agentId === this.planningAgent.agent_id) return this.planningAgent;
    if (agentId === this.researchAgent.agent_id) return this.researchAgent;
    return null;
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
