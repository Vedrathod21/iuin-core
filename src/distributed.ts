import crypto from 'crypto';
import { WorkerRecord, WorkerStatus, ExecutionRecord, NodeType } from './types.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId, hashSecretWithSalt, verifySaltedSecret } from './security.js';
import { getAuditLog, getNodeRegistry } from './registry.js';
import { getEventBus } from './events.js';

export interface RemoteJobRecord {
  job_id: string;
  task_id: string;
  tenant_id?: string;
  job_type: string;
  payload: Record<string, any>;
  require_gpu: boolean;
  status: 'queued' | 'leased' | 'completed' | 'failed' | 'dead_lettered';
  assigned_worker_id: string | null;
  lease_expires_at: string | null;
  attempts: number;
  max_attempts: number;
  last_error?: string | null;
  dlq_id?: string | null;
  result?: any;
  error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DlqEntry {
  dlq_id: string;
  job_id: string;
  task_id: string;
  tenant_id: string;
  reason: string;
  attempts: number;
  payload: RemoteJobRecord;
  failed_at: string;
}

type RedisEnqueueHook = (job: RemoteJobRecord) => Promise<void>;
type RedisDlqHook = (entry: DlqEntry) => Promise<void>;

let redisEnqueueHook: RedisEnqueueHook | null = null;
let redisDlqHook: RedisDlqHook | null = null;

export function registerRedisQueueHooks(hooks: {
  onEnqueue?: RedisEnqueueHook | null;
  onDlq?: RedisDlqHook | null;
}): void {
  if (hooks.onEnqueue !== undefined) redisEnqueueHook = hooks.onEnqueue;
  if (hooks.onDlq !== undefined) redisDlqHook = hooks.onDlq;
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

  hasRegisteredToken(workerId: string): boolean {
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return false;
    const parsed = JSON.parse(row.data_json);
    return Boolean(parsed.token_hash);
  }

  verifyWorkerToken(workerId: string, rawToken: string): boolean {
    if (!rawToken) return false;
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return false;
    const parsed = JSON.parse(row.data_json);
    if (!parsed.token_hash) return false;
    return verifySaltedSecret(rawToken, parsed.token_hash);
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

  markWorkerBusy(workerId: string, taskId: string): void {
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return;
    const worker = JSON.parse(row.data_json);
    worker.status = WorkerStatus.BUSY;
    worker.current_task_id = taskId;
    worker.last_heartbeat = new Date().toISOString();
    this.saveWorker(worker);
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
    this.markWorkerBusy(chosen.worker_id, taskId);
    chosen.status = WorkerStatus.BUSY;
    chosen.current_task_id = taskId;
    chosen.last_heartbeat = new Date().toISOString();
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

  getWorkerTenantId(workerId: string): string {
    const row = getDb()
      .prepare('SELECT data_json FROM workers WHERE worker_id = ?')
      .get(workerId) as { data_json: string } | undefined;
    if (!row) return 'default';
    try {
      const parsed = JSON.parse(row.data_json);
      return typeof parsed.tenant_id === 'string' && parsed.tenant_id ? parsed.tenant_id : 'default';
    } catch {
      return 'default';
    }
  }

  register(params: {
    name: string;
    region?: string;
    cpu_cores?: number;
    memory_gb?: number;
    has_gpu?: boolean;
    gpu_memory_gb?: number;
    execution_mode?: string;
    tenant_id?: string;
  }): WorkerRecord & { worker_token?: string } {
    const wid = secureId('worker');
    const rawToken = `wkr_${crypto.randomBytes(20).toString('hex')}`;
    const tokenHash = hashSecretWithSalt(rawToken);
    const tenantId = params.tenant_id || 'default';

    const worker: WorkerRecord & { execution_mode: string; token_hash: string; tenant_id: string } = {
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
      tenant_id: tenantId,
    };
    this.saveWorker(worker);
    const reg = getNodeRegistry();
    reg.ensureNode({
      node_id: wid,
      name: worker.name,
      node_type: NodeType.COMPUTE,
      owner_id: 'worker-pool',
      description: `${worker.cpu_cores} CPU cores, ${worker.memory_gb}GB RAM (${worker.region})`,
      capabilities: worker.has_gpu ? ['distributed_compute', 'gpu_compute', 'worker_lease'] : ['distributed_compute', 'worker_lease'],
      endpoints: { lease: `/v1/workers/${wid}/lease`, heartbeat: `/v1/workers/${wid}/heartbeat` },
      metadata: { department: 'Production & Project Management Department', region: worker.region, has_gpu: worker.has_gpu },
    });
    reg.connect('compute-pool-001', wid, 'schedules_worker');
    reg.connect(wid, 'final-outcome-001', 'returns_compute_result');
    getAuditLog().record('worker-pool', 'WORKER_REGISTERED', wid, `Registered worker '${worker.name}' (${worker.region})`, 'public', tenantId);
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
  public pool: WorkerPool;

  constructor() {
    this.pool = getWorkerPool();
  }

  private saveExecution(record: ExecutionRecord) {
    getDb()
      .prepare('INSERT OR REPLACE INTO worker_executions (execution_id, task_id, data_json, updated_at) VALUES (?, ?, ?, ?)')
      .run(record.execution_id, record.task_id, JSON.stringify(record), new Date().toISOString());
    if (isPostgresActive()) {
      getPostgresAdapter()
        .upsertExecution(record)
        .catch(() => {
          // ignore transient mirror failure
        });
    }
  }

  listExecutions(): ExecutionRecord[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM worker_executions ORDER BY updated_at DESC LIMIT 200')
      .all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as ExecutionRecord);
  }

  // Persistent Remote Worker Queue + Atomic Lease Protocol + DLQ (Phase 8 / Phase 14.2)
  enqueueRemoteJob(params: {
    task_id: string;
    job_type: string;
    payload: Record<string, any>;
    require_gpu?: boolean;
    max_attempts?: number;
    tenant_id?: string;
  }): RemoteJobRecord {
    const now = new Date().toISOString();
    const tenantId = params.tenant_id || 'default';
    const job: RemoteJobRecord = {
      job_id: secureId('job'),
      task_id: params.task_id,
      tenant_id: tenantId,
      job_type: params.job_type,
      payload: params.payload,
      require_gpu: Boolean(params.require_gpu),
      status: 'queued',
      assigned_worker_id: null,
      lease_expires_at: null,
      attempts: 0,
      max_attempts: Math.max(1, Math.min(10, params.max_attempts ?? 3)),
      last_error: null,
      dlq_id: null,
      created_at: now,
      updated_at: now,
    };
    getDb()
      .prepare('INSERT INTO worker_jobs (job_id, status, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?)')
      .run(job.job_id, job.status, JSON.stringify(job), now, tenantId);
    if (isPostgresActive()) {
      getPostgresAdapter()
        .upsertWorkerJob(job, tenantId)
        .catch(() => {});
    }
    if (redisEnqueueHook) {
      redisEnqueueHook(job).catch(() => {});
    }
    return job;
  }

  private moveToDlq(job: RemoteJobRecord, reason: string): DlqEntry {
    const now = new Date().toISOString();
    const dlqId = secureId('dlq');
    const tenantId = job.tenant_id || 'default';
    job.status = 'dead_lettered';
    job.dlq_id = dlqId;
    job.last_error = reason;
    job.error = reason;
    job.assigned_worker_id = null;
    job.lease_expires_at = null;
    job.updated_at = now;

    getDb()
      .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
      .run(job.status, JSON.stringify(job), now, job.job_id);

    const entry: DlqEntry = {
      dlq_id: dlqId,
      job_id: job.job_id,
      task_id: job.task_id,
      tenant_id: tenantId,
      reason,
      attempts: job.attempts,
      payload: job,
      failed_at: now,
    };

    getDb()
      .prepare(
        'INSERT INTO worker_dlq (dlq_id, job_id, task_id, tenant_id, reason, attempts, payload_json, failed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(dlqId, job.job_id, job.task_id, tenantId, reason, job.attempts, JSON.stringify(job), now);

    if (isPostgresActive()) {
      getPostgresAdapter().upsertWorkerJob(job, tenantId).catch(() => {});
      getPostgresAdapter().insertDlqEntry(entry).catch(() => {});
    }
    if (redisDlqHook) {
      redisDlqHook(entry).catch(() => {});
    }

    getAuditLog().record('worker-scheduler', 'WORKER_JOB_DLQ', job.job_id, `Moved to DLQ (${dlqId}): ${reason}`, 'public', tenantId);
    getEventBus().publish('worker.job_dlq', 'worker-scheduler', job.job_id, `Job ${job.job_id} moved to DLQ after ${job.attempts} attempt(s): ${reason}`);
    return entry;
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
        job.attempts = (job.attempts || 0) + 1;
        const maxAttempts = job.max_attempts || 3;
        if (job.attempts >= maxAttempts) {
          this.moveToDlq(job, 'Lease expired repeatedly');
        } else {
          job.status = 'queued';
          job.assigned_worker_id = null;
          job.lease_expires_at = null;
          job.last_error = 'Lease expired; requeued';
          job.updated_at = nowIso;
          getDb()
            .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
            .run(job.status, JSON.stringify(job), nowIso, job.job_id);
        }
        reclaimed += 1;
      }
    }
    return reclaimed;
  }

  leaseNextJob(workerId: string, leaseSeconds: number = 120): RemoteJobRecord | null {
    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      this.reclaimExpiredLeases();
      const worker = this.pool.get(workerId);
      if (!worker) {
        db.exec('COMMIT;');
        return null;
      }

      const rows = db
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

        const upd = db
          .prepare("UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ? AND status = 'queued'")
          .run(job.status, JSON.stringify(job), job.updated_at, job.job_id);

        if (upd.changes > 0) {
          this.pool.markWorkerBusy(workerId, job.task_id);
          db.exec('COMMIT;');
          if (isPostgresActive()) {
            getPostgresAdapter()
              .upsertWorkerJob(job, job.tenant_id || 'default')
              .catch(() => {});
          }
          return job;
        }
      }
      db.exec('COMMIT;');
      return null;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  async leaseNextJobAsync(workerId: string, leaseSeconds: number = 120): Promise<RemoteJobRecord | null> {
    if (isPostgresActive()) {
      const worker = this.pool.get(workerId);
      if (!worker) return null;
      try {
        const pgJob = await getPostgresAdapter().leaseNextJobAtomic(workerId, worker.has_gpu, leaseSeconds);
        if (pgJob) {
          this.pool.markWorkerBusy(workerId, pgJob.task_id);
          getDb()
            .prepare('INSERT OR REPLACE INTO worker_jobs (job_id, status, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?)')
            .run(pgJob.job_id, pgJob.status, JSON.stringify(pgJob), pgJob.updated_at, pgJob.tenant_id || 'default');
          return pgJob;
        }
      } catch {
        // fall back cleanly to atomic SQLite transaction
      }
    }
    return this.leaseNextJob(workerId, leaseSeconds);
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

    this.pool.release(workerId, outcome.success);

    if (outcome.success) {
      job.status = 'completed';
      job.result = outcome.result ?? null;
      job.error = null;
      job.updated_at = new Date().toISOString();
      getDb()
        .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
        .run(job.status, JSON.stringify(job), job.updated_at, job.job_id);
      if (isPostgresActive()) {
        getPostgresAdapter().upsertWorkerJob(job, job.tenant_id || 'default').catch(() => {});
      }
      return job;
    }

    job.attempts = (job.attempts || 0) + 1;
    const maxAttempts = job.max_attempts || 3;
    const reason = outcome.error || 'Worker reported job failure';
    job.last_error = reason;

    if (job.attempts >= maxAttempts) {
      this.moveToDlq(job, reason);
      return job;
    }

    // Re-queue for retry
    job.status = 'queued';
    job.assigned_worker_id = null;
    job.lease_expires_at = null;
    job.error = reason;
    job.updated_at = new Date().toISOString();
    getDb()
      .prepare('UPDATE worker_jobs SET status = ?, data_json = ?, updated_at = ? WHERE job_id = ?')
      .run(job.status, JSON.stringify(job), job.updated_at, job.job_id);
    if (isPostgresActive()) {
      getPostgresAdapter().upsertWorkerJob(job, job.tenant_id || 'default').catch(() => {});
    }
    if (redisEnqueueHook) {
      redisEnqueueHook(job).catch(() => {});
    }
    return job;
  }

  listJobs(tenantId?: string): RemoteJobRecord[] {
    const rows = tenantId
      ? (getDb()
          .prepare('SELECT data_json FROM worker_jobs WHERE tenant_id = ? ORDER BY updated_at DESC')
          .all(tenantId) as Array<{ data_json: string }>)
      : (getDb()
          .prepare('SELECT data_json FROM worker_jobs ORDER BY updated_at DESC')
          .all() as Array<{ data_json: string }>);
    return rows.map((r) => JSON.parse(r.data_json) as RemoteJobRecord);
  }

  listDlq(tenantId?: string): DlqEntry[] {
    const rows = tenantId
      ? (getDb()
          .prepare('SELECT dlq_id, job_id, task_id, tenant_id, reason, attempts, payload_json, failed_at FROM worker_dlq WHERE tenant_id = ? ORDER BY failed_at DESC')
          .all(tenantId) as any[])
      : (getDb()
          .prepare('SELECT dlq_id, job_id, task_id, tenant_id, reason, attempts, payload_json, failed_at FROM worker_dlq ORDER BY failed_at DESC')
          .all() as any[]);
    return rows.map((r) => ({
      dlq_id: r.dlq_id,
      job_id: r.job_id,
      task_id: r.task_id,
      tenant_id: r.tenant_id || 'default',
      reason: r.reason,
      attempts: r.attempts,
      payload: JSON.parse(r.payload_json) as RemoteJobRecord,
      failed_at: r.failed_at,
    }));
  }

  requeueDlq(dlqId: string, tenantId?: string): RemoteJobRecord | null {
    const row = tenantId
      ? (getDb()
          .prepare('SELECT * FROM worker_dlq WHERE dlq_id = ? AND tenant_id = ?')
          .get(dlqId, tenantId) as any)
      : (getDb().prepare('SELECT * FROM worker_dlq WHERE dlq_id = ?').get(dlqId) as any);
    if (!row) return null;

    const job = JSON.parse(row.payload_json) as RemoteJobRecord;
    const now = new Date().toISOString();
    job.status = 'queued';
    job.attempts = 0;
    job.dlq_id = null;
    job.assigned_worker_id = null;
    job.lease_expires_at = null;
    job.error = null;
    job.updated_at = now;

    getDb()
      .prepare('INSERT OR REPLACE INTO worker_jobs (job_id, status, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?)')
      .run(job.job_id, job.status, JSON.stringify(job), now, job.tenant_id || 'default');
    getDb().prepare('DELETE FROM worker_dlq WHERE dlq_id = ?').run(dlqId);

    if (isPostgresActive()) {
      getPostgresAdapter().upsertWorkerJob(job, job.tenant_id || 'default').catch(() => {});
    }
    if (redisEnqueueHook) {
      redisEnqueueHook(job).catch(() => {});
    }
    getAuditLog().record('worker-scheduler', 'WORKER_DLQ_REQUEUED', job.job_id, `Requeued from DLQ ${dlqId}`, 'public', job.tenant_id || 'default');
    return job;
  }

  purgeDlq(dlqId: string, tenantId?: string): boolean {
    const res = tenantId
      ? getDb().prepare('DELETE FROM worker_dlq WHERE dlq_id = ? AND tenant_id = ?').run(dlqId, tenantId)
      : getDb().prepare('DELETE FROM worker_dlq WHERE dlq_id = ?').run(dlqId);
    return res.changes > 0;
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
    this.saveExecution(record);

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
        this.saveExecution(record);
        return record;
      }

      record.worker_id = worker.worker_id;
      record.status = 'running';
      record.started_at = new Date().toISOString();
      this.saveExecution(record);

      try {
        const result = await work();
        record.result = result;
        record.status = attempt === 1 ? 'completed' : 'recovered';
        record.completed_at = new Date().toISOString();
        this.pool.release(worker.worker_id, true);
        this.saveExecution(record);
        return record;
      } catch (err: any) {
        this.pool.release(worker.worker_id, false);
        record.error = err.message || String(err);
        if (attempt < maxAttempts) {
          record.status = 'queued';
          this.saveExecution(record);
          await new Promise((r) => setTimeout(r, 20));
        } else {
          record.status = 'failed';
          record.completed_at = new Date().toISOString();
          this.saveExecution(record);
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
