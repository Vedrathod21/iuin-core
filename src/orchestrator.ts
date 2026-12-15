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
  FinalOutcomeSummary,
} from './types.js';
import { buildAdapters, executeModel } from './adapters.js';
import { getAgentRouter } from './agents.js';
import { getDomainRouter } from './domains.js';
import { getScheduler } from './distributed.js';
import { getKnowledgeStore } from './knowledge.js';
import { getMarketplace } from './marketplace.js';
import { getNodeRegistry, getAuditLog, DEPARTMENT_ID_BY_NAME } from './registry.js';
import { getMemoryManager } from './memory.js';
import { getSettings } from './config.js';
import { isGeminiConfigured } from './gemini.js';
import { runUamiePipeline } from './uamie.js';
import { compareResults, generateVerificationNotes, buildExecutiveSummary } from './verification.js';
import { createTaskRequest, createResultMessage } from './uicp.js';
import { getDb } from './storage.js';
import { secureId, detectPromptInjection, sanitizeUntrustedText } from './security.js';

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
    message_id: secureId('msg'),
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

function saveTaskReport(report: CombinedReport, idempotencyKey?: string | null) {
  getDb()
    .prepare(
      'INSERT OR REPLACE INTO tasks (task_id, idempotency_key, title, status, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      report.task_id,
      idempotencyKey || null,
      report.title,
      report.status,
      JSON.stringify(report),
      report.created_at
    );
}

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
  const rows = getDb()
    .prepare('SELECT report_json FROM tasks ORDER BY created_at DESC LIMIT 100')
    .all() as Array<{ report_json: string }>;
  return rows.map((row) => {
    const r = JSON.parse(row.report_json) as CombinedReport;
    return {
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
    };
  });
}

export function getTask(taskId: string): CombinedReport | undefined {
  const row = getDb()
    .prepare('SELECT report_json FROM tasks WHERE task_id = ?')
    .get(taskId) as { report_json: string } | undefined;
  return row ? (JSON.parse(row.report_json) as CombinedReport) : undefined;
}

export function updateTaskReport(report: CombinedReport) {
  saveTaskReport(report);
}

export function cancelTask(taskId: string): CombinedReport | null {
  const report = getTask(taskId);
  if (!report) return null;
  report.status = TaskStatus.CANCELLED;
  report.completed_at = new Date().toISOString();
  saveTaskReport(report);
  getAuditLog().record('node-user-001', 'TASK_CANCELLED', taskId, `Task '${report.title}' cancelled`);
  return report;
}

export async function runCollaborativeTask(
  request: TaskRequest,
  idempotencyKey?: string | null
): Promise<{ report: CombinedReport; deduplicated: boolean }> {
  if (idempotencyKey) {
    const existingRow = getDb()
      .prepare('SELECT report_json FROM tasks WHERE idempotency_key = ?')
      .get(idempotencyKey) as { report_json: string } | undefined;
    if (existingRow) {
      return { report: JSON.parse(existingRow.report_json) as CombinedReport, deduplicated: true };
    }
  }

  const taskId = secureId('task');
  const createdAt = new Date().toISOString();
  const settings = getSettings();
  const nodeReg = getNodeRegistry();

  const cleanTitle = sanitizeUntrustedText(request.title, 300);
  const cleanQuestion = sanitizeUntrustedText(request.question, 6000);
  const cleanContext = request.context ? sanitizeUntrustedText(request.context, 4000) : undefined;

  const injectionScan = detectPromptInjection(
    [cleanTitle, cleanQuestion, cleanContext || '', request.additional_requirements || ''].join('\n')
  );

  const explicitMode = request.execution_mode;
  let executionMode: 'gemini' | 'mock' | 'external' =
    explicitMode ||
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

  uicpTrace.push(
    createTaskRequest(
      'node-user-001',
      'agent-planning-001',
      cleanTitle,
      cleanQuestion,
      {
        context: cleanContext || '',
        professions,
        available_resources: request.available_resources || '',
        additional_requirements: request.additional_requirements || '',
        constraints,
      },
      constraints,
      taskId
    )
  );
  logDecision('tool-uicp-001', 'validate_uicp_ingress', `Validated & signed UICP envelope for ${taskId} (${executionMode} mode)`);
  if (injectionScan.flagged) {
    logDecision(
      'agent-security-001',
      'prompt_injection_screen',
      `Sanitized suspicious prompt markers (${injectionScan.matches.join(', ')})`
    );
  }

  // ----- Phase 3 + 10: Planning + Research Agents -----
  let agentPlan: AgentPlanSummary | null = null;
  let agentResearch: Record<string, any> | null = null;

  if (request.use_agents !== false) {
    const router = getAgentRouter();
    const planResult = await router.runPlanning({
      title: cleanTitle,
      question: cleanQuestion,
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
      title: cleanTitle,
      question: cleanQuestion,
    });
    agentResearch = researchResult.output;
    logDecision(
      'agent-research-001',
      'structured_research',
      'Synthesized baseline research framing and risk vectors'
    );
  }

  // ----- Phase 5 + 16: Domain Intelligence -----
  const domainResults: Array<Record<string, any>> = [];
  const activeDepartments = new Set<string>();
  if (request.use_domains !== false) {
    const drouter = getDomainRouter();
    const dresults = await drouter.runDetected({
      title: cleanTitle,
      question: cleanQuestion,
      context: [cleanContext || '', professions.join(' ')].join(' '),
      target_domains: request.target_domains,
      target_departments: request.target_departments,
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
      const deptName = dr.output?.department;
      const deptId = deptName ? DEPARTMENT_ID_BY_NAME[deptName] : undefined;
      if (deptId) {
        activeDepartments.add(deptId);
        participatingNodes.add(deptId);
        connectionsTraversed.add(`agent-planning-001 -> ${deptId}`);
        connectionsTraversed.add(`${deptId} -> ${dr.domain_id}`);
      }
      for (const crossReq of dr.cross_domain_requests || []) {
        const targetDom = drouter.get(crossReq.target_domain);
        if (targetDom) {
          connectionsTraversed.add(`${dr.domain_id} -> ${targetDom.domain_id}`);
        }
      }
      logDecision(
        dr.domain_id,
        'domain_analysis',
        `Executed ${dr.domain_name} (${dr.cross_domain_requests.length} cross-domain handoffs)`
      );
      connectionsTraversed.add(`agent-planning-001 -> ${dr.domain_id}`);
      connectionsTraversed.add(`${dr.domain_id} -> research-node-001`);
      uicpTrace.push(
        makeEnvelope(MessageType.RESULT_SUBMITTED, dr.domain_id, 'research-node-001', taskId, {
          domain: dr.domain_name,
          status: dr.status,
        })
      );
    }
  }

  // ----- Phase 1 + Phase 6 + UAMIE in Parallel -----
  const adapters = buildAdapters();
  let distributedExecution: Record<string, any> | null = null;
  let results: ModelResult[] = [];
  let uamieAnalysis: UAMIEAnalysis | null = null;

  const runModels = async (mode: 'gemini' | 'mock' | 'external'): Promise<ModelResult[]> => {
    return Promise.all(
      adapters.map((a) =>
        executeModel(
          a.nodeId,
          a.modelName,
          a.baseUrl,
          a.apiKey,
          cleanTitle,
          cleanQuestion,
          cleanContext,
          constraints,
          {
            executionMode: mode,
            professions,
            availableResources: request.available_resources,
          }
        )
      )
    );
  };

  const runUamieForMode = (mode: 'gemini' | 'mock' | 'external') =>
    request.enable_uamie !== false
      ? runUamiePipeline({
          title: cleanTitle,
          question: cleanQuestion,
          context: cleanContext,
          constraints,
          professions,
          additionalRequirements: request.additional_requirements,
          availableResources: request.available_resources,
          executionMode: mode,
        })
      : Promise.resolve(null);

  const runDistributedModels = async (mode: 'gemini' | 'mock' | 'external'): Promise<ModelResult[]> => {
    if (request.use_distributed !== false) {
      const scheduler = getScheduler();
      connectionsTraversed.add('agent-planning-001 -> compute-pool-001');
      const execRecord = await scheduler.submit(taskId, () => runModels(mode), false, 2);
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
    return runModels(mode);
  };

  try {
    [results, uamieAnalysis] = await Promise.all([
      runDistributedModels(executionMode),
      runUamieForMode(executionMode),
    ]);
  } catch (err: any) {
    if (!explicitMode && executionMode === 'gemini' && settings.mock_mode) {
      executionMode = 'mock';
      logDecision(
        'agent-orchestrator-001',
        'gemini_auto_fallback',
        `Gemini live inference unavailable (${(err?.message || String(err)).slice(0, 140)}); fell back honestly to Deterministic Prototype mode`
      );
      [results, uamieAnalysis] = await Promise.all([
        runDistributedModels('mock'),
        runUamieForMode('mock'),
      ]);
    } else {
      throw err;
    }
  }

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
    `Computed semantic agreement score ${comparison.agreement_score}; ${comparison.common_findings.length} shared themes`
  );
  connectionsTraversed.add('research-node-001 -> verification-001');

  const verificationNotes = generateVerificationNotes(results);
  const executiveSummary = buildExecutiveSummary(cleanTitle, results, comparison);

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
    'Cross-model agreement scoring uses semantic vector similarity and contradiction heuristics; human verification is required.',
    'No external citation retrieval performed automatically; attach verified DOIs/sources via Expert Verification.',
    'Human expert review is required for any safety-critical, structural, electrical, or medical decision.',
    executionMode === 'gemini'
      ? 'Live AI synthesis executed via Gemini 4 Hydrogen; analytical simulations remain unmeasured until field/lab testing.'
      : 'Deterministic prototype mode active; switch to Gemini Live Engine for task-specific dynamic synthesis.',
    'State is persisted locally in SQLite WAL storage; configure external PostgreSQL/Redis for multi-node clustering.',
  ]);
  if (injectionScan.flagged) {
    limitationsSet.add(`Prompt-injection screening sanitized suspicious tokens: ${injectionScan.matches.join(', ')}`);
  }
  for (const r of results) {
    for (const lim of r.limitations || []) {
      limitationsSet.add(lim);
    }
  }

  // ----- Phase 4 + 12: Persistent Knowledge ingest & Human review request -----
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
      cleanTitle,
      executiveSummary,
      uniqueClaims.slice(0, 12),
      taskId,
      'orchestrator',
      'iuin_research',
      { epistemicClass: 'INFERRED' }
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

  // ----- Final Outcome Synthesis Hub -----
  connectionsTraversed.add('tool-uicp-001 -> agent-planning-001');
  connectionsTraversed.add('marketplace-hub-001 -> agent-planning-001');
  connectionsTraversed.add('verification-001 -> final-outcome-001');
  connectionsTraversed.add('human-expert-001 -> final-outcome-001');
  connectionsTraversed.add('knowledge-graph-001 -> final-outcome-001');
  connectionsTraversed.add('tool-docgen-001 -> final-outcome-001');
  participatingNodes.add('marketplace-hub-001');
  participatingNodes.add('final-outcome-001');

  const topRecommendations: string[] = [];
  for (const r of results) {
    if (r.recommendations?.[0]) topRecommendations.push(r.recommendations[0]);
  }
  for (const d of domainResults) {
    if (d.recommendations?.[0]) topRecommendations.push(`${d.domain_name}: ${d.recommendations[0]}`);
  }
  const uniqueChecklist = Array.from(new Set(topRecommendations)).slice(0, 6);
  if (knowledgeSummary) {
    uniqueChecklist.push(`Complete Human Expert Verification sign-off on ${knowledgeSummary.record_id}`);
  }

  const optimalScenario = uamieAnalysis?.scenarios?.find((s) => s.tier.startsWith('B')) || uamieAnalysis?.scenarios?.[0];
  const commonLead = comparison.common_findings.slice(0, 2).join('; ');
  const synthesizedParts = [
    executiveSummary,
    commonLead ? `Cross-model consensus: ${commonLead}.` : '',
    domainResults.length
      ? `Activated ${domainResults.length} domain node(s): ${domainResults.map((d) => d.domain_name).join(', ')}.`
      : '',
    optimalScenario
      ? `Recommended architecture tier (${optimalScenario.tier}): ${optimalScenario.title} — ${optimalScenario.summary}`
      : '',
  ].filter(Boolean);

  const finalOutcome: FinalOutcomeSummary = {
    deliverable_title: cleanTitle,
    status: status === TaskStatus.COMPLETED ? 'READY_FOR_HUMAN_EXPERT_REVIEW' : 'PARTIAL_SYNTHESIS_REVIEW_REQUIRED',
    synthesized_solution: synthesizedParts.join(' '),
    connected_pipeline_stages: [
      {
        stage: '1. UICP Envelope & Security Ingress',
        nodes: ['node-user-001', 'tool-uicp-001', ...(injectionScan.flagged ? ['agent-security-001'] : [])],
        status: 'completed',
      },
      {
        stage: '2. Planning, Departments & Domain Teams',
        nodes: [
          'agent-planning-001',
          ...Array.from(activeDepartments),
          ...domainResults.map((d) => String(d.domain_id)),
        ],
        status: 'completed',
      },
      {
        stage: '3. Distributed Compute & 3 Independent AI Models',
        nodes: ['compute-pool-001', ...results.map((r) => r.node_id)],
        status: completedCount === results.length ? 'completed' : 'partial',
      },
      {
        stage: '4. Cross-Model Comparison & UAMIE Labs',
        nodes: [
          'research-node-001',
          ...(uamieAnalysis ? ['agent-meta-001', 'agent-innovation-001', 'tool-simulation-001', 'verification-audit-001'] : []),
        ],
        status: 'completed',
      },
      {
        stage: '5. Verification, Knowledge Graph & Human Gate',
        nodes: ['verification-001', 'knowledge-001', 'knowledge-graph-001', 'human-expert-001'],
        status: 'pending_human_signoff',
      },
      {
        stage: '6. Final Verified Outcome & Deliverables',
        nodes: ['tool-docgen-001', 'final-outcome-001'],
        status: 'ready',
      },
    ],
    action_checklist: uniqueChecklist,
  };

  logDecision(
    'final-outcome-001',
    'synthesize_final_outcome',
    `Converged ${participatingNodes.size} nodes across ${connectionsTraversed.size} UICP links into final deliverable (${finalOutcome.status})`
  );

  // ----- Reproducibility Record -----
  const inputHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        title: cleanTitle,
        question: cleanQuestion,
        context: cleanContext || '',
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
    record_id: secureId('repro'),
    task_id: taskId,
    input_hash: inputHash,
    participating_nodes: Array.from(participatingNodes),
    connections_traversed: Array.from(connectionsTraversed),
    model_versions: modelVersions,
    mock_mode: executionMode === 'mock',
    created_at: new Date().toISOString(),
  };
  store.saveReproducibility(reproducibility);

  // ----- Phase 18: Record task memory -----
  getMemoryManager().put({
    scope: 'task',
    owner_id: taskId,
    key_name: 'task_summary',
    value: {
      title: cleanTitle,
      agreement_score: comparison.agreement_score,
      professions,
      target_domains: request.target_domains || [],
      input_hash: inputHash,
    },
    provenance: 'orchestrator',
    ttl_seconds: 86400 * 7,
  });

  nodeReg.heartbeat('agent-planning-001');
  nodeReg.heartbeat('verification-001');
  nodeReg.heartbeat('tool-docgen-001');
  nodeReg.heartbeat('final-outcome-001');
  getAuditLog().record(
    'node-user-001',
    'TASK_EXECUTED',
    taskId,
    `Executed '${cleanTitle}' (${executionMode}) across ${results.length} models, ${domainResults.length} domains, ${uamieAnalysis?.professional_team.length || 0} professions (SHA-256: ${inputHash})`
  );

  const marketplaceHints: string[] = [];
  const mkt = getMarketplace();
  if (domainResults.length > 0) {
    marketplaceHints.push('Related domain listings available in /v1/marketplace?listing_type=domain');
  }
  marketplaceHints.push(`Marketplace listings published: ${mkt.list().length}`);

  const report: CombinedReport = {
    task_id: taskId,
    title: cleanTitle,
    question: cleanQuestion,
    professions,
    target_domains: request.target_domains || domainResults.map((d) => String(d.domain_id)),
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
    final_outcome: finalOutcome,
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

  saveTaskReport(report, idempotencyKey);

  return { report, deduplicated: false };
}
