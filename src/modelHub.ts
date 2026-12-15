import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { getSettings } from './config.js';
import { isGeminiConfigured } from './gemini.js';
import { secureId, validateSafeHttpUrl, validateSafeHttpUrlWithDns, safeFetchExternal } from './security.js';
import { getAuditLog, getNodeRegistry } from './registry.js';
import { NodeType, NodeStatus } from './types.js';

export interface ModelTelemetryEntry {
  telemetry_id: string;
  model_id: string;
  node_id: string;
  task_id: string | null;
  provider: string;
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
  success: boolean;
  error: string | null;
  created_at: string;
}

export type ModelProviderType = 'gemini' | 'openai_compatible' | 'ollama' | 'mock';
export type SelectionStrategy = 'balanced' | 'quality' | 'latency' | 'cost';

export interface ModelHubEntry {
  model_id: string;
  node_id: string;
  display_name: string;
  provider: ModelProviderType;
  model_name: string;
  base_url?: string;
  capabilities: string[];
  cost_per_1k_tokens: number;
  avg_latency_ms: number;
  quality_score: number;
  success_count: number;
  failure_count: number;
  health_status: 'healthy' | 'degraded' | 'offline';
  fallback_model_id?: string | null;
  last_checked_at: string;
  created_at: string;
}

export class UniversalModelHub {
  constructor() {
    this.ensureSeeded();
  }

  private ensureSeeded() {
    const db = getDb();
    const count = (db.prepare('SELECT COUNT(*) as c FROM models').get() as { c: number }).c;
    if (count > 0) return;

    const settings = getSettings();
    const now = new Date().toISOString();
    const gemReady = isGeminiConfigured();

    const seeds: ModelHubEntry[] = [
      {
        model_id: 'hub-model-a',
        node_id: 'model-a',
        display_name: 'Research Model Node A (Llama 3.2)',
        provider: settings.mock_mode ? 'mock' : 'ollama',
        model_name: settings.model_a_name,
        base_url: settings.model_a_base_url,
        capabilities: ['scientific_research', 'logical_analysis', 'summarization'],
        cost_per_1k_tokens: 0.0,
        avg_latency_ms: 48,
        quality_score: 0.84,
        success_count: 0,
        failure_count: 0,
        health_status: 'healthy',
        fallback_model_id: 'hub-gemini-hydrogen',
        last_checked_at: now,
        created_at: now,
      },
      {
        model_id: 'hub-model-b',
        node_id: 'model-b',
        display_name: 'Research Model Node B (Mistral)',
        provider: settings.mock_mode ? 'mock' : 'ollama',
        model_name: settings.model_b_name,
        base_url: settings.model_b_base_url,
        capabilities: ['scientific_research', 'logical_analysis', 'risk_analysis'],
        cost_per_1k_tokens: 0.0,
        avg_latency_ms: 52,
        quality_score: 0.83,
        success_count: 0,
        failure_count: 0,
        health_status: 'healthy',
        fallback_model_id: 'hub-gemini-hydrogen',
        last_checked_at: now,
        created_at: now,
      },
      {
        model_id: 'hub-model-c',
        node_id: 'model-c',
        display_name: 'Research Model Node C (Phi-3)',
        provider: settings.mock_mode ? 'mock' : 'ollama',
        model_name: settings.model_c_name,
        base_url: settings.model_c_base_url,
        capabilities: ['scientific_research', 'interoperability', 'summarization'],
        cost_per_1k_tokens: 0.0,
        avg_latency_ms: 44,
        quality_score: 0.81,
        success_count: 0,
        failure_count: 0,
        health_status: 'healthy',
        fallback_model_id: 'hub-gemini-hydrogen',
        last_checked_at: now,
        created_at: now,
      },
      {
        model_id: 'hub-gemini-hydrogen',
        node_id: 'gemini-cloud-001',
        display_name: 'Gemini 4 Hydrogen (Cloud Collaborative Engine)',
        provider: 'gemini',
        model_name: 'gemini-4-hydrogen',
        capabilities: ['scientific_research', 'logical_analysis', 'uamie_synthesis', 'structured_json'],
        cost_per_1k_tokens: 0.002,
        avg_latency_ms: 450,
        quality_score: 0.94,
        success_count: 0,
        failure_count: 0,
        health_status: gemReady ? 'healthy' : 'offline',
        fallback_model_id: 'hub-model-a',
        last_checked_at: now,
        created_at: now,
      },
    ];

    for (const m of seeds) {
      this.save(m);
    }
  }

  private save(entry: ModelHubEntry) {
    getDb()
      .prepare('INSERT OR REPLACE INTO models (model_id, data_json, updated_at) VALUES (?, ?, ?)')
      .run(entry.model_id, JSON.stringify(entry), entry.last_checked_at);
  }

  list(filters?: { provider?: ModelProviderType; capability?: string }): ModelHubEntry[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM models')
      .all() as Array<{ data_json: string }>;
    let items = rows.map((r) => JSON.parse(r.data_json) as ModelHubEntry);
    if (filters?.provider) {
      items = items.filter((m) => m.provider === filters.provider);
    }
    if (filters?.capability) {
      items = items.filter((m) => m.capabilities.includes(filters.capability!));
    }
    return items;
  }

  get(modelId: string): ModelHubEntry | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM models WHERE model_id = ?')
      .get(modelId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as ModelHubEntry) : undefined;
  }

  register(input: {
    display_name: string;
    provider: ModelProviderType;
    model_name: string;
    node_id?: string;
    base_url?: string;
    capabilities?: string[];
    cost_per_1k_tokens?: number;
    quality_score?: number;
    fallback_model_id?: string | null;
  }): ModelHubEntry {
    if (input.base_url) {
      const check = validateSafeHttpUrl(input.base_url, { allowLocalhost: input.provider === 'ollama' });
      if (!check.safe) {
        throw new Error(`Unsafe model base_url rejected: ${check.reason}`);
      }
    }
    const now = new Date().toISOString();
    const entry: ModelHubEntry = {
      model_id: secureId('hub-model'),
      node_id: input.node_id || secureId('model'),
      display_name: input.display_name,
      provider: input.provider,
      model_name: input.model_name,
      base_url: input.base_url,
      capabilities: input.capabilities || ['scientific_research'],
      cost_per_1k_tokens: Math.max(0, input.cost_per_1k_tokens ?? 0),
      avg_latency_ms: 100,
      quality_score: Math.min(1, Math.max(0, input.quality_score ?? 0.8)),
      success_count: 0,
      failure_count: 0,
      health_status: input.provider === 'gemini' && !isGeminiConfigured() ? 'offline' : 'healthy',
      fallback_model_id: input.fallback_model_id ?? null,
      last_checked_at: now,
      created_at: now,
    };
    this.save(entry);
    const reg = getNodeRegistry();
    reg.ensureNode({
      node_id: entry.node_id,
      name: entry.display_name,
      node_type: NodeType.AI_MODEL,
      owner_id: 'model-hub',
      description: `${entry.provider}:${entry.model_name}`,
      status: entry.health_status === 'offline' ? NodeStatus.OFFLINE : NodeStatus.ACTIVE,
      capabilities: entry.capabilities,
      endpoints: { select: '/v1/models/select', benchmark: `/v1/models/${entry.model_id}/benchmark` },
      metadata: { department: 'Research & Innovation Department', model_id: entry.model_id, provider: entry.provider },
    });
    reg.connect('compute-pool-001', entry.node_id, 'dispatch_model');
    reg.connect(entry.node_id, 'research-node-001', 'submit_findings');
    reg.connect('dept-research-innovation', entry.node_id, 'governs_model');
    getAuditLog().record('model-hub', 'MODEL_REGISTERED', entry.model_id, `Registered ${entry.provider}:${entry.model_name}`);
    return entry;
  }

  recordOutcome(
    nodeOrModelId: string,
    success: boolean,
    latencyMs: number,
    meta?: {
      taskId?: string | null;
      promptTokens?: number;
      completionTokens?: number;
      error?: string | null;
    }
  ): ModelTelemetryEntry | null {
    const models = this.list();
    const target = models.find((m) => m.model_id === nodeOrModelId || m.node_id === nodeOrModelId);
    if (!target) return null;

    const cleanLatency = Math.max(0, Math.round(latencyMs));
    if (success) {
      target.success_count += 1;
      target.avg_latency_ms = Math.round(target.avg_latency_ms * 0.7 + cleanLatency * 0.3);
      target.health_status = 'healthy';
    } else {
      target.failure_count += 1;
      target.health_status = target.failure_count >= 3 ? 'offline' : 'degraded';
    }
    const now = new Date().toISOString();
    target.last_checked_at = now;
    this.save(target);

    const promptTokens = Math.max(0, Math.round(meta?.promptTokens ?? 0));
    const completionTokens = Math.max(0, Math.round(meta?.completionTokens ?? 0));
    const totalTokens = promptTokens + completionTokens;
    const costUsd = Math.round(((totalTokens / 1000) * target.cost_per_1k_tokens) * 1000000) / 1000000;

    const rec: ModelTelemetryEntry = {
      telemetry_id: secureId('tel'),
      model_id: target.model_id,
      node_id: target.node_id,
      task_id: meta?.taskId || null,
      provider: target.provider,
      latency_ms: cleanLatency,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      estimated_cost_usd: costUsd,
      success,
      error: meta?.error || null,
      created_at: now,
    };

    getDb()
      .prepare(
        `INSERT INTO model_telemetry
          (telemetry_id, model_id, node_id, task_id, provider, latency_ms, prompt_tokens, completion_tokens, estimated_cost_usd, success, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        rec.telemetry_id,
        rec.model_id,
        rec.node_id,
        rec.task_id,
        rec.provider,
        rec.latency_ms,
        rec.prompt_tokens,
        rec.completion_tokens,
        rec.estimated_cost_usd,
        rec.success ? 1 : 0,
        rec.error,
        rec.created_at
      );

    if (isPostgresActive()) {
      getPostgresAdapter().insertModelTelemetry(rec).catch(() => {});
    }

    return rec;
  }

  getTelemetry(modelOrNodeId?: string, limit: number = 100): {
    summary: {
      total_runs: number;
      success_rate: number;
      p50_latency_ms: number;
      p95_latency_ms: number;
      total_prompt_tokens: number;
      total_completion_tokens: number;
      total_estimated_cost_usd: number;
    };
    entries: ModelTelemetryEntry[];
  } {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const db = getDb();
    const rows = modelOrNodeId
      ? (db
          .prepare(
            'SELECT * FROM model_telemetry WHERE model_id = ? OR node_id = ? ORDER BY created_at DESC LIMIT ?'
          )
          .all(modelOrNodeId, modelOrNodeId, safeLimit) as any[])
      : (db
          .prepare('SELECT * FROM model_telemetry ORDER BY created_at DESC LIMIT ?')
          .all(safeLimit) as any[]);

    const entries: ModelTelemetryEntry[] = rows.map((r) => ({
      telemetry_id: r.telemetry_id,
      model_id: r.model_id,
      node_id: r.node_id,
      task_id: r.task_id || null,
      provider: r.provider,
      latency_ms: Number(r.latency_ms || 0),
      prompt_tokens: Number(r.prompt_tokens || 0),
      completion_tokens: Number(r.completion_tokens || 0),
      estimated_cost_usd: Number(r.estimated_cost_usd || 0),
      success: Boolean(r.success),
      error: r.error || null,
      created_at: r.created_at,
    }));

    const total = entries.length;
    const sortedLat = [...entries].map((e) => e.latency_ms).sort((a, b) => a - b);
    const p50 = total > 0 ? sortedLat[Math.floor((total - 1) * 0.5)] : 0;
    const p95 = total > 0 ? sortedLat[Math.floor((total - 1) * 0.95)] : 0;
    const okCount = entries.filter((e) => e.success).length;
    const totalPrompt = entries.reduce((s, e) => s + e.prompt_tokens, 0);
    const totalCompletion = entries.reduce((s, e) => s + e.completion_tokens, 0);
    const totalCost = Math.round(entries.reduce((s, e) => s + e.estimated_cost_usd, 0) * 1000000) / 1000000;

    return {
      summary: {
        total_runs: total,
        success_rate: total > 0 ? Math.round((okCount / total) * 1000) / 1000 : 1,
        p50_latency_ms: p50,
        p95_latency_ms: p95,
        total_prompt_tokens: totalPrompt,
        total_completion_tokens: totalCompletion,
        total_estimated_cost_usd: totalCost,
      },
      entries,
    };
  }

  selectModels(options: {
    strategy?: SelectionStrategy;
    capability?: string;
    count?: number;
  }): ModelHubEntry[] {
    const strategy = options.strategy || 'balanced';
    const count = Math.max(1, Math.min(10, options.count ?? 3));
    let candidates = this.list({ capability: options.capability }).filter(
      (m) => m.health_status !== 'offline'
    );
    if (candidates.length === 0) {
      candidates = this.list();
    }

    const score = (m: ModelHubEntry): number => {
      if (strategy === 'quality') return m.quality_score;
      if (strategy === 'latency') return 1 / (1 + m.avg_latency_ms / 100);
      if (strategy === 'cost') return 1 / (1 + m.cost_per_1k_tokens * 100);
      return m.quality_score * 0.5 + (1 / (1 + m.avg_latency_ms / 200)) * 0.3 + (1 / (1 + m.cost_per_1k_tokens * 50)) * 0.2;
    };

    return candidates.sort((a, b) => score(b) - score(a)).slice(0, count);
  }

  async benchmark(modelId: string): Promise<{
    model_id: string;
    reachable: boolean;
    latency_ms: number;
    health_status: string;
    detail: string;
  }> {
    const m = this.get(modelId);
    if (!m) throw new Error(`Model ${modelId} not found`);
    const t0 = Date.now();

    if (m.provider === 'mock') {
      const lat = Date.now() - t0 + 12;
      this.recordOutcome(m.model_id, true, lat);
      return {
        model_id: m.model_id,
        reachable: true,
        latency_ms: lat,
        health_status: 'healthy',
        detail: 'Deterministic mock adapter baseline check passed',
      };
    }

    if (m.provider === 'gemini') {
      const configured = isGeminiConfigured();
      return {
        model_id: m.model_id,
        reachable: configured,
        latency_ms: Date.now() - t0,
        health_status: configured ? 'healthy' : 'offline',
        detail: configured
          ? 'GEMINI_API_KEY configured on server (run live task to verify quota)'
          : 'GEMINI_API_KEY missing in environment',
      };
    }

    if (m.base_url) {
      const check = await validateSafeHttpUrlWithDns(m.base_url, { allowLocalhost: m.provider === 'ollama' });
      if (!check.safe) {
        return {
          model_id: m.model_id,
          reachable: false,
          latency_ms: Date.now() - t0,
          health_status: 'offline',
          detail: `Blocked by SSRF policy: ${check.reason}`,
        };
      }
      try {
        const r = await safeFetchExternal(`${m.base_url.replace(/\/$/, '')}/models`, {
          allowLocalhost: m.provider === 'ollama',
          timeoutMs: 3000,
          maxRedirects: 0,
        });
        const lat = Date.now() - t0;
        this.recordOutcome(m.model_id, r.ok, lat);
        return {
          model_id: m.model_id,
          reachable: r.ok,
          latency_ms: lat,
          health_status: r.ok ? 'healthy' : 'degraded',
          detail: `HTTP ${r.status} from ${m.base_url}`,
        };
      } catch (err: any) {
        const lat = Date.now() - t0;
        this.recordOutcome(m.model_id, false, lat);
        return {
          model_id: m.model_id,
          reachable: false,
          latency_ms: lat,
          health_status: 'offline',
          detail: err.message || 'Connection failed',
        };
      }
    }

    return {
      model_id: m.model_id,
      reachable: false,
      latency_ms: 0,
      health_status: 'offline',
      detail: 'No endpoint configured',
    };
  }
}

let modelHubInstance: UniversalModelHub | null = null;
export function getModelHub(): UniversalModelHub {
  if (!modelHubInstance) {
    modelHubInstance = new UniversalModelHub();
  }
  return modelHubInstance;
}

export function resetModelHubForTests(): void {
  modelHubInstance = null;
}
