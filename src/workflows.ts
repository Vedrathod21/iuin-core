import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { workflowRepository } from './repositories.js';
import { secureId } from './security.js';
import { getAgentRouter } from './agents.js';
import { getAuditLog } from './registry.js';
import { getEventBus } from './events.js';

export type WorkflowStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'awaiting_approval'
  | 'approved';

export type WorkflowStatus =
  | 'created'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface WorkflowStep {
  step_id: string;
  name: string;
  agent_id: string;
  depends_on: string[];
  requires_approval: boolean;
  max_retries: number;
  attempts: number;
  status: WorkflowStepStatus;
  output?: Record<string, any> | null;
  error?: string | null;
  approved_by?: string | null;
  completed_at?: string | null;
}

export interface WorkflowRecord {
  workflow_id: string;
  tenant_id?: string;
  title: string;
  objective: string;
  status: WorkflowStatus;
  steps: WorkflowStep[];
  checkpoints: Array<{ timestamp: string; event: string; completed_steps: string[] }>;
  execution_logs: string[];
  created_at: string;
  updated_at: string;
}

export class WorkflowEngine {
  private save(wf: WorkflowRecord, tenantId?: string) {
    const resolvedTenant = tenantId || wf.tenant_id || 'default';
    wf.tenant_id = resolvedTenant;
    wf.updated_at = new Date().toISOString();
    getDb()
      .prepare('INSERT OR REPLACE INTO workflows (workflow_id, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?)')
      .run(wf.workflow_id, JSON.stringify(wf), wf.updated_at, resolvedTenant);
    if (isPostgresActive()) {
      getPostgresAdapter().upsertWorkflow(wf, resolvedTenant).catch(() => {});
    }
  }

  list(tenantId?: string): WorkflowRecord[] {
    const rows = tenantId
      ? (getDb()
          .prepare('SELECT data_json FROM workflows WHERE tenant_id = ? ORDER BY updated_at DESC')
          .all(tenantId) as Array<{ data_json: string }>)
      : (getDb()
          .prepare('SELECT data_json FROM workflows ORDER BY updated_at DESC')
          .all() as Array<{ data_json: string }>);
    return rows.map((r) => JSON.parse(r.data_json) as WorkflowRecord);
  }

  async listAsync(tenantId?: string): Promise<WorkflowRecord[]> {
    return workflowRepository.listAsync(tenantId);
  }

  get(workflowId: string, tenantId?: string): WorkflowRecord | undefined {
    const row = tenantId
      ? (getDb()
          .prepare('SELECT data_json FROM workflows WHERE workflow_id = ? AND tenant_id = ?')
          .get(workflowId, tenantId) as { data_json: string } | undefined)
      : (getDb()
          .prepare('SELECT data_json FROM workflows WHERE workflow_id = ?')
          .get(workflowId) as { data_json: string } | undefined);
    return row ? (JSON.parse(row.data_json) as WorkflowRecord) : undefined;
  }

  async getAsync(workflowId: string, tenantId?: string): Promise<WorkflowRecord | undefined> {
    return workflowRepository.getAsync(workflowId, tenantId);
  }

  async createWorkflow(input: {
    title: string;
    objective: string;
    tenant_id?: string;
    require_human_approval?: boolean;
    auto_run?: boolean;
    custom_steps?: Array<{
      step_id?: string;
      name: string;
      agent_id?: string;
      depends_on?: string[];
      requires_approval?: boolean;
    }>;
  }): Promise<WorkflowRecord> {
    const now = new Date().toISOString();
    const requireApproval = input.require_human_approval !== false;
    const tenantId = input.tenant_id || 'default';

    let steps: WorkflowStep[];
    if (input.custom_steps && input.custom_steps.length > 0) {
      steps = input.custom_steps.map((s, idx) => ({
        step_id: s.step_id || `step-${idx + 1}`,
        name: s.name,
        agent_id: s.agent_id || 'agent-research-001',
        depends_on: s.depends_on || [],
        requires_approval: Boolean(s.requires_approval),
        max_retries: 2,
        attempts: 0,
        status: 'pending',
      }));
    } else {
      steps = [
        {
          step_id: 'step-security',
          name: 'Security & Prompt Boundary Screen',
          agent_id: 'agent-security-001',
          depends_on: [],
          requires_approval: false,
          max_retries: 2,
          attempts: 0,
          status: 'pending',
        },
        {
          step_id: 'step-plan',
          name: 'DAG Decomposition & Capability Routing',
          agent_id: 'agent-planning-001',
          depends_on: ['step-security'],
          requires_approval: false,
          max_retries: 2,
          attempts: 0,
          status: 'pending',
        },
        {
          step_id: 'step-research',
          name: 'Structured Research & Risk Synthesis',
          agent_id: 'agent-research-001',
          depends_on: ['step-plan'],
          requires_approval: false,
          max_retries: 2,
          attempts: 0,
          status: 'pending',
        },
        {
          step_id: 'step-human-gate',
          name: 'Human Expert Verification Gate',
          agent_id: 'agent-verification-001',
          depends_on: ['step-research'],
          requires_approval: requireApproval,
          max_retries: 1,
          attempts: 0,
          status: 'pending',
        },
        {
          step_id: 'step-finalize',
          name: 'Orchestrator Consolidation & Memory Commit',
          agent_id: 'agent-orchestrator-001',
          depends_on: ['step-human-gate'],
          requires_approval: false,
          max_retries: 2,
          attempts: 0,
          status: 'pending',
        },
      ];
    }

    const wf: WorkflowRecord = {
      workflow_id: secureId('wf'),
      tenant_id: tenantId,
      title: input.title,
      objective: input.objective,
      status: 'created',
      steps,
      checkpoints: [{ timestamp: now, event: 'WORKFLOW_CREATED', completed_steps: [] }],
      execution_logs: [`[${now}] Workflow initialized with ${steps.length} DAG steps`],
      created_at: now,
      updated_at: now,
    };

    this.save(wf, tenantId);
    getAuditLog().record('workflow-engine', 'WORKFLOW_CREATED', wf.workflow_id, `Created workflow '${wf.title}'`, 'public', tenantId);

    if (input.auto_run !== false) {
      return this.executeReadyWaves(wf.workflow_id, tenantId);
    }
    return wf;
  }

  async executeReadyWaves(workflowId: string, tenantId?: string): Promise<WorkflowRecord> {
    const wf = this.get(workflowId, tenantId);
    if (!wf) throw new Error(`Workflow ${workflowId} not found`);
    if (wf.status === 'cancelled') return wf;
    const resolvedTenant = wf.tenant_id || tenantId || 'default';

    wf.status = 'running';
    const router = getAgentRouter();

    for (let guard = 0; guard < 20; guard++) {
      const doneIds = new Set(
        wf.steps
          .filter((s) => s.status === 'completed' || s.status === 'approved')
          .map((s) => s.step_id)
      );

      const ready = wf.steps.filter(
        (s) =>
          s.status === 'pending' &&
          s.depends_on.every((dep) => doneIds.has(dep))
      );

      if (ready.length === 0) break;

      // Check approval gates before execution — autonomous execution NEVER bypasses user approval!
      const blockedByGate = ready.filter((s) => s.requires_approval);
      if (blockedByGate.length > 0) {
        for (const s of blockedByGate) {
          s.status = 'awaiting_approval';
          wf.execution_logs.push(
            `[${new Date().toISOString()}] Step '${s.step_id}' paused at mandatory human approval gate`
          );
        }
        wf.status = 'awaiting_approval';
        wf.checkpoints.push({
          timestamp: new Date().toISOString(),
          event: 'AWAITING_HUMAN_APPROVAL',
          completed_steps: Array.from(doneIds),
        });
        this.save(wf);
        getEventBus().publish(
          'workflow.awaiting_approval',
          'workflow-engine',
          wf.workflow_id,
          `Workflow '${wf.title}' paused at gate (${blockedByGate.map((b) => b.step_id).join(', ')})`
        );
        return wf;
      }

      // Execute ready wave in parallel
      await Promise.all(
        ready.map(async (step) => {
          step.status = 'running';
          step.attempts += 1;
          try {
            const res = await router.runAgent(step.agent_id, {
              title: wf.title,
              question: wf.objective,
              step_name: step.name,
            });
            step.output = res.output;
            step.status = 'completed';
            step.completed_at = new Date().toISOString();
            wf.execution_logs.push(
              `[${step.completed_at}] Completed '${step.step_id}' via ${step.agent_id}`
            );
          } catch (err: any) {
            step.error = err.message || String(err);
            step.status = step.attempts < step.max_retries ? 'pending' : 'failed';
            wf.execution_logs.push(
              `[${new Date().toISOString()}] Step '${step.step_id}' error: ${step.error}`
            );
          }
        })
      );

      wf.checkpoints.push({
        timestamp: new Date().toISOString(),
        event: 'WAVE_CHECKPOINT',
        completed_steps: wf.steps.filter((s) => s.status === 'completed' || s.status === 'approved').map((s) => s.step_id),
      });

      if (wf.steps.some((s) => s.status === 'failed')) {
        wf.status = 'failed';
        this.save(wf);
        return wf;
      }
      this.save(wf);
    }

    if (wf.steps.every((s) => s.status === 'completed' || s.status === 'approved')) {
      wf.status = 'completed';
      wf.checkpoints.push({
        timestamp: new Date().toISOString(),
        event: 'WORKFLOW_COMPLETED',
        completed_steps: wf.steps.map((s) => s.step_id),
      });
      getAuditLog().record('workflow-engine', 'WORKFLOW_COMPLETED', wf.workflow_id, `Completed all ${wf.steps.length} steps`, 'public', resolvedTenant);
      getEventBus().publish(
        'workflow.completed',
        'workflow-engine',
        wf.workflow_id,
        `Workflow '${wf.title}' completed all ${wf.steps.length} steps`
      );
    }
    this.save(wf, resolvedTenant);
    return wf;
  }

  async approveStep(
    workflowId: string,
    stepId: string,
    reviewerId: string = 'human-expert-001',
    tenantId?: string
  ): Promise<WorkflowRecord> {
    const wf = this.get(workflowId, tenantId);
    if (!wf) throw new Error(`Workflow ${workflowId} not found`);
    const resolvedTenant = wf.tenant_id || tenantId || 'default';

    const step = wf.steps.find((s) => s.step_id === stepId);
    if (!step) throw new Error(`Step ${stepId} not found in workflow ${workflowId}`);
    if (step.status !== 'awaiting_approval') {
      throw new Error(`Step ${stepId} is not awaiting approval (status: ${step.status})`);
    }

    step.requires_approval = false;
    step.approved_by = reviewerId;
    const router = getAgentRouter();
    const res = await router.runAgent(step.agent_id, {
      title: wf.title,
      question: wf.objective,
      approved_by: reviewerId,
    });
    step.output = { ...res.output, approved_by: reviewerId };
    step.status = 'approved';
    step.completed_at = new Date().toISOString();
    wf.execution_logs.push(`[${step.completed_at}] Step '${stepId}' approved by ${reviewerId}`);
    getAuditLog().record(reviewerId, 'WORKFLOW_STEP_APPROVED', `${workflowId}:${stepId}`, 'Human gate approved', 'public', resolvedTenant);
    this.save(wf, resolvedTenant);

    return this.executeReadyWaves(workflowId, resolvedTenant);
  }
}

let workflowEngineInstance: WorkflowEngine | null = null;
export function getWorkflowEngine(): WorkflowEngine {
  if (!workflowEngineInstance) {
    workflowEngineInstance = new WorkflowEngine();
  }
  return workflowEngineInstance;
}

export function resetWorkflowEngineForTests(): void {
  workflowEngineInstance = null;
}
