import crypto from 'crypto';
import {
  TaskRequest,
  CombinedReport,
  TaskStatus,
  ModelResult,
  AgentPlanSummary,
  KnowledgeIngestSummary,
  UICPMessage,
  MessageType,
  DecisionLogEntry,
  ReproducibilityRecord,
  UAMIEAnalysis,
} from './types.js';
import { buildAdapters, executeModel } from './adapters.js';
import { getAgentRouter } from './agents.js';
import { getDomainRouter } from './domains.js';
import { getScheduler } from './distributed.js';
import { getKnowledgeStore } from './knowledge.js';
import { getMarketplace } from './marketplace.js';
import { getNodeRegistry, getAuditLog } from './registry.js';
import { getSettings } from './config.js';
import { isGeminiConfigured } from './gemini.js';
import { runUamiePipeline } from './uamie.js';
import { compareResults, generateVerificationNotes, buildExecutiveSummary } from './verification.js';
import { createTaskRequest, createResultMessage } from './uicp.js';

function generateShortId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 10)}`;
}

function makeEnvelope(
  type: MessageType,
  sourceNodeId: string,
  targetNodeId: string | null,
  taskId: string,
  payload: Record<string, any>
): UICPMessage {
  return {
    protocol: 'UICP',
    protocol_version: '0.1',
    message_id: generateShortId('msg'),
    message_type: type,
    timestamp: new Date().toISOString(),
    correlation_id: taskId,
    source_node_id: sourceNodeId,
    target_node_id: targetNodeId,
    payload,
    security_context: {
      classification: 'public',
      permissions: ['execute', 'submit_result', 'verify'],
    },
  };
}

const taskHistory = new Map<string, CombinedReport>();
const idempotencyCache = new Map<string, CombinedReport>();

export function listTasks(): Array<{
  task_id: string;
  title: string;
  status: TaskStatus;
  created_at: string;
  completed_at: string;
  agreement_score: number;
  human_review_status: string;
  models_count: number;
  domains_count: number;
  execution_mode?: string;
}> {
  return Array.from(taskHistory.values())
    .reverse()
    .map((r) => ({
      task_id: r.task_id,
      title: r.title,
      status: r.status,
      created_at: r.created_at,
      completed_at: r.completed_at,
      agreement_score: r.comparison?.agreement_score ?? 0,
      human_review_status: r.human_review_status || 'UNVERIFIED',
      models_count: r.model_results.length,
      domains_count: r.domain_results.length,
      execution_mode: r.execution_mode,
    }));
}

export function getTask(taskId: string): CombinedReport | undefined {
  return taskHistory.get(taskId);
}

export function cancelTask(taskId: string): CombinedReport | null {
  const report = taskHistory.get(taskId);
  if (!report) return null;
  report.status = TaskStatus.CANCELLED;
  report.completed_at = new Date().toISOString();
  getAuditLog().record('node-user-001', 'TASK_CANCELLED', taskId, `Task '${report.title}' cancelled`);
  return report;
}

export async function runCollaborativeTask(
  request: TaskRequest,
  idempotencyKey?: string | null
): Promise<{ report: CombinedReport; deduplicated: boolean }> {
  if (idempotencyKey && idempotencyCache.has(idempotencyKey)) {
    const existing = idempotencyCache.get(idempotencyKey)!;
    return { report: existing, deduplicated: true };
  }

  const taskId = generateShortId('task');
  const createdAt = new Date().toISOString();
  const settings = getSettings();
  const nodeReg = getNodeRegistry();

  const executionMode: 'gemini' | 'mock' | 'external' =
    request.execution_mode ||
    (isGeminiConfigured() ? 'gemini' : settings.mock_mode ? 'mock' : 'external');

  const professions = Array.isArray(request.professions) ? request.professions : [];
  const constraints = Array.isArray(request.constraints) ? request.constraints : [];

  const uicpTrace: UICPMessage[] = [];
  const decisionLog: DecisionLogEntry[] = [];
  const participatingNodes = new Set<string>();
  const connectionsTraversed = new Set<string>();
  let stepCounter = 1;

  const logDecision = (actor: string, action: string, detail: string) => {
    participatingNodes.add(actor);
    decisionLog.push({
      step: stepCounter++,
      actor_node_id: actor,
      action,
      detail,
      timestamp: new Date().toISOString(),
    });
  };

  // Initial UICP task ingress
  uicpTrace.push(
    createTaskRequest(
      'node-user-001',
      'agent-planning-001',
      request.title,
      request.question,
      {
        context: request.context || '',
        professions,
        available_resources: request.available_resources || '',
        additional_requirements: request.additional_requirements || '',
        constraints,
      },
      constraints,
      taskId
    )
  );
  logDecision('tool-uicp-001', 'validate_uicp_ingress', `Validated UICP/0.1 envelope for ${taskId} (${executionMode} mode)`);

  // ----- Phase 3: Planning + Research Agents -----
  let agentPlan: AgentPlanSummary | null = null;
  let agentResearch: Record<string, any> | null = null;

  if (request.use_agents !== false) {
    const router = getAgentRouter();
    const planResult = await router.runPlanning({
      title: request.title,
      question: request.question,
      constraints,
    });
    agentPlan = {
      plan_id: planResult.output.plan_id || 'unknown',
      strategy: planResult.output.strategy || 'unknown',
      subtask_count: planResult.output.subtask_count || 0,
      subtasks: planResult.subtasks || [],
      notes: planResult.notes,
    };
    logDecision(
      'agent-planning-001',
      'decompose_task',
      `Decomposed task into ${agentPlan.subtask_count} capability-routed subtasks`
    );
    uicpTrace.push(
      makeEnvelope(MessageType.TASK_PROGRESS, 'agent-planning-001', 'agent-research-001', taskId, {
        plan_id: agentPlan.plan_id,
        subtasks: agentPlan.subtask_count,
      })
    );
    connectionsTraversed.add('agent-planning-001 -> agent-research-001');

    const researchResult = await router.runResearch({
      title: request.title,
      question: request.question,
    });
    agentResearch = researchResult.output;
    logDecision(
      'agent-research-001',
      'structured_research',
      'Synthesized baseline research framing and risk vectors'
    );
  }

  // ----- Phase 5: Domain Intelligence -----
  const domainResults: Array<Record<string, any>> = [];
  if (request.use_domains !== false) {
    const drouter = getDomainRouter();
    const dresults = await drouter.runDetected({
      title: request.title,
      question: request.question,
      context: [request.context || '', professions.join(' ')].join(' '),
    });
    for (const dr of dresults) {
      domainResults.push({
        domain_id: dr.domain_id,
        domain_name: dr.domain_name,
        status: dr.status,
        output: dr.output,
        recommendations: dr.recommendations,
        cross_domain_requests: dr.cross_domain_requests,
        notes: dr.notes,
      });
      logDecision(
        dr.domain_id,
        'domain_analysis',
        `Executed ${dr.domain_name} (${dr.cross_domain_requests.length} cross-domain handoffs)`
      );
      connectionsTraversed.add(`agent-planning-001 -> ${dr.domain_id}`);
      uicpTrace.push(
        makeEnvelope(MessageType.RESULT_SUBMITTED, dr.domain_id, 'research-node-001', taskId, {
          domain: dr.domain_name,
          status: dr.status,
        })
      );
    }
  }

  // ----- Phase 1 + Phase 6: 3-Model Execution + UAMIE Engine in Parallel -----
  const adapters = buildAdapters();
  let distributedExecution: Record<string, any> | null = null;
  let results: ModelResult[] = [];
  let uamieAnalysis: UAMIEAnalysis | null = null;

  const runModels = async (): Promise<ModelResult[]> => {
    return Promise.all(
      adapters.map((a) =>
        executeModel(
          a.nodeId,
          a.modelName,
          a.baseUrl,
          a.apiKey,
          request.title,
          request.question,
          request.context,
          constraints,
          {
            executionMode,
            professions,
            availableResources: request.available_resources,
          }
        )
      )
    );
  };

  const runUamiePromise =
    request.enable_uamie !== false
      ? runUamiePipeline({
          title: request.title,
          question: request.question,
          context: request.context,
          constraints,
          professions,
          additionalRequirements: request.additional_requirements,
          availableResources: request.available_resources,
          executionMode,
        })
      : Promise.resolve(null);

  const runDistributedModels = async (): Promise<ModelResult[]> => {
    if (request.use_distributed !== false) {
      const scheduler = getScheduler();
      connectionsTraversed.add('agent-planning-001 -> compute-pool-001');
      const execRecord = await scheduler.submit(taskId, runModels, false, 2);
      if (execRecord.status === 'failed' && execRecord.error) {
        throw new Error(execRecord.error);
      }
      distributedExecution = {
        execution_id: execRecord.execution_id,
        task_id: execRecord.task_id,
        worker_id: execRecord.worker_id,
        status: execRecord.status,
        attempts: execRecord.attempts,
        max_attempts: execRecord.max_attempts,
        started_at: execRecord.started_at,
        completed_at: execRecord.completed_at,
        error: execRecord.error,
        resource_summary: scheduler.pool.resourceSummary(),
      };
      logDecision(
        'compute-pool-001',
        'distributed_execution',
        `Allocated worker ${execRecord.worker_id || 'none'} (${execRecord.status}, attempt ${execRecord.attempts})`
      );
      return Array.isArray(execRecord.result) ? execRecord.result : [];
    }
    return runModels();
  };

  [results, uamieAnalysis] = await Promise.all([runDistributedModels(), runUamiePromise]);

  for (const r of results) {
    participatingNodes.add(r.node_id);
    connectionsTraversed.add(`compute-pool-001 -> ${r.node_id}`);
    connectionsTraversed.add(`${r.node_id} -> research-node-001`);
    uicpTrace.push(
      createResultMessage(
        r.node_id,
        'research-node-001',
        taskId,
        {
          model: r.model_name,
          findings_count: r.findings.length,
          latency_ms: r.latency_ms,
        },
        r.status,
        taskId
      )
    );
    logDecision(
      r.node_id,
      'independent_model_inference',
      `Model ${r.model_name} produced ${r.findings.length} findings (${r.status})`
    );
  }

  // Record UAMIE node traversal & UICP handoffs
  if (uamieAnalysis) {
    for (const prof of uamieAnalysis.professional_team) {
      participatingNodes.add(prof.node_id);
      connectionsTraversed.add(`agent-planning-001 -> ${prof.node_id}`);
      connectionsTraversed.add(`${prof.node_id} -> knowledge-graph-001`);
    }
    connectionsTraversed.add('agent-planning-001 -> agent-meta-001');
    connectionsTraversed.add('agent-research-001 -> agent-innovation-001');
    connectionsTraversed.add('agent-innovation-001 -> tool-simulation-001');
    connectionsTraversed.add('tool-simulation-001 -> verification-audit-001');
    connectionsTraversed.add('verification-audit-001 -> verification-001');
    connectionsTraversed.add('knowledge-001 -> knowledge-graph-001');
    connectionsTraversed.add('knowledge-graph-001 -> tool-docgen-001');

    logDecision(
      'agent-meta-001',
      'profession_organization_and_discovery',
      `Activated ${uamieAnalysis.professional_team.length} profession nodes; discovered ${uamieAnalysis.missing_professions.length} missing specialist roles`
    );
    logDecision(
      'agent-innovation-001',
      'innovation_lab_synthesis',
      `Generated ${uamieAnalysis.innovation_lab.length} innovation concepts across proven & experimental tiers`
    );
    logDecision(
      'tool-simulation-001',
      'simulation_and_scenarios',
      `Evaluated ${uamieAnalysis.simulation_lab.length} stress scenarios and ${uamieAnalysis.scenarios.length} A–D solution tiers`
    );
    logDecision(
      'verification-audit-001',
      'independent_quality_audit',
      `Flagged ${uamieAnalysis.audit_report.length} audit findings across safety, feasibility, and evidence integrity`
    );
    logDecision(
      'knowledge-graph-001',
      'index_knowledge_graph',
      `Linked ${uamieAnalysis.knowledge_graph.length} semantic relationships across professions, technologies, and claims`
    );
    logDecision(
      'tool-docgen-001',
      'prepare_document_exporters',
      'DOCX and PDF deliverable exporters ready for task report'
    );

    uicpTrace.push(
      makeEnvelope(MessageType.TASK_COMPLETED, 'agent-meta-001', 'tool-docgen-001', taskId, {
        professions: uamieAnalysis.professional_team.length,
        wbs_packages: uamieAnalysis.wbs_tasks.length,
        audit_findings: uamieAnalysis.audit_report.length,
      })
    );
  }

  const comparison = compareResults(results);
  logDecision(
    'research-node-001',
    'cross_model_comparison',
    `Computed lexical agreement score ${comparison.agreement_score}; ${comparison.common_findings.length} shared themes`
  );
  connectionsTraversed.add('research-node-001 -> verification-001');

  const verificationNotes = generateVerificationNotes(results);
  const executiveSummary = buildExecutiveSummary(request.title, results, comparison);

  uicpTrace.push(
    makeEnvelope(MessageType.VERIFICATION_REQUEST, 'research-node-001', 'verification-001', taskId, {
      claims_to_check: verificationNotes.length,
    })
  );
  logDecision(
    'verification-001',
    'claim_extraction',
    `Generated ${verificationNotes.length} verification notes (status: UNVERIFIED pending human gate)`
  );

  const completedCount = results.filter((r) => r.status === 'completed').length;
  let status: TaskStatus;
  if (completedCount === 0) {
    status = TaskStatus.FAILED;
  } else if (completedCount < results.length) {
    status = TaskStatus.PARTIAL;
  } else {
    status = TaskStatus.COMPLETED;
  }

  const limitationsSet = new Set<string>([
    'Cross-model agreement scoring uses lexical overlap heuristics; semantic verification requires human review.',
    'No external citation retrieval performed automatically; attach verified DOIs/sources via Expert Verification.',
    'Human expert review is required for any safety-critical, structural, electrical, or medical decision.',
    executionMode === 'gemini'
      ? 'Live AI synthesis executed via Gemini 4 Hydrogen; analytical simulations remain unmeasured until field/lab testing.'
      : 'Deterministic prototype mode active; switch to Gemini Live Engine for task-specific dynamic synthesis.',
    'Knowledge store is in-memory for this runtime session.',
  ]);
  for (const r of results) {
    for (const lim of r.limitations || []) {
      limitationsSet.add(lim);
    }
  }

  // ----- Phase 4: Knowledge ingest & Human review request -----
  let knowledgeSummary: KnowledgeIngestSummary | null = null;
  const store = getKnowledgeStore();
  if (
    request.ingest_knowledge !== false &&
    (status === TaskStatus.COMPLETED || status === TaskStatus.PARTIAL)
  ) {
    const allFindings: string[] = [];
    for (const r of results) {
      allFindings.push(...(r.findings || []));
    }
    if (agentResearch?.findings && Array.isArray(agentResearch.findings)) {
      allFindings.push(...agentResearch.findings);
    }

    const seen = new Set<string>();
    const uniqueClaims: string[] = [];
    for (const f of allFindings) {
      const key = f.toLowerCase().trim();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueClaims.push(f);
      }
    }

    const record = store.ingest(
      request.title,
      executiveSummary,
      uniqueClaims.slice(0, 12),
      taskId,
      'orchestrator',
      'iuin_research'
    );

    knowledgeSummary = {
      record_id: record.record_id,
      claims_count: record.claims.length,
      evidence_stubs: record.evidence_ids.length,
      verification_status: record.verification_status,
    };

    connectionsTraversed.add('verification-001 -> knowledge-001');
    connectionsTraversed.add('verification-001 -> human-expert-001');
    uicpTrace.push(
      makeEnvelope(MessageType.HUMAN_REVIEW_REQUEST, 'verification-001', 'human-expert-001', taskId, {
        knowledge_record_id: record.record_id,
        claims_count: record.claims.length,
      })
    );
    logDecision(
      'knowledge-001',
      'ingest_and_queue_human_review',
      `Stored ${record.record_id} with ${record.evidence_ids.length} evidence stubs; queued for human-expert-001`
    );
  }

  // ----- Reproducibility Record -----
  const inputHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        title: request.title,
        question: request.question,
        context: request.context || '',
        professions,
        constraints,
        executionMode,
      })
    )
    .digest('hex')
    .slice(0, 16);

  const modelVersions: Record<string, string> = {};
  for (const a of adapters) {
    modelVersions[a.nodeId] = executionMode === 'gemini' ? `${a.modelName} [gemini-4-hydrogen]` : a.modelName;
  }

  const reproducibility: ReproducibilityRecord = {
    record_id: generateShortId('repro'),
    task_id: taskId,
    input_hash: inputHash,
    participating_nodes: Array.from(participatingNodes),
    connections_traversed: Array.from(connectionsTraversed),
    model_versions: modelVersions,
    mock_mode: executionMode === 'mock',
    created_at: new Date().toISOString(),
  };
  store.saveReproducibility(reproducibility);

  nodeReg.heartbeat('agent-planning-001');
  nodeReg.heartbeat('verification-001');
  nodeReg.heartbeat('tool-docgen-001');
  getAuditLog().record(
    'node-user-001',
    'TASK_EXECUTED',
    taskId,
    `Executed '${request.title}' (${executionMode}) across ${results.length} models, ${domainResults.length} domains, ${uamieAnalysis?.professional_team.length || 0} professions (SHA-256: ${inputHash})`
  );

  // ----- Phase 7: Marketplace hints -----
  const marketplaceHints: string[] = [];
  const mkt = getMarketplace();
  if (domainResults.length > 0) {
    marketplaceHints.push('Related domain listings available in /v1/marketplace?listing_type=domain');
  }
  marketplaceHints.push(`Marketplace listings published: ${mkt.list().length}`);

  const report: CombinedReport = {
    task_id: taskId,
    title: request.title,
    question: request.question,
    professions,
    additional_requirements: request.additional_requirements,
    available_resources: request.available_resources,
    execution_mode: executionMode,
    status,
    created_at: createdAt,
    completed_at: new Date().toISOString(),
    model_results: results,
    comparison,
    verification_notes: verificationNotes,
    executive_summary: executiveSummary,
    limitations: Array.from(limitationsSet),
    brand: 'Cloud Dynasty · IUIN',
    agent_plan: agentPlan,
    agent_research: agentResearch,
    knowledge: knowledgeSummary,
    domain_results: domainResults,
    distributed_execution: distributedExecution,
    marketplace_hints: marketplaceHints,
    uicp_trace: uicpTrace,
    decision_log: decisionLog,
    reproducibility,
    human_review_status: 'PENDING_HUMAN_EXPERT_REVIEW',
    uamie: uamieAnalysis,
  };

  taskHistory.set(taskId, report);
  if (idempotencyKey) {
    idempotencyCache.set(idempotencyKey, report);
  }

  return { report, deduplicated: false };
}
