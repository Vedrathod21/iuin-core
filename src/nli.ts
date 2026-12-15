import { GoogleGenAI } from '@google/genai';
import { embedTextAsync } from './embeddings.js';
import { cosineSimilarity } from './knowledge.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { safeFetchExternal, secureId } from './security.js';

export type NliLabel = 'entailed' | 'neutral' | 'contradicted';

export interface NliVerificationRecord {
  verification_id: string;
  claim_id?: string | null;
  record_id?: string | null;
  tenant_id: string;
  claim_text: string;
  evidence_text: string;
  source_uri?: string | null;
  label: NliLabel;
  confidence: number;
  citation_reachable?: boolean | null;
  citation_status_code?: number | null;
  method: 'gemini_nli' | 'deterministic_nli';
  rationale: string;
  created_at: string;
}

let geminiClient: GoogleGenAI | null = null;
let nliStats = {
  total: 0,
  entailed: 0,
  neutral: 0,
  contradicted: 0,
  citation_checks: 0,
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

const OPPOSING_PAIRS: Array<[string, string]> = [
  ['must ', 'avoid '],
  ['always ', 'never '],
  ['increase', 'reduce'],
  ['enable', 'disable'],
  ['safe', 'unsafe'],
  ['sufficient', 'insufficient'],
  ['required', 'optional'],
  ['supported', 'unsupported'],
  ['true', 'false'],
  ['approved', 'rejected'],
];

function extractNumbers(text: string): string[] {
  return text.match(/\b\d+(?:\.\d+)?\b/g) || [];
}

function tokenizeContent(text: string): Set<string> {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have']);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stop.has(w))
  );
}

async function runDeterministicNli(
  claim: string,
  evidence: string
): Promise<{ label: NliLabel; confidence: number; rationale: string }> {
  const lc = claim.toLowerCase();
  const le = evidence.toLowerCase();

  const [vecC, vecE] = await Promise.all([
    embedTextAsync(claim, { provider: 'local_hash' }),
    embedTextAsync(evidence, { provider: 'local_hash' }),
  ]);
  const sim = cosineSimilarity(vecC.vector, vecE.vector);

  const claimTerms = tokenizeContent(claim);
  const evidenceTerms = tokenizeContent(evidence);
  const overlap = Array.from(claimTerms).filter((t) => evidenceTerms.has(t));
  const overlapRatio = overlap.length / Math.max(1, claimTerms.size);

  // Check negation / polarity conflicts
  const claimHasNot = /\b(not|no|never|cannot|fails|unsupported|unsafe)\b/.test(lc);
  const evidenceHasNot = /\b(not|no|never|cannot|fails|unsupported|unsafe)\b/.test(le);
  if (claimHasNot !== evidenceHasNot && (sim >= 0.32 || overlapRatio >= 0.35)) {
    return {
      label: 'contradicted',
      confidence: Math.round(Math.min(0.95, 0.65 + sim * 0.3) * 1000) / 1000,
      rationale: `Polarity negation mismatch between claim and evidence over shared concepts (${overlap.slice(0, 4).join(', ')}).`,
    };
  }

  for (const [a, b] of OPPOSING_PAIRS) {
    if ((lc.includes(a) && le.includes(b)) || (lc.includes(b) && le.includes(a))) {
      return {
        label: 'contradicted',
        confidence: 0.84,
        rationale: `Opposing semantic predicates detected ('${a.trim()}' vs '${b.trim()}').`,
      };
    }
  }

  // Numeric mismatch check on high-overlap statements
  const numsC = extractNumbers(lc);
  const numsE = extractNumbers(le);
  if (numsC.length > 0 && numsE.length > 0 && numsC[0] !== numsE[0] && (sim >= 0.38 || overlapRatio >= 0.4)) {
    return {
      label: 'contradicted',
      confidence: 0.78,
      rationale: `Quantitative discrepancy detected (claim=${numsC[0]} vs evidence=${numsE[0]}).`,
    };
  }

  const combinedScore = sim * 0.55 + overlapRatio * 0.45;
  if (combinedScore >= 0.42 || (overlap.length >= 3 && overlapRatio >= 0.45)) {
    return {
      label: 'entailed',
      confidence: Math.round(Math.min(0.96, 0.55 + combinedScore * 0.5) * 1000) / 1000,
      rationale: `Evidence substantiates claim (cosine=${sim}, lexical_overlap=${Math.round(overlapRatio * 100)}%, matched=${overlap.slice(0, 5).join(', ')}).`,
    };
  }

  return {
    label: 'neutral',
    confidence: Math.round((0.5 + (0.42 - combinedScore) * 0.5) * 1000) / 1000,
    rationale: `Insufficient semantic or factual overlap (cosine=${sim}, overlap=${Math.round(overlapRatio * 100)}%) to confirm or refute claim.`,
  };
}

async function runGeminiNli(
  claim: string,
  evidence: string
): Promise<{ label: NliLabel; confidence: number; rationale: string }> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY not configured');
  }
  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    store: false,
    input: [
      'Evaluate Natural Language Inference (NLI) between the CLAIM and the EVIDENCE.',
      `CLAIM: ${claim}`,
      `EVIDENCE: ${evidence}`,
      'Return JSON with label ("entailed" | "neutral" | "contradicted"), confidence (0..1), and concise rationale.',
    ].join('\n\n'),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          label: { type: 'string', enum: ['entailed', 'neutral', 'contradicted'] },
          confidence: { type: 'number' },
          rationale: { type: 'string' },
        },
        required: ['label', 'confidence', 'rationale'],
      },
    },
  });

  const parsed = JSON.parse((interaction.output_text || '{}').trim());
  const rawLabel = String(parsed.label || 'neutral').toLowerCase();
  const label: NliLabel =
    rawLabel === 'entailed' || rawLabel === 'contradicted' ? rawLabel : 'neutral';
  const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0.7));
  return {
    label,
    confidence: Math.round(confidence * 1000) / 1000,
    rationale: String(parsed.rationale || 'Gemini NLI classification completed.'),
  };
}

export async function verifyCitationUrl(
  url: string,
  claimText?: string
): Promise<{
  url: string;
  reachable: boolean;
  status_code: number | null;
  title: string | null;
  snippet: string;
  error?: string;
  nli?: { label: NliLabel; confidence: number; rationale: string };
}> {
  nliStats.citation_checks += 1;
  try {
    const resp = await safeFetchExternal(url, { timeoutMs: 6000, maxRedirects: 3 });
    const html = await resp.text();
    const titleMatch = html.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 3000);

    const base = {
      url,
      reachable: resp.ok,
      status_code: resp.status,
      title: titleMatch ? titleMatch[1].trim() : null,
      snippet: cleaned.slice(0, 600),
    };

    if (claimText && cleaned.length > 0 && resp.ok) {
      const nli = await runDeterministicNli(claimText, cleaned);
      return { ...base, nli };
    }
    return base;
  } catch (err: any) {
    return {
      url,
      reachable: false,
      status_code: null,
      title: null,
      snippet: '',
      error: err?.message || String(err),
    };
  }
}

export async function verifyClaimNli(params: {
  claim_text: string;
  evidence_text?: string;
  source_uri?: string | null;
  claim_id?: string | null;
  record_id?: string | null;
  tenant_id?: string;
  use_llm?: boolean;
  verify_citation?: boolean;
}): Promise<NliVerificationRecord> {
  const tenantId = params.tenant_id || 'default';
  let evidenceText = (params.evidence_text || '').trim();
  let citationReachable: boolean | null = null;
  let citationStatusCode: number | null = null;

  if (params.source_uri && params.verify_citation !== false) {
    const cit = await verifyCitationUrl(params.source_uri, params.claim_text);
    citationReachable = cit.reachable;
    citationStatusCode = cit.status_code;
    if (!evidenceText && cit.snippet) {
      evidenceText = cit.snippet;
    }
  }

  let verdict: { label: NliLabel; confidence: number; rationale: string };
  let method: 'gemini_nli' | 'deterministic_nli' = 'deterministic_nli';

  const shouldTryGemini =
    params.use_llm === true ||
    (process.env.MOCK_MODE === 'false' && Boolean(process.env.GEMINI_API_KEY?.trim()));

  if (!evidenceText) {
    verdict = {
      label: 'neutral',
      confidence: 0.9,
      rationale:
        citationReachable === false
          ? 'Source URI could not be reached or blocked by SSRF policy, and no evidence text was provided.'
          : 'No evidence text provided to verify claim.',
    };
  } else if (shouldTryGemini) {
    try {
      verdict = await runGeminiNli(params.claim_text, evidenceText);
      method = 'gemini_nli';
    } catch {
      verdict = await runDeterministicNli(params.claim_text, evidenceText);
    }
  } else {
    verdict = await runDeterministicNli(params.claim_text, evidenceText);
  }

  nliStats.total += 1;
  nliStats[verdict.label] += 1;

  const rec: NliVerificationRecord = {
    verification_id: secureId('nli'),
    claim_id: params.claim_id || null,
    record_id: params.record_id || null,
    tenant_id: tenantId,
    claim_text: params.claim_text,
    evidence_text: evidenceText.slice(0, 2000),
    source_uri: params.source_uri || null,
    label: verdict.label,
    confidence: verdict.confidence,
    citation_reachable: citationReachable,
    citation_status_code: citationStatusCode,
    method,
    rationale: verdict.rationale,
    created_at: new Date().toISOString(),
  };

  getDb()
    .prepare(
      `INSERT INTO nli_verifications
        (verification_id, claim_id, record_id, tenant_id, claim_text, evidence_text, source_uri, label, confidence, citation_reachable, citation_status_code, method, rationale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      rec.verification_id,
      rec.claim_id || null,
      rec.record_id || null,
      rec.tenant_id,
      rec.claim_text,
      rec.evidence_text,
      rec.source_uri || null,
      rec.label,
      rec.confidence,
      rec.citation_reachable === null || rec.citation_reachable === undefined ? null : rec.citation_reachable ? 1 : 0,
      rec.citation_status_code ?? null,
      rec.method,
      rec.rationale,
      rec.created_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().insertNliVerification(rec).catch(() => {});
  }

  return rec;
}

export function listNliVerifications(options?: {
  record_id?: string;
  tenant_id?: string;
  limit?: number;
}): NliVerificationRecord[] {
  const limit = Math.max(1, Math.min(200, options?.limit || 50));
  const db = getDb();
  const rows = options?.record_id
    ? (db
        .prepare(
          'SELECT * FROM nli_verifications WHERE record_id = ? AND (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT ?'
        )
        .all(options.record_id, options?.tenant_id || null, options?.tenant_id || null, limit) as unknown as any[])
    : (db
        .prepare(
          'SELECT * FROM nli_verifications WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT ?'
        )
        .all(options?.tenant_id || null, options?.tenant_id || null, limit) as unknown as any[]);

  return rows.map((r) => ({
    verification_id: r.verification_id,
    claim_id: r.claim_id,
    record_id: r.record_id,
    tenant_id: r.tenant_id,
    claim_text: r.claim_text,
    evidence_text: r.evidence_text,
    source_uri: r.source_uri,
    label: r.label as NliLabel,
    confidence: Number(r.confidence),
    citation_reachable: r.citation_reachable === null ? null : Boolean(r.citation_reachable),
    citation_status_code: r.citation_status_code,
    method: r.method,
    rationale: r.rationale,
    created_at: r.created_at,
  }));
}

export function getNliMetrics() {
  return { ...nliStats };
}
