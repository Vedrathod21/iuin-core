import { ModelResult, ComparisonSummary, VerificationNote } from './types.js';
import { computeTextEmbedding, cosineSimilarity, getKnowledgeStore } from './knowledge.js';

function normalizeText(text: string): string {
  return text.toLowerCase().trim().split(/\s+/).join(' ');
}

const OPPOSING_MARKERS = [
  ['must ', 'avoid '],
  ['always ', 'never '],
  ['increase', 'reduce'],
  ['enable', 'disable'],
  ['safe', 'unsafe'],
  ['sufficient', 'insufficient'],
  ['required', 'optional'],
];

function extractNumbers(text: string): string[] {
  return text.match(/\b\d+(?:\.\d+)?\b/g) || [];
}

function hasSemanticContradiction(a: string, b: string): boolean {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  for (const [pos, neg] of OPPOSING_MARKERS) {
    if ((la.includes(pos) && lb.includes(neg)) || (la.includes(neg) && lb.includes(pos))) {
      return true;
    }
  }
  const numsA = extractNumbers(la);
  const numsB = extractNumbers(lb);
  if (numsA.length > 0 && numsB.length > 0 && numsA[0] !== numsB[0]) {
    const sim = cosineSimilarity(computeTextEmbedding(a), computeTextEmbedding(b));
    if (sim > 0.45) return true;
  }
  return false;
}

export function compareResults(results: ModelResult[]): ComparisonSummary {
  const completed = results.filter((r) => r.status === 'completed');
  if (completed.length === 0) {
    return {
      common_findings: [],
      unique_findings: {},
      conflicts: [],
      agreement_score: 0.0,
      notes: ['No completed model results to compare.'],
    };
  }

  // Compute pairwise embedding cosine similarity across model findings
  const modelVectors = completed.map((r) => computeTextEmbedding(r.findings.join(' ')));
  let agreement = 1.0;
  if (modelVectors.length >= 2) {
    const scores: number[] = [];
    for (let i = 0; i < modelVectors.length; i++) {
      for (let j = i + 1; j < modelVectors.length; j++) {
        scores.push(cosineSimilarity(modelVectors[i], modelVectors[j]));
      }
    }
    agreement = scores.reduce((a, b) => a + b, 0) / scores.length;
  }

  // Semantic clustering of findings across models (cosine >= 0.48 or normalized match)
  const common: string[] = [];
  const unique: Record<string, string[]> = {};
  for (const r of completed) {
    unique[r.node_id] = [];
  }

  const allEntries: Array<{ nodeId: string; text: string; vec: number[] }> = [];
  for (const r of completed) {
    for (const f of r.findings) {
      allEntries.push({ nodeId: r.node_id, text: f, vec: computeTextEmbedding(f) });
    }
  }

  const matchedCommonNorm = new Set<string>();
  const conflicts: string[] = [];

  for (let i = 0; i < allEntries.length; i++) {
    const a = allEntries[i];
    let hasCrossModelMatch = false;
    for (let j = 0; j < allEntries.length; j++) {
      if (i === j || a.nodeId === allEntries[j].nodeId) continue;
      const b = allEntries[j];
      const sim = cosineSimilarity(a.vec, b.vec);
      if (normalizeText(a.text) === normalizeText(b.text) || sim >= 0.48) {
        hasCrossModelMatch = true;
        if (hasSemanticContradiction(a.text, b.text) && conflicts.length < 6) {
          conflicts.push(
            `Contradiction [${a.nodeId} vs ${b.nodeId}]: "${a.text.slice(0, 90)}" <-> "${b.text.slice(0, 90)}"`
          );
        }
      }
    }
    if (hasCrossModelMatch) {
      const norm = normalizeText(a.text);
      if (!matchedCommonNorm.has(norm)) {
        matchedCommonNorm.add(norm);
        common.push(a.text);
      }
    } else {
      unique[a.nodeId].push(a.text);
    }
  }

  const negativeMarkers = ['not ', 'never ', 'cannot ', 'avoid ', 'risk', 'conflict', 'fail', 'insufficient', 'unverified', 'limit'];
  for (const r of completed) {
    for (const item of (unique[r.node_id] || []).slice(0, 2)) {
      if (conflicts.length >= 6) break;
      const lower = item.toLowerCase();
      const hasTension = negativeMarkers.some((m) => lower.includes(m));
      if (hasTension || completed.length > 1) {
        conflicts.push(
          `[${r.node_id}] ${hasTension ? 'Caution/divergence' : 'Unconfirmed unique claim'}: ${item}`
        );
      }
    }
  }

  return {
    common_findings: common,
    unique_findings: unique,
    conflicts: conflicts.slice(0, 6),
    agreement_score: Math.round(agreement * 1000) / 1000,
    notes: [
      'Semantic similarity evaluated via hashed n-gram vector embeddings + contradiction heuristics.',
      'Claims remain UNVERIFIED until matched against human-reviewed sources.',
      'Model consensus alone is never treated as proof.',
    ],
  };
}

export function generateVerificationNotes(results: ModelResult[]): VerificationNote[] {
  const store = getKnowledgeStore();
  const notes: VerificationNote[] = [];

  for (const r of results) {
    if (r.status !== 'completed') {
      notes.push({
        claim: `Result from ${r.node_id}`,
        status: 'UNVERIFIED',
        method: 'status_check',
        note: `Execution failed or incomplete: ${r.error || 'unknown'}`,
      });
      continue;
    }

    for (const finding of r.findings.slice(0, 3)) {
      const ragHits = store.semanticSearch(finding, 2);
      const verifiedHit = ragHits.find(
        (h) =>
          h.similarity_score >= 0.45 &&
          (h.record.verification_status === 'SUPPORTED' || h.record.verification_status === 'HUMAN_REVIEWED')
      );

      if (verifiedHit) {
        notes.push({
          claim: finding,
          status: 'PARTIALLY_SUPPORTED',
          method: 'rag_knowledge_match',
          note: `Matched existing verified record '${verifiedHit.record.record_id}' (sim=${verifiedHit.similarity_score}); confirm applicability for current task.`,
        });
      } else {
        notes.push({
          claim: finding,
          status: 'UNVERIFIED',
          method: 'semantic_claim_extraction',
          note: 'No verified knowledge source attached yet. Requires citation or human expert sign-off.',
        });
      }
    }
  }
  return notes;
}

export function buildExecutiveSummary(
  title: string,
  results: ModelResult[],
  comparison: ComparisonSummary
): string {
  const completed = results.filter((r) => r.status === 'completed');
  const failed = results.filter((r) => r.status !== 'completed');
  const parts = [
    `IUIN collaborative research task '${title}' was processed by ${results.length} independent model nodes.`,
    `${completed.length} nodes completed successfully; ${failed.length} failed or timed out.`,
    `Semantic agreement score: ${comparison.agreement_score}.`,
  ];
  if (comparison.common_findings.length > 0) {
    parts.push(`Shared themes across models: ${comparison.common_findings.slice(0, 3).join('; ')}.`);
  }
  parts.push(
    'Unverified claims remain marked UNVERIFIED until human expert review or verified source binding.'
  );
  return parts.join(' ');
}

export {
  verifyClaimNli,
  verifyMultiSourceNli,
  verifyCitationUrl,
  computeCitationQualityScore,
  groundClaimWithScholarlySources,
  compareAndLinkClaims,
  listNliVerifications,
  listMultiSourceNliVerifications,
  getNliMetrics,
  type NliVerificationRecord,
  type MultiSourceNliRecord,
  type CitationQualityScore,
  type NliLabel,
} from './nli.js';

import { verifyClaimNli, NliVerificationRecord } from './nli.js';

export async function verifyKnowledgeRecordWithNli(
  recordId: string,
  evidenceText: string,
  options?: { source_uri?: string; tenant_id?: string; use_llm?: boolean }
): Promise<NliVerificationRecord[]> {
  const store = getKnowledgeStore();
  const rec = store.get(recordId);
  if (!rec) return [];
  const claims = rec.claims.length > 0 ? rec.claims : [rec.title];
  const results: NliVerificationRecord[] = [];
  for (const claim of claims.slice(0, 10)) {
    const res = await verifyClaimNli({
      claim_text: claim,
      evidence_text: evidenceText,
      source_uri: options?.source_uri || null,
      record_id: recordId,
      tenant_id: options?.tenant_id || 'default',
      use_llm: options?.use_llm,
    });
    results.push(res);
  }
  return results;
}
