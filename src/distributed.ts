import crypto from 'crypto';
import { WorkerRecord, WorkerStatus, ExecutionRecord } from './types.js';
import { getDb } from './storage.js';
import { secureId } from './security.js';
import { getAuditLog } from './registry.js';

export interface RemoteJobRecord {
  job_id: string;
  task_id: string;
  job_type: string;
  payload: Record<string, any>;
  require_gpu: boolean;
  status: 'queued' | 'leased' | 'completed' | 'failed';
  assigned_worker_id: string | null;
  lease_expires_at: string | null;
  result?: any;
  error?: string | null;
  created_at: string;
  updated_at: string;
}

export class WorkerPool {
  constructor() {
    this.ensureSeeded();
  }

  private ensureSeeded() {
    const db = getDb();
    const count = (db.prepare('SELECT COUNT(*) as c FROM workers').get() as { c: number }).c;
    if (count === 0) {
      this.seedDefaults();
    }
  }

  private saveWorker(worker: WorkerRecord & { execution_mode?: string; token_hash?: string }) {
    getDb()
      .prepare('INSERT OR REPLACE INTO workers (worker_id, data_json, updated_at) VALUES (?, ?, ?)')
      .run(worker.worker_id, JSON.stringify(worker), worker.last_heartbeat);
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const seeds: Array<WorkerRecord & { execution_mode: string }> = [
      {
        worker_id: 'worker-cpu-01',
        name: 'CPU Worker Alpha (In-Process Pool)',
        region: 'local-in-process',
        cpu_cores: 4,
        memory_gb: 8,
        has_gpu: false,
        gpu_memory_gb: 0.0,
        status: WorkerStatus.IDLE,
        current_task_id: null,
        tasks_completed: 0,
        tasks_failed: 0,
        last_heartbeat: now,
        execution_mode: 'in_process_pool',
      },
      {
        worker_id: 'worker-cpu-02',
        name: 'CPU Worker Beta (In-Process Pool)',
        region: 'local-in-process',
        cpu_cores: 8,
        memory_gb: 16,
        has_gpu: false,
        gpu_memory_gb: 0.0,
        status: WorkerStatus.IDLE,
        current_task_id: null,
        tasks_completed: 0,
        tasks_failed: 0,
        last_heartbeat: now,
        execution_mode: 'in_process_pool',
      },
      {
        worker_id: 'worker-gpu-01',
        name: 'GPU Worker Orion (Simulated Profile)',
        region: 'simulated-gpu',
        cpu_cores: 8,
        memory_gb: 32,
        has_gpu: true,
        gpu_memory_gb: 24.0,
        status: WorkerStatus.IDLE,
        current_task_id: null,
        tasks_completed: 0,
        tasks_failed: 0,
        last_heartbeat: now,
        execution_mode: 'simulated_profile',
      },
    ];

    for (const w of seeds) {
      this.saveWorker(w);
    }
  }

  list(filters?: { only_idle?: boolean; require_gpu?: boolean }): WorkerRecord[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM workers')
      .all() as Array<{ data_json: string }>;
    let items = rows.map((r) => {
      const parsed = JSON.parse(r.data_json);
      delete parsed.token_hash;
      return parsed as WorkerRecord;
    });
    if (filters?.only_idle) {
      items = items.filter((w) => w.status === WorkerStatus.IDLE);
    }
    if (filters?.require_gpu) {
      items = items.filter((w) => w.has_gpu);
    }
    return items;
  }

  get(workerId: string): WorkerRecord | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return undefined;
    const parsed = JSON.parse(row.data_json);
    delete parsed.token_hash;
    return parsed as WorkerRecord;
  }

  heartbeat(workerId: string): WorkerRecord | null {
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return null;
    const worker = JSON.parse(row.data_json);
    worker.last_heartbeat = new Date().toISOString();
    if (worker.status === WorkerStatus.OFFLINE) {
      worker.status = WorkerStatus.IDLE;
    }
    this.saveWorker(worker);
    const clean = { ...worker };
    delete clean.token_hash;
    return clean;
  }

  allocate(taskId: string, requireGpu: boolean = false): WorkerRecord | null {
    const candidates = this.list({ only_idle: true, require_gpu: requireGpu });
    if (candidates.length === 0) {
      return null;
    }
    candidates.sort((a, b) => {
      if (b.gpu_memory_gb !== a.gpu_memory_gb) return b.gpu_memory_gb - a.gpu_memory_gb;
      if (b.memory_gb !== a.memory_gb) return b.memory_gb - a.memory_gb;
      return b.cpu_cores - a.cpu_cores;
    });

    const chosen = candidates[0];
    chosen.status = WorkerStatus.BUSY;
    chosen.current_task_id = taskId;
    chosen.last_heartbeat = new Date().toISOString();
    this.saveWorker(chosen);
    return chosen;
  }

  release(workerId: string, success: boolean = true): WorkerRecord | null {
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return null;
    const worker = JSON.parse(row.data_json);
    worker.status = WorkerStatus.IDLE;
    worker.current_task_id = null;
    if (success) {
      worker.tasks_completed = (worker.tasks_completed || 0) + 1;
    } else {
      worker.tasks_failed = (worker.tasks_failed || 0) + 1;
    }
    worker.last_heartbeat = new Date().toISOString();
    this.saveWorker(worker);
    const clean = { ...worker };
    delete clean.token_hash;
    return clean;
  }

  register(params: {
    name: string;
    region?: string;
    cpu_cores?: number;
    memory_gb?: number;
    has_gpu?: boolean;
    gpu_memory_gb?: number;
    execution_mode?: string;
  }): WorkerRecord & { worker_token?: string } {
    const wid = secureId('worker');
    const rawToken = `wkr_${crypto.randomBytes(20).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const worker: WorkerRecord & { execution_mode: string; token_hash: string } = {
      worker_id: wid,
      name: params.name,
      region: params.region || 'remote',
      cpu_cores: params.cpu_cores || 4,
      memory_gb: params.memory_gb || 8.0,
      has_gpu: params.has_gpu || false,
      gpu_memory_gb: params.gpu_memory_gb || 0.0,
      status: WorkerStatus.IDLE,
      current_task_id: null,
      tasks_completed: 0,
      tasks_failed: 0,
      last_heartbeat: new Date().toISOString(),
      execution_mode: params.execution_mode || 'remote_http_lease',
      token_hash: tokenHash,
    };
    this.saveWorker(worker);
    getAuditLog().record('worker-pool', 'WORKER_REGISTERED', wid, `Registered worker '${worker.name}' (${worker.region})`);
    const clean = { ...worker } as any;
    delete clean.token_hash;
    clean.worker_token = rawToken;
    return clean;
  }

  resourceSummary() {
    const workers = this.list();
    return {
      total_workers: workers.length,
      idle: workers.filter((w) => w.status === WorkerStatus.IDLE).length,
      busy: workers.filter((w) => w.status === WorkerStatus.BUSY).length,
      offline: workers.filter((w) => w.status === WorkerStatus.OFFLINE).length,
      gpu_workers: workers.filter((w) => w.has_gpu).length,
      total_cpu_cores: workers.reduce((sum, w) => sum + w.cpu_cores, 0),
      total_memory_gb: workers.reduce((sum, w) => sum + w.memory_gb, 0),
      tasks_completed: workers.reduce((sum, w) => sum + w.tasks_completed, 0),
      tasks_failed: workers.reduce((sum, w) => sum + w.tasks_failed, 0),
    };
  }
}

export class DistributedScheduler {
  private executions = new Map<string, ExecutionRecord>();
  public pool: WorkerPool;

  constructor() {
    this.pool = getWorkerPool();
  }

  listExecutions(): ExecutionRecord[] {
    return Array.from(this.executions.values());
  }

  // Persistent Remote Worker Queue + Lease Protocol (Phase 14)
  enqueueRemoteJob(params: {
    task_id: string;
    job_type: string;
    payload: Record<string, any>;
    require_gpu?: boolean;
  }): RemoteJobRecord {
    const now = new Date().toISOString();
    const job: RemoteJobRecord = {
      job_id: secureId('job'),
      task_id: params.task_id,
      job_type: params.job_type,
      payload: params.payload,
      require_gpu: Boolean(params.require_gpu),
      status: 'queued',
      assigned_worker_id: null,
      lease_expires_at: null,
      created_at: now,
      updated_at: now,
    };
    getDb()
      .prepare('INSERT INTO worker_jobs (job_id, status, data_json, updated_at) VALUES (?, ?, ?, ?)')
      .run(job.job_id, job.status, JSON.stringify(job), now);
    return job;
  }

  reclaimExpiredLeases(): number {
    const nowIso = new Date().toISOString();
    const rows = getDb()
      .prepare("SELECT data_json FROM worker_jobs WHERE status = 'leased'")
      .all() as Array<{ data_json: string }>;
    let reclaimed = 0;
    for (const r of rows) {
      const job = JSON.parse(r.data_json) as RemoteJobRecord;
      if (job.lease_expires_at && job.lease_expires_at < nowIso) {
        if (job.assigned_worker_id) {
          this.pool.release(job.assigned_worker_id, false);
        }
        job.status = 'queued';
        job.assigned_worker_id = null;
        job.lease_expires_at = null;
        job.updated_at = nowIso;
        getDb()
          .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
          .run(job.status, JSON.stringify(job), nowIso, job.job_id);
        reclaimed += 1;
      }
    }
    return reclaimed;
  }

  leaseNextJob(workerId: string, leaseSeconds: number = 120): RemoteJobRecord | null {
    this.reclaimExpiredLeases();
    const worker = this.pool.get(workerId);
    if (!worker) return null;

    const rows = getDb()
      .prepare("SELECT data_json FROM worker_jobs WHERE status = 'queued' ORDER BY updated_at ASC")
      .all() as Array<{ data_json: string }>;

    for (const r of rows) {
      const job = JSON.parse(r.data_json) as RemoteJobRecord;
      if (job.require_gpu && !worker.has_gpu) continue;
      const now = Date.now();
      job.status = 'leased';
      job.assigned_worker_id = workerId;
      job.lease_expires_at = new Date(now + leaseSeconds * 1000).toISOString();
      job.updated_at = new Date(now).toISOString();
      getDb()
        .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
        .run(job.status, JSON.stringify(job), job.updated_at, job.job_id);
      this.pool.allocate(job.task_id, job.require_gpu);
      return job;
    }
    return null;
  }

  completeLeasedJob(
    workerId: string,
    jobId: string,
    outcome: { success: boolean; result?: any; error?: string }
  ): RemoteJobRecord | null {
    const row = getDb()
      .prepare('SELECT data_json FROM worker_jobs WHERE job_id = ?')
      .get(jobId) as { data_json: string } | undefined;
    if (!row) return null;
    const job = JSON.parse(row.data_json) as RemoteJobRecord;
    if (job.assigned_worker_id !== workerId) {
      throw new Error('Job is not leased by this worker');
    }
    job.status = outcome.success ? 'completed' : 'failed';
    job.result = outcome.result ?? null;
    job.error = outcome.error ?? null;
    job.updated_at = new Date().toISOString();
    getDb()
      .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
      .run(job.status, JSON.stringify(job), job.updated_at, job.job_id);
    this.pool.release(workerId, outcome.success);
    return job;
  }

  listJobs(): RemoteJobRecord[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM worker_jobs ORDER BY updated_at DESC')
      .all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as RemoteJobRecord);
  }

  async submit<T>(
    taskId: string,
    work: () => Promise<T>,
    requireGpu: boolean = false,
    maxAttempts: number = 2
  ): Promise<ExecutionRecord> {
    const execId = secureId('exec');
    const record: ExecutionRecord = {
      execution_id: execId,
      task_id: taskId,
      worker_id: null,
      status: 'queued',
      attempts: 0,
      max_attempts: maxAttempts,
      started_at: null,
      completed_at: null,
    };
    this.executions.set(execId, record);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      record.attempts = attempt;
      let worker = this.pool.allocate(taskId, requireGpu);
      if (!worker) {
        await new Promise((r) => setTimeout(r, 40));
        worker = this.pool.allocate(taskId, false);
      }

      if (!worker) {
        record.status = 'failed';
        record.error = 'No available workers';
        record.completed_at = new Date().toISOString();
        return record;
      }

      record.worker_id = worker.worker_id;
      record.status = 'running';
      record.started_at = new Date().toISOString();

      try {
        const result = await work();
        record.result = result;
        record.status = attempt === 1 ? 'completed' : 'recovered';
        record.completed_at = new Date().toISOString();
        this.pool.release(worker.worker_id, true);
        return record;
      } catch (err: any) {
        this.pool.release(worker.worker_id, false);
        record.error = err.message || String(err);
        if (attempt < maxAttempts) {
          record.status = 'queued';
          await new Promise((r) => setTimeout(r, 20));
        } else {
          record.status = 'failed';
          record.completed_at = new Date().toISOString();
        }
      }
    }

    return record;
  }
}

let workerPoolInstance: WorkerPool | null = null;
let schedulerInstance: DistributedScheduler | null = null;

export function getWorkerPool(): WorkerPool {
  if (!workerPoolInstance) {
    workerPoolInstance = new WorkerPool();
  }
  return workerPoolInstance;
}

export function getScheduler(): DistributedScheduler {
  if (!schedulerInstance) {
    schedulerInstance = new DistributedScheduler();
  }
  return schedulerInstance;
}

export function resetDistributedForTests(): void {
  workerPoolInstance = null;
  schedulerInstance = null;
}
