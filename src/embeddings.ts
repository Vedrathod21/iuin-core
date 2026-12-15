import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { validateSafeHttpUrlWithDns } from './security.js';

export type EmbeddingProviderName = 'gemini' | 'ollama' | 'openai_compatible' | 'local_hash';

export const TARGET_VECTOR_DIMS = 128;

export interface EmbeddingResult {
  vector: number[];
  provider: EmbeddingProviderName;
  model: string;
  raw_dimensions: number;
  normalized_dimensions: number;
  latency_ms: number;
  fallback_used: boolean;
}

let geminiClient: GoogleGenAI | null = null;
let embeddingCounters = {
  total: 0,
  gemini: 0,
  ollama: 0,
  openai_compatible: 0,
  local_hash: 0,
  fallbacks: 0,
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

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Deterministic 128-dimension signed feature-hashing vector (bag-of-words + bigrams).
 */
export function computeDeterministicHashEmbedding(text: string, dims: number = TARGET_VECTOR_DIMS): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = tokenize(text);
  const terms = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    terms.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const term of terms) {
    const hash = crypto.createHash('md5').update(term).digest();
    const bucket = hash.readUInt16BE(0) % dims;
    const sign = (hash[2] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign;
  }

  return normalizeVector(vec);
}

export function normalizeVector(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vec.map((x) => Math.round((x / norm) * 10000) / 10000);
}

/**
 * Projects an arbitrary-dimension neural embedding (e.g. 768, 1536, 3072) into TARGET_VECTOR_DIMS
 * via deterministic Matryoshka/folded projection + L2 normalization so it fits pgvector(128) cleanly.
 */
export function projectEmbeddingDimensions(raw: number[], targetDims: number = TARGET_VECTOR_DIMS): number[] {
  if (!raw.length) return new Array<number>(targetDims).fill(0);
  if (raw.length === targetDims) return normalizeVector(raw);
  if (raw.length < targetDims) {
    const padded = [...raw, ...new Array<number>(targetDims - raw.length).fill(0)];
    return normalizeVector(padded);
  }
  const projected = new Array<number>(targetDims).fill(0);
  for (let i = 0; i < raw.length; i++) {
    const bucket = i % targetDims;
    const sign = ((Math.floor(i / targetDims) + i) & 1) === 0 ? 1 : -1;
    projected[bucket] += raw[i] * sign;
  }
  return normalizeVector(projected);
}

async function assertSafeOutboundEndpoint(rawUrl: string): Promise<void> {
  const parsed = new URL(rawUrl);
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === 'ollama';
  // Explicitly allow local Ollama / configured internal OpenAI-compatible sidecar only if URL is local/loopback
  if (isLocal && (process.env.ALLOW_LOCAL_EMBEDDING_URL !== 'false')) {
    return;
  }
  await validateSafeHttpUrlWithDns(rawUrl);
}

async function embedWithGemini(text: string, model: string): Promise<number[]> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  const result = await ai.models.embedContent({
    model: model || 'gemini-embedding-2',
    contents: text,
  });
  const values = result.embeddings?.[0]?.values;
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Gemini embedContent returned empty vector');
  }
  return values;
}

async function embedWithOllama(text: string, baseUrl: string, model: string): Promise<number[]> {
  const endpoint = `${baseUrl.replace(/\/$/, '')}/api/embeddings`;
  await assertSafeOutboundEndpoint(endpoint);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`Ollama embeddings HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { embedding?: number[] };
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) {
      throw new Error('Ollama returned invalid embedding array');
    }
    return data.embedding;
  } finally {
    clearTimeout(timer);
  }
}

async function embedWithOpenAiCompatible(
  text: string,
  baseUrl: string,
  model: string,
  apiKey?: string
): Promise<number[]> {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const endpoint = cleanBase.endsWith('/embeddings') ? cleanBase : `${cleanBase}/embeddings`;
  await assertSafeOutboundEndpoint(endpoint);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, input: text }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`OpenAI-compatible embeddings HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { data?: Array<{ embedding?: number[] }> };
    const values = data.data?.[0]?.embedding;
    if (!Array.isArray(values) || values.length === 0) {
      throw new Error('OpenAI-compatible endpoint returned empty embedding');
    }
    return values;
  } finally {
    clearTimeout(timer);
  }
}

export function resolveConfiguredEmbeddingProvider(): EmbeddingProviderName {
  const explicit = (process.env.EMBEDDING_PROVIDER || '').trim().toLowerCase();
  if (explicit === 'gemini') return 'gemini';
  if (explicit === 'ollama') return 'ollama';
  if (explicit === 'openai' || explicit === 'openai_compatible') return 'openai_compatible';
  if (explicit === 'local' || explicit === 'local_hash') return 'local_hash';

  if (process.env.MOCK_MODE !== 'false') {
    return 'local_hash';
  }
  if (process.env.GEMINI_API_KEY?.trim()) return 'gemini';
  if (process.env.EMBEDDING_BASE_URL?.trim()) return 'openai_compatible';
  if (process.env.OLLAMA_BASE_URL?.trim()) return 'ollama';
  return 'local_hash';
}

export async function embedTextAsync(
  text: string,
  options?: {
    provider?: EmbeddingProviderName;
    model?: string;
    baseUrl?: string;
    apiKey?: string;
    allowFallback?: boolean;
  }
): Promise<EmbeddingResult> {
  const start = Date.now();
  const provider = options?.provider || resolveConfiguredEmbeddingProvider();
  const allowFallback = options?.allowFallback !== false;
  embeddingCounters.total += 1;

  try {
    let raw: number[];
    let usedModel: string;

    if (provider === 'gemini') {
      usedModel = options?.model || process.env.EMBEDDING_MODEL?.trim() || 'gemini-embedding-2';
      raw = await embedWithGemini(text, usedModel);
      embeddingCounters.gemini += 1;
    } else if (provider === 'ollama') {
      const baseUrl = options?.baseUrl || process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434';
      usedModel = options?.model || process.env.EMBEDDING_MODEL?.trim() || 'nomic-embed-text';
      raw = await embedWithOllama(text, baseUrl, usedModel);
      embeddingCounters.ollama += 1;
    } else if (provider === 'openai_compatible') {
      const baseUrl = options?.baseUrl || process.env.EMBEDDING_BASE_URL?.trim() || '';
      if (!baseUrl) {
        throw new Error('EMBEDDING_BASE_URL is required for openai_compatible embeddings');
      }
      usedModel = options?.model || process.env.EMBEDDING_MODEL?.trim() || 'text-embedding-3-small';
      const apiKey = options?.apiKey || process.env.EMBEDDING_API_KEY?.trim();
      raw = await embedWithOpenAiCompatible(text, baseUrl, usedModel, apiKey);
      embeddingCounters.openai_compatible += 1;
    } else {
      usedModel = 'feature-hash-128d';
      raw = computeDeterministicHashEmbedding(text, TARGET_VECTOR_DIMS);
      embeddingCounters.local_hash += 1;
      return {
        vector: raw,
        provider: 'local_hash',
        model: usedModel,
        raw_dimensions: TARGET_VECTOR_DIMS,
        normalized_dimensions: TARGET_VECTOR_DIMS,
        latency_ms: Date.now() - start,
        fallback_used: false,
      };
    }

    return {
      vector: projectEmbeddingDimensions(raw, TARGET_VECTOR_DIMS),
      provider,
      model: usedModel,
      raw_dimensions: raw.length,
      normalized_dimensions: TARGET_VECTOR_DIMS,
      latency_ms: Date.now() - start,
      fallback_used: false,
    };
  } catch (err) {
    if (!allowFallback) throw err;
    embeddingCounters.fallbacks += 1;
    embeddingCounters.local_hash += 1;
    return {
      vector: computeDeterministicHashEmbedding(text, TARGET_VECTOR_DIMS),
      provider: 'local_hash',
      model: 'feature-hash-128d',
      raw_dimensions: TARGET_VECTOR_DIMS,
      normalized_dimensions: TARGET_VECTOR_DIMS,
      latency_ms: Date.now() - start,
      fallback_used: true,
    };
  }
}

export function getEmbeddingProviderStatus() {
  return {
    active_provider: resolveConfiguredEmbeddingProvider(),
    target_dimensions: TARGET_VECTOR_DIMS,
    providers_available: {
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      ollama: Boolean(process.env.OLLAMA_BASE_URL?.trim()),
      openai_compatible: Boolean(process.env.EMBEDDING_BASE_URL?.trim()),
      local_hash: true,
    },
    counters: { ...embeddingCounters },
  };
}

export function resetEmbeddingCountersForTests(): void {
  embeddingCounters = {
    total: 0,
    gemini: 0,
    ollama: 0,
    openai_compatible: 0,
    local_hash: 0,
    fallbacks: 0,
  };
}
