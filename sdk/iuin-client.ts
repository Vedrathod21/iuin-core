export interface IUINClientOptions {
  baseUrl?: string;
  apiKey?: string;
}

export class IUINClient {
  private baseUrl: string;
  private apiKey?: string;

  constructor(options: IUINClientOptions = {}) {
    this.baseUrl = (options.baseUrl || 'http://localhost:3000').replace(/\/$/, '');
    this.apiKey = options.apiKey;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
    if (this.apiKey) h['x-api-key'] = this.apiKey;
    return h;
  }

  async health() {
    const r = await fetch(`${this.baseUrl}/health`, { headers: this.headers() });
    if (!r.ok) throw new Error(`Health check failed: ${r.status}`);
    return r.json();
  }

  async runTask(payload: {
    title: string;
    question: string;
    professions?: string[];
    execution_mode?: 'gemini' | 'mock' | 'external';
    enable_uamie?: boolean;
    constraints?: string[];
  }, idempotencyKey?: string) {
    const extra: Record<string, string> = {};
    if (idempotencyKey) extra['Idempotency-Key'] = idempotencyKey;
    const r = await fetch(`${this.baseUrl}/v1/tasks`, {
      method: 'POST',
      headers: this.headers(extra),
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async createWorkflow(payload: { title: string; objective: string; require_human_approval?: boolean }) {
    const r = await fetch(`${this.baseUrl}/v1/workflows`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async approveWorkflowStep(workflowId: string, stepId: string) {
    const r = await fetch(`${this.baseUrl}/v1/workflows/${encodeURIComponent(workflowId)}/approve`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ step_id: stepId }),
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async semanticSearchKnowledge(query: string, topK: number = 5) {
    const r = await fetch(
      `${this.baseUrl}/v1/knowledge/semantic?q=${encodeURIComponent(query)}&top_k=${topK}`,
      { headers: this.headers() }
    );
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async executeTool(toolId: string, input: Record<string, any>) {
    const r = await fetch(`${this.baseUrl}/v1/tools/${encodeURIComponent(toolId)}/execute`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(input),
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async listMarketplace() {
    const r = await fetch(`${this.baseUrl}/v1/marketplace`, { headers: this.headers() });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async getClusterStatus() {
    const r = await fetch(`${this.baseUrl}/v1/cluster/status`, { headers: this.headers() });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async getRecentEvents(limit: number = 30) {
    const r = await fetch(`${this.baseUrl}/v1/events/recent?limit=${Math.max(1, limit)}`, {
      headers: this.headers(),
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }
}
