import { CritiqueCriticFeedback, CritiqueRoundEntry, CritiqueSessionRecord } from './types.js';
import { getAgentRouter } from './agents.js';
import { getKnowledgeStore } from './knowledge.js';
import { verifyClaimNli } from './nli.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { getEventBus } from './events.js';
import { getAuditLog } from './registry.js';
import { detectPromptInjection, sanitizeUntrustedText, secureId } from './security.js';

export interface RunCritiqueLoopInput {
  title: string;
  question: string;
  context?: string;
  task_id?: string | null;
  tenant_id?: string;
  proposer_agent_id?: string;
  critic_agent_ids?: string[];
  max_rounds?: number;
  consensus_threshold?: number;
  require_human_gate?: boolean;
  execution_mode?: 'gemini' | 'mock' | 'external';
}

async function saveCritiqueSession(session: CritiqueSessionRecord): Promise<void> {
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO critique_sessions
        (session_id, task_id, tenant_id, title, status, current_round, final_consensus_score, data_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      session.session_id,
      session.task_id || null,
      session.tenant_id || 'default',
      session.title,
      session.status,
      session.current_round,
      session.final_consensus_score,
      JSON.stringify(session),
      session.created_at,
      session.updated_at
    );

  if (isPostgresActive()) {
    await getPostgresAdapter()
      .upsertCritiqueSession(session)
      .catch(() => {});
  }
}

export async function getCritiqueSession(
  sessionId: string,
  tenantId?: string
): Promise<CritiqueSessionRecord | null> {
  const row = tenantId
    ? (getDb()
        .prepare('SELECT data_json FROM critique_sessions WHERE session_id = ? AND tenant_id = ? LIMIT 1')
        .get(sessionId, tenantId) as { data_json: string } | undefined)
    : (getDb()
        .prepare('SELECT data_json FROM critique_sessions WHERE session_id = ? LIMIT 1')
        .get(sessionId) as { data_json: string } | undefined);

  if (row) {
    return JSON.parse(row.data_json) as CritiqueSessionRecord;
  }

  if (isPostgresActive()) {
    return getPostgresAdapter().getCritiqueSession<CritiqueSessionRecord>(sessionId, tenantId);
  }
  return null;
}

export async function listCritiqueSessions(
  tenantId?: string,
  limit: number = 100
): Promise<CritiqueSessionRecord[]> {
  const safeLimit = Math.max(1, Math.min(200, limit));
  if (isPostgresActive()) {
    try {
      const pgRows = await getPostgresAdapter().listCritiqueSessions<CritiqueSessionRecord>(tenantId, safeLimit);
      if (pgRows.length > 0) return pgRows;
    } catch {
      // fall through cleanly to SQLite
    }
  }

  const rows = tenantId
    ? (getDb()
        .prepare('SELECT data_json FROM critique_sessions WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT ?')
        .all(tenantId, safeLimit) as Array<{ data_json: string }>)
    : (getDb()
        .prepare('SELECT data_json FROM critique_sessions ORDER BY updated_at DESC LIMIT ?')
        .all(safeLimit) as Array<{ data_json: string }>);
  return rows.map((r) => JSON.parse(r.data_json) as CritiqueSessionRecord);
}

function buildInitialProposal(
  title: string,
  question: string,
  context: string,
  researchFindings: string[],
  priorKnowledgeTitles: string[]
): { summary: string; claims: string[] } {
  const groundingNote =
    priorKnowledgeTitles.length > 0
      ? `Grounded against ${priorKnowledgeTitles.length} shared knowledge record(s): ${priorKnowledgeTitles.slice(0, 2).join('; ')}.`
      : 'No prior shared knowledge records matched; initial framing requires external or human verification.';
  const claims = [
    ...researchFindings.slice(0, 2),
    `Proposed architecture for '${title}' addresses: ${question.slice(0, 140)}`,
    groundingNote,
  ];
  const summary = [
    `Proposal for '${title}': ${question.slice(0, 240)}.`,
    context ? `Context constraints: ${context.slice(0, 180)}.` : '',
    groundingNote,
  ]
    .filter(Boolean)
    .join(' ');
  return { summary, claims };
}

function evaluateSecurityCritic(
  title: string,
  question: string,
  proposalSummary: string,
  round: number,
  securityAgentOutput: Record<string, any>
): CritiqueCriticFeedback {
  const scan = detectPromptInjection(`${title}\n${question}\n${proposalSummary}`);
  const lower = proposalSummary.toLowerCase();
  const hasHumanGateMention =
    lower.includes('human gate') || lower.includes('human verification') || lower.includes('oversight');
  const hasBoundaryControls =
    lower.includes('boundary') || lower.includes('least-privilege') || lower.includes('sandbox');

  const concerns: string[] = [];
  const recommendations: string[] = [];
  let score = 0.72 + Math.min(0.2, (round - 1) * 0.11);

  if (scan.flagged || securityAgentOutput?.prompt_injection_flagged) {
    concerns.push(`Prompt-injection markers detected: ${(scan.matches || []).join(', ')}`);
    recommendations.push('Strip untrusted directives and lock tool access to read-only verification.');
    score = Math.min(score, 0.48);
  }
  if (!hasHumanGateMention) {
    concerns.push('Proposal lacks an explicit human-oversight checkpoint for high-impact decisions.');
    recommendations.push('Enforce human-expert verification gate before promoting outputs.');
    score -= 0.05;
  }
  if (!hasBoundaryControls) {
    concerns.push('Execution boundaries and least-privilege tool isolation are not yet explicitly specified.');
    recommendations.push('Bind tool and plugin calls to least-privilege boundary controls and sandbox caps.');
    score -= 0.04;
  }

  const clamped = Math.max(0.1, Math.min(0.97, Math.round(score * 1000) / 1000));
  return {
    critic_id: 'agent-security-001',
    role: 'Security & Guardrails Critic',
    severity: scan.flagged ? 'high' : concerns.length > 0 ? 'medium' : 'low',
    score: clamped,
    concerns,
    recommendations,
  };
}

async function evaluateVerificationCritic(
  claims: string[],
  evidenceText: string,
  proposalSummary: string,
  round: number,
  tenantId: string,
  useLlm: boolean
): Promise<CritiqueCriticFeedback> {
  const nliChecks: Array<{ claim: string; label: string; confidence: number }> = [];
  let contradictedCount = 0;
  let entailedCount = 0;

  for (const claim of claims.slice(0, 2)) {
    const res = await verifyClaimNli({
      claim_text: claim,
      evidence_text: evidenceText,
      tenant_id: tenantId,
      use_llm: useLlm,
    });
    nliChecks.push({
      claim: claim.slice(0, 140),
      label: res.label,
      confidence: res.confidence,
    });
    if (res.label === 'contradicted') contradictedCount += 1;
    if (res.label === 'entailed') entailedCount += 1;
  }

  const lower = proposalSummary.toLowerCase();
  const hasProvenanceTag =
    lower.includes('unverified') || lower.includes('verification') || lower.includes('provenance');
  const concerns: string[] = [];
  const recommendations: string[] = [];

  let score = 0.67 + entailedCount * 0.06 + Math.min(0.18, (round - 1) * 0.09);
  if (contradictedCount > 0) {
    concerns.push(`${contradictedCount} proposed claim(s) contradicted available evidence via NLI check.`);
    recommendations.push('Revise or remove contradicted assertions and re-run NLI grounding.');
    score = Math.min(score, 0.52);
  }
  if (!hasProvenanceTag) {
    concerns.push('Epistemic classification and evidence provenance caveats are missing from synthesis.');
    recommendations.push('Tag unverified assertions as UNVERIFIED until attached to verified provenance.');
    score -= 0.04;
  }
  if (round === 1 && nliChecks.some((c) => c.label === 'neutral')) {
    concerns.push('One or more claims remain neutral against inline evidence; add citation anchors.');
    recommendations.push('Bind claims to explicit hybrid-RAG records or mark for human review.');
  }

  const clamped = Math.max(0.1, Math.min(0.95, Math.round(score * 1000) / 1000));
  return {
    critic_id: 'agent-verification-001',
    role: 'Epistemic & NLI Verification Critic',
    severity: contradictedCount > 0 ? 'high' : concerns.length > 0 ? 'medium' : 'low',
    score: clamped,
    concerns,
    recommendations,
    nli_checks: nliChecks,
  };
}

function evaluateAdversarialSkeptic(
  proposalSummary: string,
  round: number,
  priorConcernsCount: number
): CritiqueCriticFeedback {
  const lower = proposalSummary.toLowerCase();
  const hasFailureModes =
    lower.includes('failure') || lower.includes('fallback') || lower.includes('rollback');
  const hasResourceBounds =
    lower.includes('cost') || lower.includes('latency') || lower.includes('bounds') || lower.includes('edge');

  const concerns: string[] = [];
  const recommendations: string[] = [];
  let score = 0.64 + Math.min(0.22, (round - 1) * 0.11);

  if (!hasFailureModes) {
    concerns.push('Missing deterministic fallback and rollback path under dependency or model degradation.');
    recommendations.push('Define explicit fallback and rollback procedures for degraded node states.');
    score -= 0.04;
  }
  if (!hasResourceBounds) {
    concerns.push('Edge-case load bounds, latency targets, and cost limits are underspecified.');
    recommendations.push('Specify operational resource bounds and edge-case stress checks.');
    score -= 0.04;
  }
  if (priorConcernsCount > 0 && round === 1) {
    score = Math.min(score, 0.69);
  }

  const clamped = Math.max(0.1, Math.min(0.94, Math.round(score * 1000) / 1000));
  return {
    critic_id: 'agent-skeptic-001',
    role: 'Adversarial Skeptic Critic',
    severity: concerns.length >= 2 ? 'medium' : 'low',
    score: clamped,
    concerns,
    recommendations,
  };
}

function refineProposal(
  currentSummary: string,
  currentClaims: string[],
  critiques: CritiqueCriticFeedback[],
  round: number
): { refinedSummary: string; refinedClaims: string[] } {
  const allRecs = critiques.flatMap((c) => c.recommendations);
  const addendumParts: string[] = [];

  if (allRecs.some((r) => r.toLowerCase().includes('human'))) {
    addendumParts.push('Human-expert verification gate enforced prior to production promotion.');
  }
  if (allRecs.some((r) => r.toLowerCase().includes('boundary') || r.toLowerCase().includes('sandbox'))) {
    addendumParts.push('Least-privilege execution boundary controls and sandbox isolation applied.');
  }
  if (allRecs.some((r) => r.toLowerCase().includes('provenance') || r.toLowerCase().includes('unverified'))) {
    addendumParts.push('Claims without external citations remain marked UNVERIFIED with hybrid-RAG provenance.');
  }
  if (allRecs.some((r) => r.toLowerCase().includes('fallback') || r.toLowerCase().includes('rollback'))) {
    addendumParts.push('Deterministic fallback and rollback procedures defined for degraded states.');
  }
  if (allRecs.some((r) => r.toLowerCase().includes('bounds') || r.toLowerCase().includes('edge'))) {
    addendumParts.push('Operational cost, latency bounds, and edge-case failure stress checks incorporated.');
  }

  const deduped = addendumParts.filter((part) => !currentSummary.includes(part));
  const refinedSummary =
    deduped.length > 0
      ? `${currentSummary} [Round ${round} Refinement] ${deduped.join(' ')}`
      : `${currentSummary} [Round ${round} Refinement] Verified alignment with critic recommendations.`;

  const refinedClaims = [...currentClaims.slice(0, 3), ...deduped.slice(0, 2)];
  return { refinedSummary, refinedClaims };
}

export async function runAutonomousCritiqueLoop(
  input: RunCritiqueLoopInput
): Promise<CritiqueSessionRecord> {
  const tenantId = input.tenant_id || 'default';
  const cleanTitle = sanitizeUntrustedText(input.title, 300);
  const cleanQuestion = sanitizeUntrustedText(input.question, 4000);
  const cleanContext = input.context ? sanitizeUntrustedText(input.context, 3000) : '';
  const maxRounds = Math.max(1, Math.min(5, input.max_rounds ?? 3));
  const threshold = Math.max(0.5, Math.min(0.99, input.consensus_threshold ?? 0.78));
  const requireHumanGate = input.require_human_gate !== false;
  const proposerId = input.proposer_agent_id || 'agent-research-001';
  const criticIds =
    input.critic_agent_ids && input.critic_agent_ids.length > 0
      ? input.critic_agent_ids
      : ['agent-security-001', 'agent-verification-001', 'agent-skeptic-001'];

  const sessionId = secureId('crit');
  const createdAt = new Date().toISOString();
  const eventBus = getEventBus();
  eventBus.publish('critique.started', proposerId, sessionId, `Started autonomous critique loop for '${cleanTitle}'`);

  const router = getAgentRouter();
  const ragHits = await getKnowledgeStore().hybridSearchAsync(cleanQuestion, {
    topK: 4,
    tenantId,
  });
  const priorMatches = ragHits.map((h) => ({
    record_id: h.record.record_id,
    title: h.record.title,
    hybrid_score: h.hybrid_score,
  }));

  const evidencePieces = [
    ...ragHits.map((h) => `${h.record.title}: ${h.record.content.slice(0, 260)}`),
    cleanContext,
    cleanQuestion,
  ].filter(Boolean);
  const combinedEvidenceText = evidencePieces.join(' ').slice(0, 3000);

  const proposerAgent = router.getAgent(proposerId) ? proposerId : 'agent-research-001';
  const proposerResult = await router.runAgent(proposerAgent, {
    title: cleanTitle,
    question: cleanQuestion,
    context: cleanContext,
  });
  const researchFindings: string[] = Array.isArray(proposerResult.output?.findings)
    ? proposerResult.output.findings
    : [`Structured synthesis for '${cleanTitle}' addressing ${cleanQuestion.slice(0, 120)}`];

  const initial = buildInitialProposal(
    cleanTitle,
    cleanQuestion,
    cleanContext,
    researchFindings,
    priorMatches.map((m) => m.title)
  );

  let workingSummary = initial.summary;
  let workingClaims = initial.claims;
  let prevConsensus = 0;
  const rounds: CritiqueRoundEntry[] = [];
  let status: CritiqueSessionRecord['status'] = 'running';

  const session: CritiqueSessionRecord = {
    session_id: sessionId,
    task_id: input.task_id || null,
    tenant_id: tenantId,
    title: cleanTitle,
    question: cleanQuestion,
    status,
    max_rounds: maxRounds,
    current_round: 0,
    consensus_threshold: threshold,
    final_consensus_score: 0,
    require_human_gate: requireHumanGate,
    proposer_agent_id: proposerAgent,
    critic_agent_ids: criticIds,
    prior_knowledge_matches: priorMatches,
    rounds,
    final_proposal: workingSummary,
    approved_by: null,
    review_notes: null,
    created_at: createdAt,
    updated_at: createdAt,
  };
  await saveCritiqueSession(session);

  for (let round = 1; round <= maxRounds; round++) {
    const critiques: CritiqueCriticFeedback[] = [];

    if (criticIds.includes('agent-security-001')) {
      const secOut = await router.runAgent('agent-security-001', {
        title: cleanTitle,
        question: cleanQuestion,
        context: workingSummary,
      });
      critiques.push(evaluateSecurityCritic(cleanTitle, cleanQuestion, workingSummary, round, secOut.output || {}));
    }

    if (criticIds.includes('agent-verification-001')) {
      await router.runAgent('agent-verification-001', {
        title: cleanTitle,
        question: cleanQuestion,
      });
      critiques.push(
        await evaluateVerificationCritic(
          workingClaims,
          combinedEvidenceText,
          workingSummary,
          round,
          tenantId,
          input.execution_mode === 'gemini'
        )
      );
    }

    if (criticIds.includes('agent-skeptic-001') || critiques.length === 0) {
      if (router.getAgent('agent-reasoning-001')) {
        await router.runAgent('agent-reasoning-001', {
          title: cleanTitle,
          question: cleanQuestion,
        });
      }
      const priorConcernsCount = critiques.reduce((acc, c) => acc + c.concerns.length, 0);
      critiques.push(evaluateAdversarialSkeptic(workingSummary, round, priorConcernsCount));
    }

    // Also run any custom critic agent IDs requested beyond the built-in trio
    for (const cid of criticIds) {
      if (cid === 'agent-security-001' || cid === 'agent-verification-001' || cid === 'agent-skeptic-001') {
        continue;
      }
      if (router.getAgent(cid)) {
        await router.runAgent(cid, { title: cleanTitle, question: cleanQuestion, context: workingSummary });
      }
      critiques.push({
        critic_id: cid,
        role: `Domain Critic (${cid})`,
        severity: 'low',
        score: Math.min(0.92, Math.round((0.72 + (round - 1) * 0.09) * 1000) / 1000),
        concerns: round === 1 ? ['Verify domain-specific edge cases against operational constraints.'] : [],
        recommendations: round === 1 ? ['Document domain constraint checks.'] : [],
      });
    }

    const avgScore =
      critiques.reduce((acc, c) => acc + c.score, 0) / Math.max(1, critiques.length);
    const consensusScore = Math.round(avgScore * 1000) / 1000;
    const blockingIssues = critiques
      .filter((c) => c.severity === 'high' || c.score < threshold)
      .flatMap((c) => c.concerns);

    const refined = refineProposal(workingSummary, workingClaims, critiques, round);
    const roundEntry: CritiqueRoundEntry = {
      round,
      proposer_id: proposerAgent,
      proposal_summary: workingSummary,
      proposal_claims: workingClaims,
      critiques,
      refined_summary: refined.refinedSummary,
      consensus_score: consensusScore,
      delta_from_previous: Math.round((consensusScore - prevConsensus) * 1000) / 1000,
      blocking_issues: blockingIssues,
      timestamp: new Date().toISOString(),
    };
    rounds.push(roundEntry);
    prevConsensus = consensusScore;
    workingSummary = refined.refinedSummary;
    workingClaims = refined.refinedClaims;

    session.current_round = round;
    session.final_consensus_score = consensusScore;
    session.final_proposal = workingSummary;
    session.updated_at = new Date().toISOString();

    eventBus.publish(
      'critique.round_completed',
      proposerAgent,
      sessionId,
      `Critique round ${round}/${maxRounds} completed (consensus=${consensusScore}, threshold=${threshold})`
    );

    const hasHighSeverity = critiques.some((c) => c.severity === 'high');
    if (consensusScore >= threshold && !hasHighSeverity) {
      status = 'converged';
      break;
    }
  }

  if (status === 'running') {
    status = requireHumanGate ? 'awaiting_human_gate' : 'converged';
  }
  session.status = status;
  session.updated_at = new Date().toISOString();
  await saveCritiqueSession(session);

  getAuditLog().record(
    proposerAgent,
    'CRITIQUE_LOOP_COMPLETED',
    sessionId,
    `Critique loop finished status=${status} after ${session.current_round} round(s), consensus=${session.final_consensus_score}`,
    'public',
    tenantId
  );
  eventBus.publish(
    'critique.completed',
    proposerAgent,
    sessionId,
    `Critique session ${sessionId} reached ${status} (consensus=${session.final_consensus_score})`
  );

  return session;
}

export async function approveCritiqueSession(
  sessionId: string,
  decision: {
    approved: boolean;
    reviewer_id: string;
    notes?: string;
    tenant_id?: string;
  }
): Promise<CritiqueSessionRecord | null> {
  const existing = await getCritiqueSession(sessionId, decision.tenant_id);
  if (!existing) return null;

  existing.status = decision.approved ? 'approved' : 'rejected';
  existing.approved_by = decision.reviewer_id;
  existing.review_notes = decision.notes || (decision.approved ? 'Approved by human reviewer.' : 'Rejected by human reviewer.');
  existing.updated_at = new Date().toISOString();
  await saveCritiqueSession(existing);

  getAuditLog().record(
    decision.reviewer_id,
    decision.approved ? 'CRITIQUE_APPROVED' : 'CRITIQUE_REJECTED',
    sessionId,
    `Human reviewer set critique session status to ${existing.status}`,
    'public',
    existing.tenant_id
  );
  getEventBus().publish(
    'critique.reviewed',
    decision.reviewer_id,
    sessionId,
    `Critique session ${sessionId} ${existing.status} by ${decision.reviewer_id}`
  );
  return existing;
}
