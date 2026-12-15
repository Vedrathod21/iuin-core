export interface IUINClientOptions {
  baseUrl?: string;
  apiKey?: string;
  bearerToken?: string;
  tenantId?: string;
}

export interface IUINStreamEvent {
  event_id: string;
  type: string;
  actor: string;
  target_id: string;
  summary: string;
  timestamp: string;
}

export interface StreamOptions {
  taskId?: string;
  signal?: AbortSignal;
  includeConnected?: boolean;
}

export class IUINClient {
  private baseUrl: string;
  private apiKey?: string;
  private bearerToken?: string;
  private tenantId?: string;

  constructor(options: IUINClientOptions = {}) {
    this.baseUrl = (options.baseUrl || 'http://localhost:3000').replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.bearerToken = options.bearerToken;
    this.tenantId = options.tenantId;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
    if (this.apiKey) h['x-api-key'] = this.apiKey;
    if (this.bearerToken) h['Authorization'] = `Bearer ${this.bearerToken}`;
    if (this.tenantId) h['x-tenant-id'] = this.tenantId;
    return h;
  }

  private async requestJson<T = any>(path: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: this.headers((init.headers as Record<string, string>) || {}),
    });
    if (!r.ok) {
      throw new Error(`IUIN API ${init.method || 'GET'} ${path} failed (${r.status}): ${await r.text()}`);
    }
    return r.json() as Promise<T>;
  }

  async health() {
    return this.requestJson('/health');
  }

  async runTask(
    payload: {
      title: string;
      question: string;
      professions?: string[];
      execution_mode?: 'gemini' | 'mock' | 'external';
      enable_uamie?: boolean;
      constraints?: string[];
    },
    idempotencyKey?: string
  ) {
    const extra: Record<string, string> = {};
    if (idempotencyKey) extra['Idempotency-Key'] = idempotencyKey;
    return this.requestJson('/v1/tasks', {
      method: 'POST',
      headers: extra,
      body: JSON.stringify(payload),
    });
  }

  async runTaskAsync(
    payload: {
      title: string;
      question: string;
      professions?: string[];
      execution_mode?: 'gemini' | 'mock' | 'external';
      enable_uamie?: boolean;
      constraints?: string[];
    },
    idempotencyKey?: string
  ) {
    const extra: Record<string, string> = {};
    if (idempotencyKey) extra['Idempotency-Key'] = idempotencyKey;
    return this.requestJson('/v1/tasks?async=true', {
      method: 'POST',
      headers: extra,
      body: JSON.stringify(payload),
    });
  }

  async getTask(taskId: string) {
    return this.requestJson(`/v1/tasks/${encodeURIComponent(taskId)}`);
  }

  /**
   * Stream live Server-Sent Events from `/v1/events/stream` as an async iterable.
   */
  async *streamEvents(options: StreamOptions = {}): AsyncGenerator<
    { event: string; id?: string; data: IUINStreamEvent | Record<string, any> },
    void,
    unknown
  > {
    const qs = options.taskId ? `?task_id=${encodeURIComponent(options.taskId)}` : '';
    const r = await fetch(`${this.baseUrl}/v1/events/stream${qs}`, {
      headers: {
        Accept: 'text/event-stream',
        ...(this.apiKey ? { 'x-api-key': this.apiKey } : {}),
        ...(this.bearerToken ? { Authorization: `Bearer ${this.bearerToken}` } : {}),
        ...(this.tenantId ? { 'x-tenant-id': this.tenantId } : {}),
      },
      signal: options.signal,
    });
    if (!r.ok || !r.body) {
      throw new Error(`SSE stream failed (${r.status})`);
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let eventName = 'message';
    let eventId: string | undefined;
    let dataLines: string[] = [];

    const flushFrame = () => {
      if (dataLines.length === 0) return null;
      const raw = dataLines.join('\n');
      dataLines = [];
      const curEvent = eventName;
      const curId = eventId;
      eventName = 'message';
      eventId = undefined;
      let parsed: any = { raw };
      try {
        parsed = JSON.parse(raw);
      } catch {
        // leave raw fallback
      }
      if (curEvent === 'connected' && !options.includeConnected) {
        return null;
      }
      return { event: curEvent, id: curId, data: parsed };
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).replace(/\r$/, '');
          buffer = buffer.slice(nlIdx + 1);
          if (line === '') {
            const frame = flushFrame();
            if (frame) yield frame;
            continue;
          }
          if (line.startsWith(':')) continue;
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('id:')) {
            eventId = line.slice(3).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  /**
   * Launch an async task and yield streaming events until task completion or failure.
   */
  async *runTaskAndStream(
    payload: {
      title: string;
      question: string;
      professions?: string[];
      execution_mode?: 'gemini' | 'mock' | 'external';
      enable_uamie?: boolean;
      constraints?: string[];
    },
    timeoutMs: number = 30000
  ): AsyncGenerator<
    { kind: 'submitted' | 'event' | 'completed'; payload: any },
    void,
    unknown
  > {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const submitted = await this.runTaskAsync(payload);
      yield { kind: 'submitted', payload: submitted };
      const taskId = submitted.task_id;
      for await (const frame of this.streamEvents({ taskId, signal: controller.signal })) {
        yield { kind: 'event', payload: frame.data };
        const evtType = String((frame.data as any)?.type || '');
        if (evtType === 'task.completed' || evtType === 'task.failed' || evtType === 'task.cancelled') {
          const finalReport = await this.getTask(taskId);
          yield { kind: 'completed', payload: finalReport };
          break;
        }
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async createWorkflow(payload: {
    title: string;
    objective: string;
    require_human_approval?: boolean;
    auto_run?: boolean;
    custom_steps?: Array<{
      step_id?: string;
      name: string;
      agent_id: string;
      depends_on?: string[];
      requires_approval?: boolean;
    }>;
  }) {
    return this.requestJson('/v1/workflows', { method: 'POST', body: JSON.stringify(payload) });
  }

  async approveWorkflowStep(workflowId: string, stepId: string) {
    return this.requestJson(`/v1/workflows/${encodeURIComponent(workflowId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ step_id: stepId }),
    });
  }

  async semanticSearchKnowledge(query: string, topK: number = 5) {
    return this.requestJson(`/v1/knowledge/semantic?q=${encodeURIComponent(query)}&top_k=${topK}`);
  }

  async getKnowledgeGraph() {
    return this.requestJson('/v1/knowledge/graph');
  }

  async executeTool(toolId: string, input: Record<string, any>) {
    return this.requestJson(`/v1/tools/${encodeURIComponent(toolId)}/execute`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async listMarketplace() {
    return this.requestJson('/v1/marketplace');
  }

  async getClusterStatus() {
    return this.requestJson('/v1/cluster/status');
  }

  async getRecentEvents(limit: number = 30) {
    return this.requestJson(`/v1/events/recent?limit=${Math.max(1, limit)}`);
  }

  // Stage E4: Federated UICP 0.2 Ed25519 Keys & Verification
  async listNodeKeys(nodeId?: string) {
    const q = nodeId ? `?node_id=${encodeURIComponent(nodeId)}` : '';
    return this.requestJson(`/v1/uicp/keys${q}`);
  }

  async provisionNodeKey(nodeId: string, options?: { public_key_pem?: string; expires_in_days?: number }) {
    return this.requestJson('/v1/uicp/keys/provision', {
      method: 'POST',
      body: JSON.stringify({ node_id: nodeId, ...options }),
    });
  }

  async rotateNodeKey(nodeId: string, options?: { public_key_pem?: string; grace_period_seconds?: number }) {
    return this.requestJson(`/v1/uicp/keys/${encodeURIComponent(nodeId)}/rotate`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  }

  async revokeNodeKey(keyId: string) {
    return this.requestJson(`/v1/uicp/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
  }

  async signUicpEnvelope(
    message: Record<string, any>,
    options?: { algorithm?: 'HMAC-SHA256' | 'Ed25519'; key_id?: string; private_key_pem?: string }
  ) {
    return this.requestJson('/v1/uicp/sign', {
      method: 'POST',
      body: JSON.stringify({ message, ...options }),
    });
  }

  async verifyUicpEnvelope(
    message: Record<string, any>,
    options?: {
      check_replay?: boolean;
      verify_signature?: boolean;
      verify_timestamp?: boolean;
      max_age_seconds?: number;
      require_ed25519?: boolean;
    }
  ) {
    return this.requestJson('/v1/uicp/validate', {
      method: 'POST',
      body: JSON.stringify({ message, ...options }),
    });
  }

  // Stage E4: Multi-Source NLI + Citation Quality Scoring
  async verifyMultiSourceNli(payload: {
    claim_text: string;
    sources: Array<{
      source_id?: string;
      source_uri?: string | null;
      source_title?: string | null;
      evidence_text?: string;
      published_at?: string | null;
    }>;
    claim_id?: string;
    record_id?: string;
    use_llm?: boolean;
    verify_citations?: boolean;
  }) {
    return this.requestJson('/v1/verification/nli/multi', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // Stage E4: Automated Retention & Tenant Purge
  async upsertRetentionPolicy(policy: {
    tenant_id?: string;
    tasks_ttl_days?: number;
    audit_ttl_days?: number;
    nli_ttl_days?: number;
    memory_ttl_days?: number;
    artifacts_ttl_days?: number;
    sandbox_ttl_days?: number;
    auto_purge_enabled?: boolean;
  }) {
    return this.requestJson('/v1/admin/retention/policies', {
      method: 'PUT',
      body: JSON.stringify(policy),
    });
  }

  async runRetentionSweep(options?: { tenant_id?: string; dry_run?: boolean }) {
    return this.requestJson('/v1/admin/retention/sweep', {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  }

  async purgeTenant(tenantId: string, options?: { dry_run?: boolean; include_users?: boolean }) {
    return this.requestJson(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/purge`, {
      method: 'POST',
      body: JSON.stringify({ confirm_tenant_id: tenantId, ...options }),
    });
  }

  // v1.0-C: UICP 0.2 Send & Marketplace Publisher Keys
  async sendUicpMessage(message: Record<string, any>, requireEd25519: boolean = true) {
    return this.requestJson('/v1/uicp/send', {
      method: 'POST',
      body: JSON.stringify({ message, require_ed25519: requireEd25519 }),
    });
  }

  async registerPublisherKey(publisherId: string, publicKeyPem?: string) {
    return this.requestJson('/v1/marketplace/publishers/keys', {
      method: 'POST',
      body: JSON.stringify({
        publisher_id: publisherId,
        ...(publicKeyPem ? { public_key_pem: publicKeyPem } : {}),
      }),
    });
  }

  async listPublisherKeys(publisherId?: string) {
    const q = publisherId ? `?publisher_id=${encodeURIComponent(publisherId)}` : '';
    return this.requestJson(`/v1/marketplace/publishers/keys${q}`);
  }

  async revokePublisherKey(pubKeyId: string) {
    return this.requestJson(`/v1/marketplace/publishers/keys/${encodeURIComponent(pubKeyId)}`, {
      method: 'DELETE',
    });
  }

  // v1.4: Versioned Knowledge Lineage, Scholarly Cache & Re-Verification
  async listKnowledgeLineage(options?: {
    record_id?: string;
    relation_type?: 'SUPPORTS' | 'CONTRADICTS' | 'SUPERSEDES';
    limit?: number;
    cursor?: string;
  }) {
    const params = new URLSearchParams();
    if (options?.record_id) params.set('record_id', options.record_id);
    if (options?.relation_type) params.set('relation_type', options.relation_type);
    if (options?.limit) params.set('limit', String(options.limit));
    if (options?.cursor) params.set('cursor', options.cursor);
    const qs = params.toString();
    return this.requestJson(`/v1/knowledge/lineage${qs ? `?${qs}` : ''}`);
  }

  async getRecordLineage(recordId: string) {
    return this.requestJson(`/v1/knowledge/${encodeURIComponent(recordId)}/lineage`);
  }

  async createLineageEdge(payload: {
    source_record_id: string;
    source_claim_text?: string;
    target_record_id?: string;
    target_claim_text?: string;
    target_uri?: string;
    relation_type?: 'SUPPORTS' | 'CONTRADICTS' | 'SUPERSEDES';
    confidence?: number;
    rationale?: string;
    auto_nli?: boolean;
  }) {
    return this.requestJson('/v1/knowledge/lineage', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async supersedeKnowledgeRecord(
    recordId: string,
    payload: {
      title?: string;
      content: string;
      claims?: string[];
      domain?: string;
      rationale?: string;
    }
  ) {
    return this.requestJson(`/v1/knowledge/${encodeURIComponent(recordId)}/supersede`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getScholarlyCacheStats() {
    return this.requestJson('/v1/verification/scholarly/cache');
  }

  async clearScholarlyCache(provider?: 'crossref' | 'arxiv') {
    const q = provider ? `?provider=${encodeURIComponent(provider)}` : '';
    return this.requestJson(`/v1/verification/scholarly/cache${q}`, { method: 'DELETE' });
  }

  async getReverificationPolicies(all: boolean = false) {
    return this.requestJson(`/v1/verification/reverify/policies${all ? '?all=true' : ''}`);
  }

  async upsertReverificationPolicy(policy: {
    tenant_id?: string;
    stale_after_hours?: number;
    reverify_interval_minutes?: number;
    max_records_per_run?: number;
    auto_reverify_enabled?: boolean;
    ground_scholarly?: boolean;
  }) {
    return this.requestJson('/v1/verification/reverify/policies', {
      method: 'PUT',
      body: JSON.stringify(policy),
    });
  }

  async runReverificationSweep(options?: {
    tenant_id?: string;
    dry_run?: boolean;
    stale_after_hours?: number;
    max_records?: number;
    record_ids?: string[];
    ground_scholarly?: boolean;
  }) {
    return this.requestJson('/v1/verification/reverify/sweep', {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  }

  async listReverificationRuns(limit: number = 30) {
    return this.requestJson(`/v1/verification/reverify/runs?limit=${Math.max(1, limit)}`);
  }
}
