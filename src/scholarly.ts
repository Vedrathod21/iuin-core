import { safeFetchExternal } from './security.js';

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
}

export type ScholarlyFetcher = (url: string, init?: RequestInit) => Promise<globalThis.Response>;

let customTestFetcher: ScholarlyFetcher | null = null;

export function setScholarlyFetcherForTests(fetcher: ScholarlyFetcher | null): void {
  customTestFetcher = fetcher;
}

const scholarlyStats = {
  crossref_lookups: 0,
  arxiv_lookups: 0,
  crossref_searches: 0,
  arxiv_searches: 0,
  resolved_count: 0,
  errors: 0,
};

export function getScholarlyStats() {
  return { ...scholarlyStats };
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

export async function resolveDoiCrossref(doi: string): Promise<ScholarlyReference> {
  scholarlyStats.crossref_lookups += 1;
  const cleanDoi = extractDoi(doi) || doi.trim();
  const url = `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`;
  try {
    const resp = await fetchScholarlyEndpoint(url, 'application/json');
    if (!resp.ok) {
      scholarlyStats.errors += 1;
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
        status_code: resp.status,
        fetched_at: new Date().toISOString(),
        error: `Crossref returned HTTP ${resp.status}`,
      };
    }
    const data = (await resp.json()) as { message?: any };
    const parsed = parseCrossrefWork(data.message || {}, resp.status);
    scholarlyStats.resolved_count += 1;
    return parsed;
  } catch (err: any) {
    scholarlyStats.errors += 1;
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
      status_code: null,
      fetched_at: new Date().toISOString(),
      error: err?.message || String(err),
    };
  }
}

export async function resolveArxivId(arxivId: string): Promise<ScholarlyReference> {
  scholarlyStats.arxiv_lookups += 1;
  const cleanId = extractArxivId(arxivId) || arxivId.trim();
  const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(cleanId)}`;
  try {
    const resp = await fetchScholarlyEndpoint(url, 'application/atom+xml');
    if (!resp.ok) {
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
        status_code: resp.status,
        fetched_at: new Date().toISOString(),
        error: `arXiv API returned HTTP ${resp.status}`,
      };
    }
    const xml = await resp.text();
    const parsed = parseArxivAtomFeed(xml, resp.status);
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
        status_code: resp.status,
        fetched_at: new Date().toISOString(),
        error: `No arXiv entry found for ${cleanId}`,
      };
    }
    scholarlyStats.resolved_count += 1;
    return parsed[0];
  } catch (err: any) {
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
      status_code: null,
      fetched_at: new Date().toISOString(),
      error: err?.message || String(err),
    };
  }
}

export async function resolveScholarlyReference(identifierOrUrl: string): Promise<ScholarlyReference | null> {
  const detected = detectScholarlySource(identifierOrUrl);
  if (!detected) return null;
  if (detected.provider === 'crossref') {
    return resolveDoiCrossref(detected.identifier);
  }
  return resolveArxivId(detected.identifier);
}

export async function searchCrossref(query: string, limit: number = 3): Promise<ScholarlyReference[]> {
  scholarlyStats.crossref_searches += 1;
  const rows = Math.max(1, Math.min(10, limit));
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${rows}&select=DOI,title,author,abstract,container-title,publisher,published,created,URL,is-referenced-by-count,subject`;
  try {
    const resp = await fetchScholarlyEndpoint(url, 'application/json');
    if (!resp.ok) {
      scholarlyStats.errors += 1;
      return [];
    }
    const data = (await resp.json()) as { message?: { items?: any[] } };
    const items = Array.isArray(data.message?.items) ? data.message!.items : [];
    const parsed = items.map((w) => parseCrossrefWork(w, resp.status));
    scholarlyStats.resolved_count += parsed.length;
    return parsed;
  } catch {
    scholarlyStats.errors += 1;
    return [];
  }
}

export async function searchArxiv(query: string, limit: number = 3): Promise<ScholarlyReference[]> {
  scholarlyStats.arxiv_searches += 1;
  const maxResults = Math.max(1, Math.min(10, limit));
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${maxResults}&sortBy=relevance&sortOrder=descending`;
  try {
    const resp = await fetchScholarlyEndpoint(url, 'application/atom+xml');
    if (!resp.ok) {
      scholarlyStats.errors += 1;
      return [];
    }
    const xml = await resp.text();
    const parsed = parseArxivAtomFeed(xml, resp.status);
    scholarlyStats.resolved_count += parsed.length;
    return parsed;
  } catch {
    scholarlyStats.errors += 1;
    return [];
  }
}

export async function searchScholarlyLiterature(
  query: string,
  options?: { providers?: ScholarlyProvider[]; limit?: number }
): Promise<ScholarlyReference[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const providers: ScholarlyProvider[] =
    options?.providers && options.providers.length > 0 ? options.providers : ['crossref', 'arxiv'];
  const limit = Math.max(1, Math.min(10, options?.limit ?? 4));
  const perProvider = Math.max(1, Math.ceil(limit / providers.length));

  const tasks: Array<Promise<ScholarlyReference[]>> = [];
  if (providers.includes('crossref')) tasks.push(searchCrossref(cleanQuery, perProvider));
  if (providers.includes('arxiv')) tasks.push(searchArxiv(cleanQuery, perProvider));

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
