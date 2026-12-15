import { safeFetchExternal } from './security.js';
import { getDb } from './storage.js';

export type ScholarlyProvider = 'crossref' | 'arxiv';

export interface ScholarlyReference {
  identifier: string;
  provider: ScholarlyProvider;
  title: string;
  authors: string[];
  abstract: string;
  venue: string | null;
  published_at: string | null;
  canonical_uri: string;
  doi: string | null;
  arxiv_id: string | null;
  citation_count: number | null;
  categories: string[];
  reachable: boolean;
  status_code: number | null;
  fetched_at: string;
  error?: string;
  cached?: boolean;
  stale_fallback?: boolean;
  cache_expires_at?: string | null;
}

export interface ScholarlyLookupOptions {
  bypass_cache?: boolean;
  ttl_seconds?: number;
  max_retries?: number;
}

export type ScholarlyFetcher = (url: string, init?: RequestInit) => Promise<globalThis.Response>;

let customTestFetcher: ScholarlyFetcher | null = null;

interface ProviderRateLimitState {
  rate_limited_until_ms: number;
  last_retry_after_ms: number | null;
  consecutive_failures: number;
  total_backoffs: number;
  last_status_code: number | null;
  last_error: string | null;
}

function createEmptyRateLimitState(): ProviderRateLimitState {
  return {
    rate_limited_until_ms: 0,
    last_retry_after_ms: null,
    consecutive_failures: 0,
    total_backoffs: 0,
    last_status_code: null,
    last_error: null,
  };
}

const providerRateLimits: Record<ScholarlyProvider, ProviderRateLimitState> = {
  crossref: createEmptyRateLimitState(),
  arxiv: createEmptyRateLimitState(),
};

interface BackoffConfig {
  baseDelayMs: number;
  maxInlineWaitMs: number;
  defaultRetries: number;
}

let customBackoffConfig: Partial<BackoffConfig> | null = null;

function getBackoffConfig(): BackoffConfig {
  const isTest = process.env.NODE_ENV === 'test';
  return {
    baseDelayMs: customBackoffConfig?.baseDelayMs ?? (isTest ? 10 : 350),
    maxInlineWaitMs: customBackoffConfig?.maxInlineWaitMs ?? (isTest ? 150 : 2500),
    defaultRetries: customBackoffConfig?.defaultRetries ?? 2,
  };
}

export function setScholarlyBackoffConfigForTests(cfg: Partial<BackoffConfig> | null): void {
  customBackoffConfig = cfg;
}

const scholarlyStats = {
  crossref_lookups: 0,
  arxiv_lookups: 0,
  crossref_searches: 0,
  arxiv_searches: 0,
  resolved_count: 0,
  errors: 0,
  cache_hits: 0,
  cache_misses: 0,
  stale_fallbacks: 0,
  rate_limit_backoffs: 0,
  retries: 0,
};

export function resetScholarlyForTests(): void {
  customTestFetcher = null;
  customBackoffConfig = null;
  providerRateLimits.crossref = createEmptyRateLimitState();
  providerRateLimits.arxiv = createEmptyRateLimitState();
  scholarlyStats.crossref_lookups = 0;
  scholarlyStats.arxiv_lookups = 0;
  scholarlyStats.crossref_searches = 0;
  scholarlyStats.arxiv_searches = 0;
  scholarlyStats.resolved_count = 0;
  scholarlyStats.errors = 0;
  scholarlyStats.cache_hits = 0;
  scholarlyStats.cache_misses = 0;
  scholarlyStats.stale_fallbacks = 0;
  scholarlyStats.rate_limit_backoffs = 0;
  scholarlyStats.retries = 0;
}

export function setScholarlyFetcherForTests(fetcher: ScholarlyFetcher | null): void {
  customTestFetcher = fetcher;
  // Reset provider cooldown windows when swapping test fetchers so suites remain isolated
  providerRateLimits.crossref = createEmptyRateLimitState();
  providerRateLimits.arxiv = createEmptyRateLimitState();
}

export function getScholarlyStats() {
  return { ...scholarlyStats };
}

function defaultResolveTtlSeconds(): number {
  const envVal = parseInt(process.env.SCHOLARLY_RESOLVE_TTL_SECONDS || '', 10);
  return Number.isFinite(envVal) && envVal > 0 ? envVal : 86_400; // 24h
}

function defaultSearchTtlSeconds(): number {
  const envVal = parseInt(process.env.SCHOLARLY_SEARCH_TTL_SECONDS || '', 10);
  return Number.isFinite(envVal) && envVal > 0 ? envVal : 21_600; // 6h
}

interface CacheReadResult<T> {
  fresh: boolean;
  payload: T;
  fetched_at: string;
  expires_at: string;
}

function readScholarlyCache<T>(cacheKey: string): CacheReadResult<T> | null {
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT payload_json, fetched_at, expires_at FROM scholarly_cache WHERE cache_key = ? LIMIT 1')
      .get(cacheKey) as { payload_json: string; fetched_at: string; expires_at: string } | undefined;
    if (!row) return null;
    const payload = JSON.parse(row.payload_json) as T;
    const fresh = Date.parse(row.expires_at) > Date.now();
    if (fresh) {
      db.prepare('UPDATE scholarly_cache SET hit_count = hit_count + 1 WHERE cache_key = ?').run(cacheKey);
    }
    return {
      fresh,
      payload,
      fetched_at: row.fetched_at,
      expires_at: row.expires_at,
    };
  } catch {
    return null;
  }
}

function writeScholarlyCache(
  cacheKey: string,
  provider: ScholarlyProvider,
  lookupKind: 'resolve' | 'search',
  queryOrId: string,
  payload: unknown,
  statusCode: number | null,
  ttlSeconds: number
): string {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Math.max(1, ttlSeconds) * 1000).toISOString();
  try {
    getDb()
      .prepare(
        `INSERT INTO scholarly_cache
          (cache_key, provider, lookup_kind, query_or_id, payload_json, status_code, fetched_at, expires_at, hit_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (cache_key) DO UPDATE SET
          payload_json = excluded.payload_json,
          status_code = excluded.status_code,
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at`
      )
      .run(
        cacheKey,
        provider,
        lookupKind,
        queryOrId.slice(0, 400),
        JSON.stringify(payload),
        statusCode,
        now.toISOString(),
        expiresAt
      );
  } catch {
    // non-fatal if DB unavailable
  }
  return expiresAt;
}

export function clearScholarlyCache(provider?: ScholarlyProvider): { deleted: number } {
  const db = getDb();
  const res = provider
    ? db.prepare('DELETE FROM scholarly_cache WHERE provider = ?').run(provider)
    : db.prepare('DELETE FROM scholarly_cache').run();
  return { deleted: Number(res.changes || 0) };
}

export function getScholarlyCacheStats() {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const totals = db
    .prepare(
      `SELECT COUNT(*) as total_entries,
              SUM(CASE WHEN expires_at > ? THEN 1 ELSE 0 END) as active_entries,
              SUM(CASE WHEN expires_at <= ? THEN 1 ELSE 0 END) as expired_entries,
              COALESCE(SUM(hit_count), 0) as total_hits
       FROM scholarly_cache`
    )
    .get(nowIso, nowIso) as {
    total_entries: number;
    active_entries: number | null;
    expired_entries: number | null;
    total_hits: number;
  };

  const byProviderRows = db
    .prepare(
      `SELECT provider, COUNT(*) as entries, COALESCE(SUM(hit_count), 0) as hits
       FROM scholarly_cache
       GROUP BY provider`
    )
    .all() as Array<{ provider: string; entries: number; hits: number }>;

  const byProvider: Record<string, { entries: number; hits: number }> = {
    crossref: { entries: 0, hits: 0 },
    arxiv: { entries: 0, hits: 0 },
  };
  for (const r of byProviderRows) {
    byProvider[r.provider] = { entries: Number(r.entries || 0), hits: Number(r.hits || 0) };
  }

  const nowMs = Date.now();
  const formatLimit = (p: ScholarlyProvider) => {
    const st = providerRateLimits[p];
    const remainingMs = Math.max(0, st.rate_limited_until_ms - nowMs);
    return {
      cooldown_active: remainingMs > 0,
      cooldown_remaining_ms: remainingMs,
      rate_limited_until: st.rate_limited_until_ms > nowMs ? new Date(st.rate_limited_until_ms).toISOString() : null,
      consecutive_failures: st.consecutive_failures,
      total_backoffs: st.total_backoffs,
      last_status_code: st.last_status_code,
      last_error: st.last_error,
    };
  };

  return {
    stats: getScholarlyStats(),
    cache: {
      total_entries: Number(totals?.total_entries || 0),
      active_entries: Number(totals?.active_entries || 0),
      expired_entries: Number(totals?.expired_entries || 0),
      total_hits: Number(totals?.total_hits || 0),
      by_provider: byProvider,
    },
    rate_limits: {
      crossref: formatLimit('crossref'),
      arxiv: formatLimit('arxiv'),
    },
    ttl_defaults: {
      resolve_seconds: defaultResolveTtlSeconds(),
      search_seconds: defaultSearchTtlSeconds(),
    },
  };
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (!trimmed) return null;
  const sec = Number(trimmed);
  if (Number.isFinite(sec) && sec >= 0) {
    return Math.round(sec * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

async function fetchScholarlyEndpoint(url: string, accept: string): Promise<globalThis.Response> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'IUIN-Core/0.3.0 (mailto:iuin-core@localhost)',
  };
  if (customTestFetcher) {
    return customTestFetcher(url, { method: 'GET', headers });
  }
  return safeFetchExternal(url, {
    timeoutMs: 8000,
    maxRedirects: 3,
    init: { method: 'GET', headers },
  });
}

async function fetchWithRateLimitBackoff(
  provider: ScholarlyProvider,
  url: string,
  accept: string,
  maxRetriesOverride?: number
): Promise<{
  response: globalThis.Response | null;
  rateLimited: boolean;
  transientFailure: boolean;
  error?: string;
}> {
  const cfg = getBackoffConfig();
  const maxRetries = Math.max(0, Math.min(4, maxRetriesOverride ?? cfg.defaultRetries));
  const state = providerRateLimits[provider];
  const now = Date.now();

  if (state.rate_limited_until_ms > now) {
    const remainingMs = state.rate_limited_until_ms - now;
    if (remainingMs > cfg.maxInlineWaitMs) {
      scholarlyStats.rate_limit_backoffs += 1;
      state.total_backoffs += 1;
      return {
        response: null,
        rateLimited: true,
        transientFailure: true,
        error: `Provider ${provider} rate-limit cooldown active (${Math.ceil(remainingMs / 1000)}s remaining)`,
      };
    }
    scholarlyStats.rate_limit_backoffs += 1;
    state.total_backoffs += 1;
    await sleep(remainingMs);
  }

  let lastResponse: globalThis.Response | null = null;
  let lastError: string | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetchScholarlyEndpoint(url, accept);
      lastResponse = resp;
      state.last_status_code = resp.status;

      if (resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504) {
        const retryAfterMs = parseRetryAfterMs(resp.headers?.get?.('retry-after') ?? null);
        state.consecutive_failures += 1;
        state.last_retry_after_ms = retryAfterMs;
        state.last_error = `HTTP ${resp.status}`;

        if (resp.status === 429) {
          scholarlyStats.rate_limit_backoffs += 1;
          state.total_backoffs += 1;
        }

        if (retryAfterMs !== null && retryAfterMs > cfg.maxInlineWaitMs) {
          state.rate_limited_until_ms = Date.now() + retryAfterMs;
          return {
            response: resp,
            rateLimited: resp.status === 429,
            transientFailure: true,
            error: `Provider ${provider} returned HTTP ${resp.status} (Retry-After ${Math.ceil(retryAfterMs / 1000)}s)`,
          };
        }

        if (attempt < maxRetries) {
          scholarlyStats.retries += 1;
          const jitter = Math.floor(Math.random() * Math.max(2, Math.floor(cfg.baseDelayMs * 0.25)));
          const expDelay = Math.min(cfg.maxInlineWaitMs, cfg.baseDelayMs * Math.pow(2, attempt) + jitter);
          const delayMs = retryAfterMs !== null ? Math.min(cfg.maxInlineWaitMs, Math.max(retryAfterMs, cfg.baseDelayMs)) : expDelay;
          await sleep(delayMs);
          continue;
        }

        if (resp.status === 429) {
          state.rate_limited_until_ms = Date.now() + (retryAfterMs ?? Math.min(15_000, cfg.baseDelayMs * 6));
        }
        return {
          response: resp,
          rateLimited: resp.status === 429,
          transientFailure: true,
          error: `Provider ${provider} returned HTTP ${resp.status} after ${attempt + 1} attempt(s)`,
        };
      }

      // Success or definitive client status (e.g. 200, 404)
      state.consecutive_failures = 0;
      state.rate_limited_until_ms = 0;
      state.last_error = null;
      return { response: resp, rateLimited: false, transientFailure: false };
    } catch (err: any) {
      lastError = err?.message || String(err);
      state.consecutive_failures += 1;
      state.last_error = lastError;

      if (attempt < maxRetries) {
        scholarlyStats.retries += 1;
        const delayMs = Math.min(cfg.maxInlineWaitMs, cfg.baseDelayMs * Math.pow(2, attempt));
        await sleep(delayMs);
        continue;
      }
      return {
        response: lastResponse,
        rateLimited: false,
        transientFailure: true,
        error: lastError,
      };
    }
  }

  return {
    response: lastResponse,
    rateLimited: lastResponse?.status === 429,
    transientFailure: true,
    error: lastError,
  };
}

export function extractDoi(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const stripped = trimmed
    .replace(/^doi:\s*/i, '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  const match = stripped.match(/^(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)(?:[?#].*)?$/);
  if (!match) return null;
  return match[1].replace(/[.,;)]+$/, '');
}

export function extractArxivId(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const urlMatch = trimmed.match(
    /^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf|html)\/([a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?|\d{4}\.\d{4,5}(?:v\d+)?)(?:\.pdf)?(?:[?#].*)?$/i
  );
  if (urlMatch) return urlMatch[1];

  const prefixMatch = trimmed.match(
    /^arxiv:\s*([a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?|\d{4}\.\d{4,5}(?:v\d+)?)$/i
  );
  if (prefixMatch) return prefixMatch[1];

  const bareMatch = trimmed.match(/^(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)$/i);
  return bareMatch ? bareMatch[1] : null;
}

export function detectScholarlySource(input: string): { provider: ScholarlyProvider; identifier: string } | null {
  const doi = extractDoi(input);
  if (doi) return { provider: 'crossref', identifier: doi };
  const arxiv = extractArxivId(input);
  if (arxiv) return { provider: 'arxiv', identifier: arxiv };
  return null;
}

export function stripXmlAndJats(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCrossrefDate(msg: any): string | null {
  const parts =
    msg?.published?.['date-parts']?.[0] ||
    msg?.['published-print']?.['date-parts']?.[0] ||
    msg?.['published-online']?.['date-parts']?.[0] ||
    msg?.issued?.['date-parts']?.[0];
  if (Array.isArray(parts) && parts.length > 0) {
    const year = String(parts[0]).padStart(4, '0');
    const month = String(parts[1] || 1).padStart(2, '0');
    const day = String(parts[2] || 1).padStart(2, '0');
    return `${year}-${month}-${day}T00:00:00.000Z`;
  }
  if (typeof msg?.created?.['date-time'] === 'string') {
    return msg.created['date-time'];
  }
  return null;
}

export function parseCrossrefWork(work: any, statusCode: number = 200): ScholarlyReference {
  const doi = typeof work?.DOI === 'string' ? work.DOI : '';
  const titles = Array.isArray(work?.title) ? work.title : [];
  const title = stripXmlAndJats(String(titles[0] || doi || 'Untitled Crossref Work'));
  const authors = Array.isArray(work?.author)
    ? work.author
        .map((a: any) => [a?.given, a?.family].filter(Boolean).join(' ').trim() || a?.name || '')
        .filter(Boolean)
        .slice(0, 12)
    : [];
  const abstract = stripXmlAndJats(String(work?.abstract || ''));
  const containers = Array.isArray(work?.['container-title']) ? work['container-title'] : [];
  const venue = containers[0] ? stripXmlAndJats(String(containers[0])) : work?.publisher ? String(work.publisher) : null;
  const publishedAt = parseCrossrefDate(work);
  const canonicalUri =
    typeof work?.URL === 'string' && work.URL.startsWith('http')
      ? work.URL
      : doi
        ? `https://doi.org/${doi}`
        : '';
  const citationCount =
    typeof work?.['is-referenced-by-count'] === 'number' ? work['is-referenced-by-count'] : null;
  const subjects = Array.isArray(work?.subject) ? work.subject.map(String).slice(0, 6) : [];

  return {
    identifier: doi,
    provider: 'crossref',
    title,
    authors,
    abstract,
    venue,
    published_at: publishedAt,
    canonical_uri: canonicalUri,
    doi: doi || null,
    arxiv_id: null,
    citation_count: citationCount,
    categories: subjects,
    reachable: true,
    status_code: statusCode,
    fetched_at: new Date().toISOString(),
  };
}

function extractXmlTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1] : '';
}

function extractXmlTagsAll(block: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(block)) !== null) {
    results.push(match[1]);
  }
  return results;
}

export function parseArxivAtomFeed(xml: string, statusCode: number = 200): ScholarlyReference[] {
  const entries = extractXmlTagsAll(xml, 'entry');
  const now = new Date().toISOString();

  return entries
    .map((entry): ScholarlyReference | null => {
      const idUrl = stripXmlAndJats(extractXmlTag(entry, 'id'));
      const arxivId = extractArxivId(idUrl) || idUrl.split('/abs/').pop() || idUrl;
      const title = stripXmlAndJats(extractXmlTag(entry, 'title'));
      const abstract = stripXmlAndJats(extractXmlTag(entry, 'summary'));
      const published = stripXmlAndJats(extractXmlTag(entry, 'published')) || null;
      const doiTag = stripXmlAndJats(extractXmlTag(entry, 'arxiv:doi')) || null;
      const journalRef = stripXmlAndJats(extractXmlTag(entry, 'arxiv:journal_ref')) || null;

      const authors = extractXmlTagsAll(entry, 'author')
        .map((a) => stripXmlAndJats(extractXmlTag(a, 'name')))
        .filter(Boolean)
        .slice(0, 12);

      const categories: string[] = [];
      const catRe = /<category[^>]*term=["']([^"']+)["'][^>]*\/?>/gi;
      let catMatch: RegExpExecArray | null;
      while ((catMatch = catRe.exec(entry)) !== null) {
        categories.push(catMatch[1]);
      }

      if (!title && !abstract) return null;

      return {
        identifier: arxivId,
        provider: 'arxiv',
        title: title || `arXiv:${arxivId}`,
        authors,
        abstract,
        venue: journalRef || (categories[0] ? `arXiv (${categories[0]})` : 'arXiv'),
        published_at: published,
        canonical_uri: arxivId ? `https://arxiv.org/abs/${arxivId}` : idUrl,
        doi: doiTag,
        arxiv_id: arxivId || null,
        citation_count: null,
        categories: categories.slice(0, 6),
        reachable: true,
        status_code: statusCode,
        fetched_at: now,
      };
    })
    .filter((item): item is ScholarlyReference => item !== null);
}

export async function resolveDoiCrossref(
  doi: string,
  options?: ScholarlyLookupOptions
): Promise<ScholarlyReference> {
  scholarlyStats.crossref_lookups += 1;
  const cleanDoi = extractDoi(doi) || doi.trim();
  const cacheKey = `crossref:resolve:${cleanDoi.toLowerCase()}`;
  const cached = !options?.bypass_cache ? readScholarlyCache<ScholarlyReference>(cacheKey) : null;

  if (cached && cached.fresh) {
    scholarlyStats.cache_hits += 1;
    scholarlyStats.resolved_count += 1;
    return {
      ...cached.payload,
      cached: true,
      stale_fallback: false,
      cache_expires_at: cached.expires_at,
    };
  }

  scholarlyStats.cache_misses += 1;
  const url = `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`;
  const fetched = await fetchWithRateLimitBackoff('crossref', url, 'application/json', options?.max_retries);

  if (fetched.response && fetched.response.ok) {
    try {
      const data = (await fetched.response.json()) as { message?: any };
      const parsed = parseCrossrefWork(data.message || {}, fetched.response.status);
      const ttl = options?.ttl_seconds ?? defaultResolveTtlSeconds();
      const expiresAt = writeScholarlyCache(cacheKey, 'crossref', 'resolve', cleanDoi, parsed, fetched.response.status, ttl);
      scholarlyStats.resolved_count += 1;
      return {
        ...parsed,
        cached: false,
        stale_fallback: false,
        cache_expires_at: expiresAt,
      };
    } catch (err: any) {
      fetched.transientFailure = true;
      fetched.error = err?.message || String(err);
    }
  }

  // Stale-while-error fallback when upstream is rate-limited or transiently failing
  if (fetched.transientFailure && cached) {
    scholarlyStats.stale_fallbacks += 1;
    scholarlyStats.resolved_count += 1;
    return {
      ...cached.payload,
      cached: true,
      stale_fallback: true,
      cache_expires_at: cached.expires_at,
    };
  }

  scholarlyStats.errors += 1;
  const statusCode = fetched.response ? fetched.response.status : null;
  return {
    identifier: cleanDoi,
    provider: 'crossref',
    title: `DOI ${cleanDoi}`,
    authors: [],
    abstract: '',
    venue: null,
    published_at: null,
    canonical_uri: `https://doi.org/${cleanDoi}`,
    doi: cleanDoi,
    arxiv_id: null,
    citation_count: null,
    categories: [],
    reachable: false,
    status_code: statusCode,
    fetched_at: new Date().toISOString(),
    error: fetched.error || (statusCode ? `Crossref returned HTTP ${statusCode}` : 'Crossref lookup failed'),
    cached: false,
    stale_fallback: false,
  };
}

export async function resolveArxivId(
  arxivId: string,
  options?: ScholarlyLookupOptions
): Promise<ScholarlyReference> {
  scholarlyStats.arxiv_lookups += 1;
  const cleanId = extractArxivId(arxivId) || arxivId.trim();
  const cacheKey = `arxiv:resolve:${cleanId.toLowerCase()}`;
  const cached = !options?.bypass_cache ? readScholarlyCache<ScholarlyReference>(cacheKey) : null;

  if (cached && cached.fresh) {
    scholarlyStats.cache_hits += 1;
    scholarlyStats.resolved_count += 1;
    return {
      ...cached.payload,
      cached: true,
      stale_fallback: false,
      cache_expires_at: cached.expires_at,
    };
  }

  scholarlyStats.cache_misses += 1;
  const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(cleanId)}`;
  const fetched = await fetchWithRateLimitBackoff('arxiv', url, 'application/atom+xml', options?.max_retries);

  if (fetched.response && fetched.response.ok) {
    try {
      const xml = await fetched.response.text();
      const parsed = parseArxivAtomFeed(xml, fetched.response.status);
      if (parsed.length === 0) {
        scholarlyStats.errors += 1;
        return {
          identifier: cleanId,
          provider: 'arxiv',
          title: `arXiv:${cleanId}`,
          authors: [],
          abstract: '',
          venue: 'arXiv',
          published_at: null,
          canonical_uri: `https://arxiv.org/abs/${cleanId}`,
          doi: null,
          arxiv_id: cleanId,
          citation_count: null,
          categories: [],
          reachable: false,
          status_code: fetched.response.status,
          fetched_at: new Date().toISOString(),
          error: `No arXiv entry found for ${cleanId}`,
          cached: false,
          stale_fallback: false,
        };
      }
      const ttl = options?.ttl_seconds ?? defaultResolveTtlSeconds();
      const expiresAt = writeScholarlyCache(
        cacheKey,
        'arxiv',
        'resolve',
        cleanId,
        parsed[0],
        fetched.response.status,
        ttl
      );
      scholarlyStats.resolved_count += 1;
      return {
        ...parsed[0],
        cached: false,
        stale_fallback: false,
        cache_expires_at: expiresAt,
      };
    } catch (err: any) {
      fetched.transientFailure = true;
      fetched.error = err?.message || String(err);
    }
  }

  if (fetched.transientFailure && cached) {
    scholarlyStats.stale_fallbacks += 1;
    scholarlyStats.resolved_count += 1;
    return {
      ...cached.payload,
      cached: true,
      stale_fallback: true,
      cache_expires_at: cached.expires_at,
    };
  }

  scholarlyStats.errors += 1;
  const statusCode = fetched.response ? fetched.response.status : null;
  return {
    identifier: cleanId,
    provider: 'arxiv',
    title: `arXiv:${cleanId}`,
    authors: [],
    abstract: '',
    venue: 'arXiv',
    published_at: null,
    canonical_uri: `https://arxiv.org/abs/${cleanId}`,
    doi: null,
    arxiv_id: cleanId,
    citation_count: null,
    categories: [],
    reachable: false,
    status_code: statusCode,
    fetched_at: new Date().toISOString(),
    error: fetched.error || (statusCode ? `arXiv API returned HTTP ${statusCode}` : 'arXiv lookup failed'),
    cached: false,
    stale_fallback: false,
  };
}

export async function resolveScholarlyReference(
  identifierOrUrl: string,
  options?: ScholarlyLookupOptions
): Promise<ScholarlyReference | null> {
  const detected = detectScholarlySource(identifierOrUrl);
  if (!detected) return null;
  if (detected.provider === 'crossref') {
    return resolveDoiCrossref(detected.identifier, options);
  }
  return resolveArxivId(detected.identifier, options);
}

export async function searchCrossref(
  query: string,
  limit: number = 3,
  options?: ScholarlyLookupOptions
): Promise<ScholarlyReference[]> {
  scholarlyStats.crossref_searches += 1;
  const rows = Math.max(1, Math.min(10, limit));
  const cleanQ = query.trim();
  const cacheKey = `crossref:search:${rows}:${cleanQ.toLowerCase()}`;
  const cached = !options?.bypass_cache ? readScholarlyCache<ScholarlyReference[]>(cacheKey) : null;

  if (cached && cached.fresh) {
    scholarlyStats.cache_hits += 1;
    scholarlyStats.resolved_count += cached.payload.length;
    return cached.payload.map((item) => ({
      ...item,
      cached: true,
      stale_fallback: false,
      cache_expires_at: cached.expires_at,
    }));
  }

  scholarlyStats.cache_misses += 1;
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(cleanQ)}&rows=${rows}&select=DOI,title,author,abstract,container-title,publisher,published,created,URL,is-referenced-by-count,subject`;
  const fetched = await fetchWithRateLimitBackoff('crossref', url, 'application/json', options?.max_retries);

  if (fetched.response && fetched.response.ok) {
    try {
      const data = (await fetched.response.json()) as { message?: { items?: any[] } };
      const items = Array.isArray(data.message?.items) ? data.message!.items : [];
      const parsed = items.map((w) => parseCrossrefWork(w, fetched.response!.status));
      const ttl = options?.ttl_seconds ?? defaultSearchTtlSeconds();
      const expiresAt = writeScholarlyCache(
        cacheKey,
        'crossref',
        'search',
        cleanQ,
        parsed,
        fetched.response.status,
        ttl
      );
      scholarlyStats.resolved_count += parsed.length;
      return parsed.map((item) => ({ ...item, cached: false, stale_fallback: false, cache_expires_at: expiresAt }));
    } catch {
      fetched.transientFailure = true;
    }
  }

  if (fetched.transientFailure && cached) {
    scholarlyStats.stale_fallbacks += 1;
    scholarlyStats.resolved_count += cached.payload.length;
    return cached.payload.map((item) => ({
      ...item,
      cached: true,
      stale_fallback: true,
      cache_expires_at: cached.expires_at,
    }));
  }

  scholarlyStats.errors += 1;
  return [];
}

export async function searchArxiv(
  query: string,
  limit: number = 3,
  options?: ScholarlyLookupOptions
): Promise<ScholarlyReference[]> {
  scholarlyStats.arxiv_searches += 1;
  const maxResults = Math.max(1, Math.min(10, limit));
  const cleanQ = query.trim();
  const cacheKey = `arxiv:search:${maxResults}:${cleanQ.toLowerCase()}`;
  const cached = !options?.bypass_cache ? readScholarlyCache<ScholarlyReference[]>(cacheKey) : null;

  if (cached && cached.fresh) {
    scholarlyStats.cache_hits += 1;
    scholarlyStats.resolved_count += cached.payload.length;
    return cached.payload.map((item) => ({
      ...item,
      cached: true,
      stale_fallback: false,
      cache_expires_at: cached.expires_at,
    }));
  }

  scholarlyStats.cache_misses += 1;
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(cleanQ)}&start=0&max_results=${maxResults}&sortBy=relevance&sortOrder=descending`;
  const fetched = await fetchWithRateLimitBackoff('arxiv', url, 'application/atom+xml', options?.max_retries);

  if (fetched.response && fetched.response.ok) {
    try {
      const xml = await fetched.response.text();
      const parsed = parseArxivAtomFeed(xml, fetched.response.status);
      const ttl = options?.ttl_seconds ?? defaultSearchTtlSeconds();
      const expiresAt = writeScholarlyCache(
        cacheKey,
        'arxiv',
        'search',
        cleanQ,
        parsed,
        fetched.response.status,
        ttl
      );
      scholarlyStats.resolved_count += parsed.length;
      return parsed.map((item) => ({ ...item, cached: false, stale_fallback: false, cache_expires_at: expiresAt }));
    } catch {
      fetched.transientFailure = true;
    }
  }

  if (fetched.transientFailure && cached) {
    scholarlyStats.stale_fallbacks += 1;
    scholarlyStats.resolved_count += cached.payload.length;
    return cached.payload.map((item) => ({
      ...item,
      cached: true,
      stale_fallback: true,
      cache_expires_at: cached.expires_at,
    }));
  }

  scholarlyStats.errors += 1;
  return [];
}

export async function searchScholarlyLiterature(
  query: string,
  options?: { providers?: ScholarlyProvider[]; limit?: number } & ScholarlyLookupOptions
): Promise<ScholarlyReference[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const providers: ScholarlyProvider[] =
    options?.providers && options.providers.length > 0 ? options.providers : ['crossref', 'arxiv'];
  const limit = Math.max(1, Math.min(10, options?.limit ?? 4));
  const perProvider = Math.max(1, Math.ceil(limit / providers.length));

  const lookupOpts: ScholarlyLookupOptions = {
    bypass_cache: options?.bypass_cache,
    ttl_seconds: options?.ttl_seconds,
    max_retries: options?.max_retries,
  };

  const tasks: Array<Promise<ScholarlyReference[]>> = [];
  if (providers.includes('crossref')) tasks.push(searchCrossref(cleanQuery, perProvider, lookupOpts));
  if (providers.includes('arxiv')) tasks.push(searchArxiv(cleanQuery, perProvider, lookupOpts));

  const settled = await Promise.allSettled(tasks);
  const combined: ScholarlyReference[] = [];
  const seen = new Set<string>();

  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const ref of s.value) {
      const key = (ref.doi || ref.arxiv_id || ref.canonical_uri || ref.title).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push(ref);
    }
  }

  return combined.slice(0, limit);
}
