import { Redis } from 'ioredis';
import { getScheduler, getWorkerPool, registerRedisQueueHooks, RemoteJobRecord, DlqEntry } from './distributed.js';
import { getPluginSandbox } from './sandbox.js';
import { getEventBus } from './events.js';

const REDIS_JOBS_KEY = 'iuin:queue:jobs';
const REDIS_GPU_JOBS_KEY = 'iuin:queue:gpu_jobs';
const REDIS_DLQ_KEY = 'iuin:dlq:jobs';
const REDIS_LEASE_PREFIX = 'iuin:leases:';

export class RedisQueueBridge {
  private client: Redis | null = null;
  private connected = false;

  async init(redisUrl?: string): Promise<boolean> {
    const url = (redisUrl ?? process.env.REDIS_URL)?.trim();
    if (!url) {
      this.connected = false;
      return false;
    }

    if (this.client && this.connected) return true;

    try {
      this.client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 2500,
      });
      this.client.on('error', () => {
        this.connected = false;
      });
      await this.client.connect();
      this.connected = true;

      registerRedisQueueHooks({
        onEnqueue: (job) => this.pushJob(job),
        onDlq: (entry) => this.pushDlq(entry),
      });
      return true;
    } catch {
      await this.close();
      return false;
    }
  }

  async pushJob(job: RemoteJobRecord): Promise<void> {
    if (!this.client || !this.connected) return;
    const key = job.require_gpu ? REDIS_GPU_JOBS_KEY : REDIS_JOBS_KEY;
    await this.client.rpush(key, JSON.stringify({ job_id: job.job_id, task_id: job.task_id, tenant_id: job.tenant_id || 'default' }));
  }

  async setLeaseLock(jobId: string, workerId: string, ttlSeconds: number): Promise<void> {
    if (!this.client || !this.connected) return;
    await this.client.set(`${REDIS_LEASE_PREFIX}${jobId}`, workerId, 'EX', Math.max(10, ttlSeconds));
  }

  async pushDlq(entry: DlqEntry): Promise<void> {
    if (!this.client || !this.connected) return;
    await this.client.lpush(REDIS_DLQ_KEY, JSON.stringify({ dlq_id: entry.dlq_id, job_id: entry.job_id, reason: entry.reason }));
  }

  async getStats() {
    const configured = Boolean(process.env.REDIS_URL?.trim());
    if (!this.client || !this.connected) {
      return {
        configured,
        connected: false,
        queued_cpu: null,
        queued_gpu: null,
        dlq_depth: null,
      };
    }
    try {
      const [queuedCpu, queuedGpu, dlqDepth] = await Promise.all([
        this.client.llen(REDIS_JOBS_KEY),
        this.client.llen(REDIS_GPU_JOBS_KEY),
        this.client.llen(REDIS_DLQ_KEY),
      ]);
      return {
        configured,
        connected: true,
        queued_cpu: queuedCpu,
        queued_gpu: queuedGpu,
        dlq_depth: dlqDepth,
      };
    } catch {
      return {
        configured,
        connected: false,
        queued_cpu: null,
        queued_gpu: null,
        dlq_depth: null,
      };
    }
  }

  async close(): Promise<void> {
    this.connected = false;
    registerRedisQueueHooks({ onEnqueue: null, onDlq: null });
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        try {
          this.client.disconnect();
        } catch {
          // ignore
        }
      }
      this.client = null;
    }
  }
}

let redisQueueBridgeInstance: RedisQueueBridge | null = null;
export function getRedisQueueBridge(): RedisQueueBridge {
  if (!redisQueueBridgeInstance) {
    redisQueueBridgeInstance = new RedisQueueBridge();
  }
  return redisQueueBridgeInstance;
}

export interface WorkerRuntimeOptions {
  mode: 'embedded' | 'http';
  workerId?: string;
  workerToken?: string;
  name?: string;
  region?: string;
  hasGpu?: boolean;
  controlUrl?: string;
  pollIntervalMs?: number;
  leaseSeconds?: number;
}

export async function executeWorkerJobPayload(job: RemoteJobRecord): Promise<any> {
  const payload = job.payload || {};

  if (job.job_type === 'fail_test') {
    throw new Error(String(payload.error || 'Intentional test job failure'));
  }

  if (job.job_type === 'calculator_eval') {
    const a = Number(payload.a ?? 0);
    const b = Number(payload.b ?? 0);
    const op = String(payload.op || 'add');
    if (op === 'add') return { value: a + b };
    if (op === 'sub') return { value: a - b };
    if (op === 'mul') return { value: a * b };
    if (op === 'div') {
      if (b === 0) throw new Error('Division by zero');
      return { value: a / b };
    }
    throw new Error(`Unsupported calculator op: ${op}`);
  }

  if (job.job_type === 'sandbox_wasm') {
    const res = await getPluginSandbox().executeWasm({
      wasm_base64: String(payload.wasm_base64 || ''),
      export_fn: payload.export_fn ? String(payload.export_fn) : 'run',
      args: Array.isArray(payload.args) ? payload.args.map(Number) : [],
      timeout_ms: Number(payload.timeout_ms || 1000),
      tenant_id: job.tenant_id || 'default',
      listing_id: payload.listing_id ? String(payload.listing_id) : 'worker-wasm-job',
      actor_id: job.assigned_worker_id || 'remote-worker',
    });
    if (res.status !== 'completed') {
      throw new Error(res.error || `WASM job failed with status ${res.status}`);
    }
    return res;
  }

  if (job.job_type === 'sandbox_plugin') {
    const res = await getPluginSandbox().executeIsolatedJs({
      code: String(payload.code || ''),
      input: payload.input && typeof payload.input === 'object' ? payload.input : {},
      timeout_ms: Number(payload.timeout_ms || 1000),
      tenant_id: job.tenant_id || 'default',
      listing_id: payload.listing_id ? String(payload.listing_id) : 'worker-js-job',
      actor_id: job.assigned_worker_id || 'remote-worker',
    });
    if (res.status !== 'completed') {
      throw new Error(res.error || `Plugin job failed with status ${res.status}`);
    }
    return res;
  }

  return {
    executed: true,
    job_type: job.job_type,
    task_id: job.task_id,
    processed_keys: Object.keys(payload),
    completed_at: new Date().toISOString(),
  };
}

export class RemoteWorkerRunner {
  private opts: WorkerRuntimeOptions;
  private workerId: string | null = null;
  private workerToken: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(opts: WorkerRuntimeOptions) {
    this.opts = opts;
    this.workerId = opts.workerId || null;
    this.workerToken = opts.workerToken || null;
  }

  getWorkerId(): string | null {
    return this.workerId;
  }

  private async ensureRegistered(): Promise<string> {
    if (this.workerId) return this.workerId;

    if (this.opts.mode === 'embedded') {
      const reg = getWorkerPool().register({
        name: this.opts.name || 'Standalone Embedded Worker',
        region: this.opts.region || 'local-worker-runtime',
        has_gpu: Boolean(this.opts.hasGpu),
        execution_mode: 'redis_worker_runtime',
      });
      this.workerId = reg.worker_id;
      this.workerToken = reg.worker_token || null;
      return this.workerId;
    }

    const base = (this.opts.controlUrl || 'http://127.0.0.1:3000').replace(/\/$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.API_KEY?.trim()) {
      headers['x-api-key'] = process.env.API_KEY.trim();
    }
    const resp = await fetch(`${base}/v1/workers/register`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: this.opts.name || `Remote Worker (${process.pid})`,
        region: this.opts.region || 'remote-process',
        has_gpu: Boolean(this.opts.hasGpu),
      }),
    });
    if (!resp.ok) {
      throw new Error(`Worker registration failed: HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { worker_id: string; worker_token?: string };
    this.workerId = data.worker_id;
    this.workerToken = data.worker_token || null;
    return this.workerId;
  }

  async runOneJob(): Promise<{ processed: boolean; job?: RemoteJobRecord | null; error?: string }> {
    const wid = await this.ensureRegistered();
    const leaseSec = this.opts.leaseSeconds ?? 120;

    if (this.opts.mode === 'embedded') {
      const scheduler = getScheduler();
      const job = await scheduler.leaseNextJobAsync(wid, leaseSec);
      if (!job) return { processed: false, job: null };

      await getRedisQueueBridge().setLeaseLock(job.job_id, wid, leaseSec).catch(() => {});

      try {
        const result = await executeWorkerJobPayload(job);
        const completed = scheduler.completeLeasedJob(wid, job.job_id, { success: true, result });
        return { processed: true, job: completed };
      } catch (err: any) {
        const errMsg = err?.message || String(err);
        const failed = scheduler.completeLeasedJob(wid, job.job_id, { success: false, error: errMsg });
        return { processed: true, job: failed, error: errMsg };
      }
    }

    const base = (this.opts.controlUrl || 'http://127.0.0.1:3000').replace(/\/$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.workerToken) headers['x-worker-token'] = this.workerToken;
    if (process.env.API_KEY?.trim()) headers['x-api-key'] = process.env.API_KEY.trim();

    await fetch(`${base}/v1/workers/${wid}/heartbeat`, { method: 'POST', headers }).catch(() => {});
    const leaseResp = await fetch(`${base}/v1/workers/${wid}/lease`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ lease_seconds: leaseSec }),
    });
    if (!leaseResp.ok) {
      throw new Error(`Lease request failed: HTTP ${leaseResp.status}`);
    }
    const leaseData = (await leaseResp.json()) as { leased: boolean; job: RemoteJobRecord | null };
    if (!leaseData.leased || !leaseData.job) {
      return { processed: false, job: null };
    }

    const job = leaseData.job;
    try {
      const result = await executeWorkerJobPayload(job);
      const compResp = await fetch(`${base}/v1/workers/${wid}/complete`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ job_id: job.job_id, success: true, result }),
      });
      const updated = compResp.ok ? ((await compResp.json()) as RemoteJobRecord) : job;
      return { processed: true, job: updated };
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      const compResp = await fetch(`${base}/v1/workers/${wid}/complete`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ job_id: job.job_id, success: false, error: errMsg }),
      });
      const updated = compResp.ok ? ((await compResp.json()) as RemoteJobRecord) : job;
      return { processed: true, job: updated, error: errMsg };
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.ensureRegistered();
    getEventBus().publish('worker.runtime_started', this.workerId || 'worker', this.workerId || 'worker', 'Remote worker runtime loop started');
    const interval = Math.max(250, this.opts.pollIntervalMs ?? 2000);
    const loop = async () => {
      if (!this.running) return;
      try {
        await this.runOneJob();
      } catch {
        // continue polling on transient network/DB errors
      }
      if (this.running) {
        this.timer = setTimeout(loop, interval);
        if (typeof this.timer.unref === 'function') this.timer.unref();
      }
    };
    this.timer = setTimeout(loop, interval);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
