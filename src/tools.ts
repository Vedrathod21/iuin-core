import { z } from 'zod';
import { getKnowledgeStore } from './knowledge.js';
import { validateSafeHttpUrl } from './security.js';
import { getAuditLog } from './registry.js';

export interface ToolMetadata {
  tool_id: string;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  timeout_ms: number;
  executions: number;
  schema_summary: Record<string, string>;
}

interface RegisteredTool {
  meta: ToolMetadata;
  schema: z.ZodTypeAny;
  run: (input: any) => Promise<Record<string, any>>;
}

/**
 * Safe recursive-descent arithmetic expression parser (no eval or Function constructor).
 */
function evaluateSafeArithmetic(expr: string): number {
  const cleaned = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%]+$/.test(cleaned)) {
    throw new Error('Only numbers and +, -, *, /, %, () operators are permitted');
  }
  let pos = 0;

  const parseExpr = (): number => {
    let val = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/' || cleaned[pos] === '%')) {
      const op = cleaned[pos++];
      const rhs = parseFactor();
      if ((op === '/' || op === '%') && rhs === 0) throw new Error('Division by zero');
      if (op === '*') val *= rhs;
      else if (op === '/') val /= rhs;
      else val %= rhs;
    }
    return val;
  };

  const parseFactor = (): number => {
    if (cleaned[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (cleaned[pos] === '(') {
      pos++;
      const val = parseExpr();
      if (cleaned[pos] !== ')') throw new Error('Unbalanced parentheses');
      pos++;
      return val;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) pos++;
    if (start === pos) throw new Error(`Unexpected token at position ${pos}`);
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return num;
  };

  const result = parseExpr();
  if (pos !== cleaned.length) throw new Error(`Unexpected trailing character at ${pos}`);
  return result;
}

export class UniversalToolRegistry {
  private tools = new Map<string, RegisteredTool>();

  constructor() {
    this.registerBuiltins();
  }

  private registerBuiltins() {
    this.register({
      tool_id: 'calculator_eval',
      name: 'Safe Arithmetic Calculator',
      version: '1.0.0',
      description: 'Evaluates deterministic engineering arithmetic without code eval',
      permissions: ['compute_local'],
      timeout_ms: 1000,
      schema_summary: { expression: 'string' },
      schema: z.object({ expression: z.string().min(1).max(200) }),
      run: async (input: { expression: string }) => {
        const value = evaluateSafeArithmetic(input.expression);
        return { expression: input.expression, value };
      },
    });

    this.register({
      tool_id: 'knowledge_rag_search',
      name: 'Knowledge Vector & Lexical RAG Search',
      version: '1.0.0',
      description: 'Queries persistent knowledge records using TF-IDF cosine embeddings',
      permissions: ['read_knowledge'],
      timeout_ms: 2000,
      schema_summary: { query: 'string', top_k: 'number (optional)' },
      schema: z.object({
        query: z.string().min(2).max(500),
        top_k: z.number().int().min(1).max(20).optional(),
      }),
      run: async (input: { query: string; top_k?: number }) => {
        const hits = getKnowledgeStore().semanticSearch(input.query, input.top_k ?? 5);
        return {
          query: input.query,
          hits: hits.map((h) => ({
            record_id: h.record.record_id,
            title: h.record.title,
            domain: h.record.domain,
            similarity_score: h.similarity_score,
            verification_status: h.record.verification_status,
            matched_terms: h.matched_terms,
          })),
        };
      },
    });

    this.register({
      tool_id: 'http_fetch_guarded',
      name: 'SSRF-Guarded HTTP Metadata Fetch',
      version: '1.0.0',
      description: 'Fetches public HTTPS/HTTP text safely while blocking internal/metadata networks',
      permissions: ['network_outbound_public'],
      timeout_ms: 6000,
      schema_summary: { url: 'https/http URL string' },
      schema: z.object({ url: z.string().url().max(500) }),
      run: async (input: { url: string }) => {
        const check = validateSafeHttpUrl(input.url);
        if (!check.safe) {
          throw new Error(`SSRF Guard Blocked: ${check.reason}`);
        }
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const resp = await fetch(input.url, { signal: ctrl.signal });
        clearTimeout(timer);
        const body = (await resp.text()).slice(0, 2000);
        return { status: resp.status, url: input.url, preview: body };
      },
    });

    this.register({
      tool_id: 'code_analyzer',
      name: 'Static Security Pattern Analyzer',
      version: '1.0.0',
      description: 'Scans code snippets for common unsafe sinks or secret literals',
      permissions: ['read_only_static'],
      timeout_ms: 1500,
      schema_summary: { code: 'string' },
      schema: z.object({ code: z.string().min(1).max(20000) }),
      run: async (input: { code: string }) => {
        const checks: Array<{ rule: string; severity: string; regex: RegExp }> = [
          { rule: 'dynamic_eval', severity: 'high', regex: /\b(eval|new Function)\s*\(/ },
          { rule: 'shell_exec', severity: 'high', regex: /child_process|execSync|spawn\(.*shell:\s*true/ },
          { rule: 'hardcoded_secret_prefix', severity: 'critical', regex: /(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,})/ },
          { rule: 'dom_xss_sink', severity: 'medium', regex: /\.innerHTML\s*=|dangerouslySetInnerHTML/ },
        ];
        const findings = checks
          .filter((c) => c.regex.test(input.code))
          .map((c) => ({ rule: c.rule, severity: c.severity }));
        return { clean: findings.length === 0, findings };
      },
    });

    this.register({
      tool_id: 'json_transform',
      name: 'JSON Field Projection Tool',
      version: '1.0.0',
      description: 'Extracts top-level allowlisted keys from a JSON object safely',
      permissions: ['compute_local'],
      timeout_ms: 1000,
      schema_summary: { data: 'object', pick_keys: 'string[]' },
      schema: z.object({
        data: z.record(z.string(), z.any()),
        pick_keys: z.array(z.string()).max(50),
      }),
      run: async (input: { data: Record<string, any>; pick_keys: string[] }) => {
        const out: Record<string, any> = {};
        for (const k of input.pick_keys) {
          if (k !== '__proto__' && k !== 'constructor' && Object.prototype.hasOwnProperty.call(input.data, k)) {
            out[k] = input.data[k];
          }
        }
        return { projected: out };
      },
    });
  }

  register(cfg: {
    tool_id: string;
    name: string;
    version: string;
    description: string;
    permissions: string[];
    timeout_ms: number;
    schema_summary: Record<string, string>;
    schema: z.ZodTypeAny;
    run: (input: any) => Promise<Record<string, any>>;
  }) {
    this.tools.set(cfg.tool_id, {
      meta: {
        tool_id: cfg.tool_id,
        name: cfg.name,
        version: cfg.version,
        description: cfg.description,
        permissions: cfg.permissions,
        timeout_ms: cfg.timeout_ms,
        executions: 0,
        schema_summary: cfg.schema_summary,
      },
      schema: cfg.schema,
      run: cfg.run,
    });
  }

  list(): ToolMetadata[] {
    return Array.from(this.tools.values()).map((t) => t.meta);
  }

  async execute(toolId: string, rawInput: unknown, actorId: string = 'api-caller'): Promise<{
    tool_id: string;
    status: 'completed';
    latency_ms: number;
    output: Record<string, any>;
  }> {
    const tool = this.tools.get(toolId);
    if (!tool) {
      throw new Error(`Unknown tool: ${toolId}`);
    }

    const parsed = tool.schema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new Error(`Tool input validation failed: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    }

    const t0 = Date.now();
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Tool '${toolId}' exceeded timeout (${tool.meta.timeout_ms}ms)`)), tool.meta.timeout_ms)
    );

    const output = await Promise.race([tool.run(parsed.data), timeoutPromise]);
    tool.meta.executions += 1;
    getAuditLog().record(actorId, 'TOOL_EXECUTED', toolId, `Completed in ${Date.now() - t0}ms`);

    return {
      tool_id: toolId,
      status: 'completed',
      latency_ms: Date.now() - t0,
      output,
    };
  }
}

let toolRegistryInstance: UniversalToolRegistry | null = null;
export function getToolRegistry(): UniversalToolRegistry {
  if (!toolRegistryInstance) {
    toolRegistryInstance = new UniversalToolRegistry();
  }
  return toolRegistryInstance;
}
