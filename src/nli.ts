import { GoogleGenAI } from '@google/genai';
import { embedTextAsync } from './embeddings.js';
import { cosineSimilarity, getKnowledgeStore } from './knowledge.js';
import { KnowledgeLineageEdge } from './types.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { safeFetchExternal, secureId } from './security.js';
import {
  ScholarlyProvider,
  ScholarlyReference,
  detectScholarlySource,
  resolveScholarlyReference,
  searchScholarlyLiterature,
} from './scholarly.js';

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
  citation_quality?: CitationQualityScore;
  scholarly_grounding?: ScholarlyReference | null;
  lineage_edge?: KnowledgeLineageEdge | null;
  method: 'gemini_nli' | 'deterministic_nli';
  rationale: string;
  created_at: string;
}

export interface CitationQualityScore {
  overall_score: number;
  tier: 'authoritative' | 'credible' | 'moderate' | 'low' | 'unverifiable';
  reachability: number;
  domain_authority: number;
  lexical_grounding: number;
  freshness: number;
  breakdown: {
    reachability_score: number;
    domain_authority_score: number;
    lexical_grounding_score: number;
    freshness_score: number;
  };
  notes: string[];
}

export interface MultiSourceNliInput {
  source_id?: string;
  source_uri?: string | null;
  source_title?: string | null;
  evidence_text?: string;
  published_at?: string | null;
  doi?: string | null;
  arxiv_id?: string | null;
  scholarly_prefetched?: ScholarlyReference | null;
}

export interface MultiSourceNliSourceVerdict {
  source_id: string;
  source_uri: string | null;
  source_title: string | null;
  verification_id: string;
  label: NliLabel;
  confidence: number;
  method: 'gemini_nli' | 'deterministic_nli';
  citation_reachable: boolean | null;
  citation_status_code: number | null;
  citation_quality: CitationQualityScore;
  scholarly_grounding?: ScholarlyReference | null;
  weighted_vote: number;
  rationale: string;
}

export interface MultiSourceNliRecord {
  multi_id: string;
  claim_id?: string | null;
  record_id?: string | null;
  tenant_id: string;
  claim_text: string;
  consensus_label: 'entailed' | 'contradicted' | 'contested' | 'neutral';
  aggregate_confidence: number;
  average_citation_quality: number;
  has_conflict: boolean;
  recommended_status: 'SUPPORTED' | 'PARTIALLY_SUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT_EVIDENCE';
  sources: MultiSourceNliSourceVerdict[];
  source_verdicts: MultiSourceNliSourceVerdict[];
  lineage_edges_created?: KnowledgeLineageEdge[];
  created_at: string;
}

const AUTHORITATIVE_TLDS = ['.gov', '.edu', '.mil', '.int'];
const AUTHORITATIVE_DOMAINS = [
  'arxiv.org',
  'nature.com',
  'science.org',
  'ieee.org',
  'acm.org',
  'nih.gov',
  'ncbi.nlm.nih.gov',
  'who.int',
  'nist.gov',
  'ietf.org',
  'w3.org',
  'iso.org',
  'europa.eu',
];
const CREDIBLE_DOMAINS = ['github.com', 'wikipedia.org', 'mozilla.org', 'kernel.org', 'python.org', 'nodejs.org'];

export async function computeCitationQualityScore(params: {
  claim_text: string;
  evidence_text: string;
  source_uri?: string | null;
  citation_reachable?: boolean | null;
  citation_status_code?: number | null;
  published_at?: string | null;
  scholarly?: ScholarlyReference | null;
}): Promise<CitationQualityScore> {
  const notes: string[] = [];

  // 1. Reachability
  let reachability = 0.5;
  if (params.source_uri) {
    if (params.citation_reachable === true && (params.citation_status_code ?? 200) < 400) {
      reachability = 1.0;
      notes.push(`Citation URL reachable (HTTP ${params.citation_status_code ?? 200}).`);
    } else if (params.citation_reachable === false) {
      reachability = params.evidence_text.trim().length > 20 ? 0.3 : 0.05;
      notes.push('Citation URL unreachable or blocked; relying on supplied excerpt if any.');
    } else {
      reachability = 0.6;
    }
  } else if (params.evidence_text.trim().length >= 30) {
    reachability = 0.65;
    notes.push('Inline evidence supplied without external source_uri.');
  } else {
    reachability = 0.1;
    notes.push('No external URI or substantial evidence text.');
  }

  // 2. Domain authority
  let domainAuthority = 0.35;
  if (params.source_uri) {
    try {
      const parsed = new URL(params.source_uri);
      const host = parsed.hostname.toLowerCase();
      const isHttps = parsed.protocol === 'https:';
      if (AUTHORITATIVE_TLDS.some((tld) => host.endsWith(tld)) || AUTHORITATIVE_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) {
        domainAuthority = isHttps ? 0.96 : 0.78;
        notes.push(`High-authority domain (${host}).`);
      } else if (CREDIBLE_DOMAINS.some((d) => host === d || host.endsWith('.' + d)) || host.endsWith('.org')) {
        domainAuthority = isHttps ? 0.78 : 0.62;
        notes.push(`Recognized technical/organization domain (${host}).`);
      } else {
        domainAuthority = isHttps ? 0.58 : 0.42;
      }
    } catch {
      domainAuthority = 0.15;
    }
  }

  if (params.scholarly?.reachable) {
    if (params.scholarly.provider === 'crossref') {
      domainAuthority = Math.max(domainAuthority, params.scholarly.venue ? 0.92 : 0.86);
      const citeInfo =
        params.scholarly.citation_count !== null ? `, citations=${params.scholarly.citation_count}` : '';
      notes.push(`Crossref DOI verified (${params.scholarly.doi || params.scholarly.identifier}${citeInfo}).`);
    } else if (params.scholarly.provider === 'arxiv') {
      domainAuthority = Math.max(domainAuthority, 0.84);
      notes.push(`arXiv preprint verified (${params.scholarly.arxiv_id || params.scholarly.identifier}).`);
    }
  }

  // 3. Lexical & semantic grounding
  let grounding = 0.15;
  if (params.evidence_text.trim().length > 0) {
    const [vc, ve] = await Promise.all([
      embedTextAsync(params.claim_text, { provider: 'local_hash' }),
      embedTextAsync(params.evidence_text, { provider: 'local_hash' }),
    ]);
    const sim = cosineSimilarity(vc.vector, ve.vector);
    const claimTerms = tokenizeContent(params.claim_text);
    const evTerms = tokenizeContent(params.evidence_text);
    const overlap = Array.from(claimTerms).filter((t) => evTerms.has(t)).length / Math.max(1, claimTerms.size);
    grounding = Math.min(1, Math.max(0.1, sim * 0.55 + overlap * 0.45 + Math.min(0.15, params.evidence_text.length / 2000)));
  }

  // 4. Freshness
  let freshness = 0.55;
  if (params.published_at && !Number.isNaN(Date.parse(params.published_at))) {
    const ageDays = Math.max(0, (Date.now() - Date.parse(params.published_at)) / 86_400_000);
    if (ageDays <= 365) freshness = 0.95;
    else if (ageDays <= 1095) freshness = 0.78;
    else freshness = 0.58;
  } else if (params.citation_reachable === true) {
    freshness = 0.8;
  }

  const overall = Math.round((reachability * 0.3 + domainAuthority * 0.3 + grounding * 0.3 + freshness * 0.1) * 1000) / 1000;
  let tier: CitationQualityScore['tier'] = 'unverifiable';
  if (overall >= 0.8) tier = 'authoritative';
  else if (overall >= 0.65) tier = 'credible';
  else if (overall >= 0.48) tier = 'moderate';
  else if (overall >= 0.25) tier = 'low';

  const reachabilityScore = Math.round(reachability * 1000) / 1000;
  const domainAuthorityScore = Math.round(domainAuthority * 1000) / 1000;
  const lexicalGroundingScore = Math.round(grounding * 1000) / 1000;
  const freshnessScore = Math.round(freshness * 1000) / 1000;

  return {
    overall_score: overall,
    tier,
    reachability: reachabilityScore,
    domain_authority: domainAuthorityScore,
    lexical_grounding: lexicalGroundingScore,
    freshness: freshnessScore,
    breakdown: {
      reachability_score: reachabilityScore,
      domain_authority_score: domainAuthorityScore,
      lexical_grounding_score: lexicalGroundingScore,
      freshness_score: freshnessScore,
    },
    notes,
  };
}

let geminiClient: GoogleGenAI | null = null;
let nliStats = {
  total: 0,
  entailed: 0,
  neutral: 0,
  contradicted: 0,
  citation_checks: 0,
  multi_source_runs: 0,
  scholarly_grounding_checks: 0,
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
  published_at?: string | null;
  doi?: string | null;
  arxiv_id?: string | null;
  ground_scholarly?: boolean;
  scholarly_prefetched?: ScholarlyReference | null;
  claim_id?: string | null;
  record_id?: string | null;
  target_record_id?: string | null;
  target_claim_id?: string | null;
  emit_lineage?: boolean;
  tenant_id?: string;
  use_llm?: boolean;
  verify_citation?: boolean;
}): Promise<NliVerificationRecord> {
  const tenantId = params.tenant_id || 'default';
  let evidenceText = (params.evidence_text || '').trim();
  let sourceUri = params.source_uri || null;
  let publishedAt = params.published_at || null;
  let citationReachable: boolean | null = null;
  let citationStatusCode: number | null = null;
  let scholarlyGrounding: ScholarlyReference | null = params.scholarly_prefetched || null;

  const scholarlyCandidate =
    params.doi?.trim() ||
    params.arxiv_id?.trim() ||
    (sourceUri && detectScholarlySource(sourceUri) ? sourceUri : '');

  if (scholarlyGrounding) {
    nliStats.scholarly_grounding_checks += 1;
    citationReachable = scholarlyGrounding.reachable;
    citationStatusCode = scholarlyGrounding.status_code;
    sourceUri = sourceUri || scholarlyGrounding.canonical_uri;
    publishedAt = publishedAt || scholarlyGrounding.published_at;
    if (!evidenceText) {
      evidenceText = [scholarlyGrounding.title, scholarlyGrounding.abstract].filter(Boolean).join('. ').trim();
    }
  } else if (scholarlyCandidate && params.ground_scholarly !== false && params.verify_citation !== false) {
    nliStats.scholarly_grounding_checks += 1;
    scholarlyGrounding = await resolveScholarlyReference(scholarlyCandidate);
    if (scholarlyGrounding) {
      citationReachable = scholarlyGrounding.reachable;
      citationStatusCode = scholarlyGrounding.status_code;
      sourceUri = sourceUri || scholarlyGrounding.canonical_uri;
      publishedAt = publishedAt || scholarlyGrounding.published_at;
      if (!evidenceText) {
        evidenceText = [scholarlyGrounding.title, scholarlyGrounding.abstract].filter(Boolean).join('. ').trim();
      }
    }
  } else if (sourceUri && params.verify_citation !== false) {
    const cit = await verifyCitationUrl(sourceUri, params.claim_text);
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

  const citationQuality = await computeCitationQualityScore({
    claim_text: params.claim_text,
    evidence_text: evidenceText,
    source_uri: sourceUri,
    citation_reachable: citationReachable,
    citation_status_code: citationStatusCode,
    published_at: publishedAt,
    scholarly: scholarlyGrounding,
  });

  nliStats.total += 1;
  nliStats[verdict.label] += 1;

  const rec: NliVerificationRecord = {
    verification_id: secureId('nli'),
    claim_id: params.claim_id || null,
    record_id: params.record_id || null,
    tenant_id: tenantId,
    claim_text: params.claim_text,
    evidence_text: evidenceText.slice(0, 2000),
    source_uri: sourceUri,
    label: verdict.label,
    confidence: verdict.confidence,
    citation_reachable: citationReachable,
    citation_status_code: citationStatusCode,
    citation_quality: citationQuality,
    scholarly_grounding: scholarlyGrounding,
    method,
    rationale: verdict.rationale,
    created_at: new Date().toISOString(),
  };

  getDb()
    .prepare(
      `INSERT INTO nli_verifications
        (verification_id, claim_id, record_id, tenant_id, claim_text, evidence_text, source_uri, label, confidence, citation_reachable, citation_status_code, method, rationale, scholarly_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      scholarlyGrounding ? JSON.stringify(scholarlyGrounding) : null,
      rec.created_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().insertNliVerification(rec).catch(() => {});
  }

  // Emit claim-level SUPPORTS / CONTRADICTS lineage edge when attached to a knowledge record
  if (
    params.record_id &&
    params.emit_lineage !== false &&
    (verdict.label === 'entailed' || verdict.label === 'contradicted')
  ) {
    try {
      const targetUri = sourceUri || scholarlyGrounding?.canonical_uri || null;
      const targetText = scholarlyGrounding?.title
        ? `${scholarlyGrounding.title}${scholarlyGrounding.abstract ? `: ${scholarlyGrounding.abstract}` : ''}`
        : evidenceText;
      const edge = getKnowledgeStore().addLineageEdge({
        tenant_id: tenantId,
        source_record_id: params.record_id,
        source_claim_id: params.claim_id || null,
        source_claim_text: params.claim_text,
        target_record_id: params.target_record_id || null,
        target_claim_id: params.target_claim_id || null,
        target_uri: targetUri,
        target_claim_text: targetText.slice(0, 320),
        relation_type: verdict.label === 'entailed' ? 'SUPPORTS' : 'CONTRADICTS',
        confidence: verdict.confidence,
        rationale: verdict.rationale,
        verification_id: rec.verification_id,
        created_by: method,
      });
      rec.lineage_edge = edge;
    } catch {
      // non-fatal if lineage recording fails
    }
  }

  return rec;
}

export async function verifyMultiSourceNli(params: {
  claim_text: string;
  sources: MultiSourceNliInput[];
  claim_id?: string | null;
  record_id?: string | null;
  tenant_id?: string;
  use_llm?: boolean;
  verify_citations?: boolean;
}): Promise<MultiSourceNliRecord> {
  const tenantId = params.tenant_id || 'default';
  const cappedSources = params.sources.slice(0, 10);

  const createdEdges: KnowledgeLineageEdge[] = [];
  const sourceVerdicts: MultiSourceNliSourceVerdict[] = await Promise.all(
    cappedSources.map(async (src, idx) => {
      const res = await verifyClaimNli({
        claim_text: params.claim_text,
        evidence_text: src.evidence_text,
        source_uri: src.source_uri || null,
        published_at: src.published_at || null,
        doi: src.doi || null,
        arxiv_id: src.arxiv_id || null,
        scholarly_prefetched: src.scholarly_prefetched || null,
        claim_id: params.claim_id || null,
        record_id: params.record_id || null,
        tenant_id: tenantId,
        use_llm: params.use_llm,
        verify_citation: params.verify_citations,
      });
      if (res.lineage_edge) {
        createdEdges.push(res.lineage_edge);
      }
      const cq = res.citation_quality!;
      const weight = Math.round(res.confidence * (0.4 + 0.6 * cq.overall_score) * 1000) / 1000;
      return {
        source_id: src.source_id || `src-${idx + 1}`,
        source_uri: res.source_uri || src.source_uri || null,
        source_title: src.source_title || res.scholarly_grounding?.title || null,
        verification_id: res.verification_id,
        label: res.label,
        confidence: res.confidence,
        method: res.method,
        citation_reachable: res.citation_reachable ?? null,
        citation_status_code: res.citation_status_code ?? null,
        citation_quality: cq,
        scholarly_grounding: res.scholarly_grounding ?? null,
        weighted_vote: weight,
        rationale: res.rationale,
      };
    })
  );

  let entailedWeight = 0;
  let contradictedWeight = 0;
  let neutralWeight = 0;
  for (const v of sourceVerdicts) {
    if (v.label === 'entailed') entailedWeight += v.weighted_vote;
    else if (v.label === 'contradicted') contradictedWeight += v.weighted_vote;
    else neutralWeight += v.weighted_vote;
  }

  const totalWeight = entailedWeight + contradictedWeight + neutralWeight || 1;
  const hasConflict = entailedWeight > 0.25 && contradictedWeight > 0.25;
  const avgCitationQuality =
    sourceVerdicts.length > 0
      ? Math.round(
          (sourceVerdicts.reduce((s, v) => s + v.citation_quality.overall_score, 0) / sourceVerdicts.length) * 1000
        ) / 1000
      : 0;

  let consensusLabel: MultiSourceNliRecord['consensus_label'] = 'neutral';
  let recommendedStatus: MultiSourceNliRecord['recommended_status'] = 'INSUFFICIENT_EVIDENCE';
  let aggregateConfidence = Math.round((neutralWeight / totalWeight) * 1000) / 1000;

  if (hasConflict) {
    consensusLabel = 'contested';
    recommendedStatus = 'PARTIALLY_SUPPORTED';
    aggregateConfidence = Math.round((Math.abs(entailedWeight - contradictedWeight) / totalWeight) * 1000) / 1000;
  } else if (entailedWeight > contradictedWeight && entailedWeight >= neutralWeight * 0.85) {
    consensusLabel = 'entailed';
    recommendedStatus = avgCitationQuality >= 0.48 ? 'SUPPORTED' : 'PARTIALLY_SUPPORTED';
    aggregateConfidence = Math.round((entailedWeight / totalWeight) * 1000) / 1000;
  } else if (contradictedWeight > entailedWeight && contradictedWeight >= neutralWeight * 0.85) {
    consensusLabel = 'contradicted';
    recommendedStatus = 'CONTRADICTED';
    aggregateConfidence = Math.round((contradictedWeight / totalWeight) * 1000) / 1000;
  }

  nliStats.multi_source_runs += 1;

  const multiRec: MultiSourceNliRecord = {
    multi_id: secureId('nlim'),
    claim_id: params.claim_id || null,
    record_id: params.record_id || null,
    tenant_id: tenantId,
    claim_text: params.claim_text,
    consensus_label: consensusLabel,
    aggregate_confidence: aggregateConfidence,
    average_citation_quality: avgCitationQuality,
    has_conflict: hasConflict,
    recommended_status: recommendedStatus,
    sources: sourceVerdicts,
    source_verdicts: sourceVerdicts,
    lineage_edges_created: createdEdges,
    created_at: new Date().toISOString(),
  };

  getDb()
    .prepare(
      `INSERT INTO nli_multi_verifications
        (multi_id, claim_id, record_id, tenant_id, claim_text, consensus_label, aggregate_confidence, average_citation_quality, has_conflict, recommended_status, sources_count, sources_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      multiRec.multi_id,
      multiRec.claim_id || null,
      multiRec.record_id || null,
      multiRec.tenant_id,
      multiRec.claim_text,
      multiRec.consensus_label,
      multiRec.aggregate_confidence,
      multiRec.average_citation_quality,
      multiRec.has_conflict ? 1 : 0,
      multiRec.recommended_status,
      multiRec.sources.length,
      JSON.stringify(multiRec.sources),
      multiRec.created_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().insertNliMultiVerification(multiRec).catch(() => {});
  }

  return multiRec;
}

export function listMultiSourceNliVerifications(options?: {
  record_id?: string;
  tenant_id?: string;
  limit?: number;
}): MultiSourceNliRecord[] {
  const limit = Math.max(1, Math.min(200, options?.limit || 50));
  const db = getDb();
  const rows = options?.record_id
    ? (db
        .prepare(
          'SELECT * FROM nli_multi_verifications WHERE record_id = ? AND (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT ?'
        )
        .all(options.record_id, options?.tenant_id || null, options?.tenant_id || null, limit) as unknown as any[])
    : (db
        .prepare(
          'SELECT * FROM nli_multi_verifications WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT ?'
        )
        .all(options?.tenant_id || null, options?.tenant_id || null, limit) as unknown as any[]);

  return rows.map((r) => {
    const parsedSources = JSON.parse(r.sources_json || '[]');
    return {
      multi_id: r.multi_id,
      claim_id: r.claim_id,
      record_id: r.record_id,
      tenant_id: r.tenant_id,
      claim_text: r.claim_text,
      consensus_label: r.consensus_label,
      aggregate_confidence: Number(r.aggregate_confidence),
      average_citation_quality: Number(r.average_citation_quality),
      has_conflict: Boolean(r.has_conflict),
      recommended_status: r.recommended_status,
      sources: parsedSources,
      source_verdicts: parsedSources,
      created_at: r.created_at,
    };
  });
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
    scholarly_grounding: r.scholarly_json ? (JSON.parse(r.scholarly_json) as ScholarlyReference) : null,
    method: r.method,
    rationale: r.rationale,
    created_at: r.created_at,
  }));
}

export async function groundClaimWithScholarlySources(params: {
  claim_text: string;
  query?: string;
  dois?: string[];
  arxiv_ids?: string[];
  providers?: ScholarlyProvider[];
  limit?: number;
  claim_id?: string | null;
  record_id?: string | null;
  tenant_id?: string;
  use_llm?: boolean;
}): Promise<{
  query: string;
  providers: ScholarlyProvider[];
  scholarly_references: ScholarlyReference[];
  multi_nli: MultiSourceNliRecord | null;
}> {
  const providers: ScholarlyProvider[] =
    params.providers && params.providers.length > 0 ? params.providers : ['crossref', 'arxiv'];
  const limit = Math.max(1, Math.min(8, params.limit ?? 4));
  const query = (params.query || params.claim_text).trim();

  const explicitIds = [...(params.dois || []), ...(params.arxiv_ids || [])].map((s) => s.trim()).filter(Boolean);
  const resolvedList: ScholarlyReference[] = [];
  const seen = new Set<string>();

  const pushUnique = (ref: ScholarlyReference | null) => {
    if (!ref) return;
    const key = (ref.doi || ref.arxiv_id || ref.canonical_uri || ref.title).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    resolvedList.push(ref);
  };

  if (explicitIds.length > 0) {
    const explicitResolved = await Promise.all(explicitIds.slice(0, 6).map((id) => resolveScholarlyReference(id)));
    for (const ref of explicitResolved) pushUnique(ref);
  }

  if (resolvedList.length < limit) {
    const searched = await searchScholarlyLiterature(query, {
      providers,
      limit: limit - resolvedList.length,
    });
    for (const ref of searched) pushUnique(ref);
  }

  const usableRefs = resolvedList.filter((r) => r.reachable && (r.abstract || r.title));
  if (usableRefs.length === 0) {
    return {
      query,
      providers,
      scholarly_references: resolvedList,
      multi_nli: null,
    };
  }

  const sources: MultiSourceNliInput[] = usableRefs.slice(0, limit).map((ref, idx) => ({
    source_id: `${ref.provider}-${idx + 1}`,
    source_uri: ref.canonical_uri,
    source_title: ref.title,
    evidence_text: [ref.title, ref.abstract].filter(Boolean).join('. '),
    published_at: ref.published_at,
    doi: ref.doi,
    arxiv_id: ref.arxiv_id,
    scholarly_prefetched: ref,
  }));

  const multiNli = await verifyMultiSourceNli({
    claim_text: params.claim_text,
    sources,
    claim_id: params.claim_id || null,
    record_id: params.record_id || null,
    tenant_id: params.tenant_id || 'default',
    use_llm: params.use_llm,
    verify_citations: false,
  });

  return {
    query,
    providers,
    scholarly_references: resolvedList,
    multi_nli: multiNli,
  };
}

export async function compareAndLinkClaims(params: {
  source_record_id: string;
  source_claim_text?: string;
  source_claim_id?: string | null;
  target_record_id?: string | null;
  target_claim_text?: string;
  target_claim_id?: string | null;
  target_uri?: string | null;
  tenant_id?: string;
  use_llm?: boolean;
}): Promise<{
  verification: NliVerificationRecord;
  lineage_edge: KnowledgeLineageEdge | null;
}> {
  const store = getKnowledgeStore();
  const tenantId = params.tenant_id || 'default';
  const sourceRec = store.get(params.source_record_id, tenantId);
  const targetRec = params.target_record_id ? store.get(params.target_record_id, tenantId) : undefined;

  const claimText =
    params.source_claim_text?.trim() ||
    sourceRec?.claims?.[0] ||
    sourceRec?.title ||
    'Knowledge claim';
  const evidenceText =
    params.target_claim_text?.trim() ||
    targetRec?.claims?.[0] ||
    targetRec?.content ||
    targetRec?.title ||
    '';

  const verification = await verifyClaimNli({
    claim_text: claimText,
    evidence_text: evidenceText,
    source_uri: params.target_uri || null,
    claim_id: params.source_claim_id || null,
    record_id: params.source_record_id,
    target_record_id: params.target_record_id || null,
    target_claim_id: params.target_claim_id || null,
    tenant_id: tenantId,
    use_llm: params.use_llm,
    verify_citation: Boolean(params.target_uri && !evidenceText),
  });

  return {
    verification,
    lineage_edge: verification.lineage_edge || null,
  };
}

export function getNliMetrics() {
  return { ...nliStats };
}
