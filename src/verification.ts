import { ModelResult, ComparisonSummary, VerificationNote } from './types.js';

function normalizeText(text: string): string {
  return text.toLowerCase().trim().split(/\s+/).join(' ');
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

  // Build token sets for simple Jaccard overlap scoring
  const allTokens: Array<Set<string>> = [];
  for (const r of completed) {
    const tokens = new Set<string>();
    for (const f of r.findings) {
      for (const word of normalizeText(f).split(' ')) {
        if (word.length > 0) tokens.add(word);
      }
    }
    allTokens.push(tokens);
  }

  let agreement = 1.0;
  if (allTokens.length >= 2) {
    const scores: number[] = [];
    for (let i = 0; i < allTokens.length; i++) {
      for (let j = i + 1; j < allTokens.length; j++) {
        const s1 = allTokens[i];
        const s2 = allTokens[j];
        let inter = 0;
        for (const t of s1) {
          if (s2.has(t)) inter++;
        }
        const union = new Set([...s1, ...s2]).size || 1;
        scores.push(inter / union);
      }
    }
    agreement = scores.reduce((a, b) => a + b, 0) / scores.length;
  }

  // Common findings (appear in at least 2 models after normalization)
  const normMap = new Map<string, string[]>();
  for (const r of completed) {
    for (const f of r.findings) {
      const key = normalizeText(f);
      if (!normMap.has(key)) normMap.set(key, []);
      normMap.get(key)!.push(f);
    }
  }

  const common: string[] = [];
  const unique: Record<string, string[]> = {};
  for (const r of completed) {
    unique[r.node_id] = [];
  }

  for (const [key, originals] of normMap.entries()) {
    if (originals.length >= 2) {
      common.push(originals[0]);
    } else {
      for (const r of completed) {
        if (r.findings.some((f) => normalizeText(f) === key)) {
          unique[r.node_id].push(originals[0]);
          break;
        }
      }
    }
  }

  const conflicts: string[] = [];
  const negativeMarkers = ['not ', 'never ', 'cannot ', 'avoid ', 'risk', 'conflict', 'fail', 'insufficient', 'unverified', 'limit'];

  // Flag unique model findings that highlight distinct perspectives or caution/risk divergences
  for (const r of completed) {
    const modelUnique = unique[r.node_id] || [];
    for (const item of modelUnique.slice(0, 2)) {
      const lower = item.toLowerCase();
      const hasTension = negativeMarkers.some((m) => lower.includes(m));
      if (hasTension || completed.length > 1) {
        conflicts.push(
          `[${r.node_id}] ${hasTension ? 'Caution/divergence' : 'Unconfirmed unique claim'}: ${item}`
        );
      }
    }
  }

  const notes = [
    'Comparison uses lexical overlap and divergence heuristics (prototype limitation).',
    'Semantic contradiction detection and independent evidence retrieval require human verification.',
    'Model agreement is not proof of truth.',
  ];

  return {
    common_findings: common,
    unique_findings: unique,
    conflicts: conflicts.slice(0, 6),
    agreement_score: Math.round(agreement * 1000) / 1000,
    notes,
  };
}

export function generateVerificationNotes(results: ModelResult[]): VerificationNote[] {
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
      notes.push({
        claim: finding,
        status: 'UNVERIFIED',
        method: 'lexical_prototype',
        note: 'No independent source retrieval performed. Claim remains unverified pending evidence engine.',
      });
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
    `Lexical agreement score: ${comparison.agreement_score}.`,
  ];
  if (comparison.common_findings.length > 0) {
    parts.push(`Shared themes across models: ${comparison.common_findings.slice(0, 3).join('; ')}.`);
  }
  parts.push(
    'All claims remain UNVERIFIED. Independent evidence collection and human review are required before operational use.'
  );
  return parts.join(' ');
}
