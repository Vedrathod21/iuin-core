import { WorkerRecord, WorkerStatus, ExecutionRecord } from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 10)}`;
}

export class WorkerPool {
  private workers = new Map<string, WorkerRecord>();

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults() {
    const seeds: WorkerRecord[] = [
      {
        worker_id: 'worker-cpu-01',
        name: 'CPU Worker Alpha',
        region: 'local',
        cpu_cores: 4,
        memory_gb: 8,
        has_gpu: false,
        gpu_memory_gb: 0.0,
        status: WorkerStatus.IDLE,
        current_task_id: null,
        tasks_completed: 0,
        tasks_failed: 0,
        last_heartbeat: new Date().toISOString(),
      },
      {
        worker_id: 'worker-cpu-02',
        name: 'CPU Worker Beta',
        region: 'local',
        cpu_cores: 8,
        memory_gb: 16,
        has_gpu: false,
        gpu_memory_gb: 0.0,
        status: WorkerStatus.IDLE,
        current_task_id: null,
        tasks_completed: 0,
        tasks_failed: 0,
        last_heartbeat: new Date().toISOString(),
      },
      {
        worker_id: 'worker-gpu-01',
        name: 'GPU Worker Orion',
        region: 'cloud-sim',
        cpu_cores: 8,
        memory_gb: 32,
        has_gpu: true,
        gpu_memory_gb: 24.0,
        status: WorkerStatus.IDLE,
        current_task_id: null,
        tasks_completed: 0,
        tasks_failed: 0,
        last_heartbeat: new Date().toISOString(),
      },
    ];

    for (const w of seeds) {
      this.workers.set(w.worker_id, w);
    }
  }

  list(filters?: { only_idle?: boolean; require_gpu?: boolean }): WorkerRecord[] {
    let items = Array.from(this.workers.values());
    if (filters?.only_idle) {
      items = items.filter((w) => w.status === WorkerStatus.IDLE);
    }
    if (filters?.require_gpu) {
      items = items.filter((w) => w.has_gpu);
    }
    return items;
  }

  get(workerId: string): WorkerRecord | undefined {
    return this.workers.get(workerId);
  }

  allocate(taskId: string, requireGpu: boolean = false): WorkerRecord | null {
    const candidates = this.list({ only_idle: true, require_gpu: requireGpu });
    if (candidates.length === 0) {
      return null;
    }
    // Pick highest memory worker
    candidates.sort((a, b) => {
      if (b.gpu_memory_gb !== a.gpu_memory_gb) return b.gpu_memory_gb - a.gpu_memory_gb;
      if (b.memory_gb !== a.memory_gb) return b.memory_gb - a.memory_gb;
      return b.cpu_cores - a.cpu_cores;
    });

    const chosen = candidates[0];
    chosen.status = WorkerStatus.BUSY;
    chosen.current_task_id = taskId;
    chosen.last_heartbeat = new Date().toISOString();
    return chosen;
  }

  release(workerId: string, success: boolean = true): WorkerRecord | null {
    const worker = this.workers.get(workerId);
    if (!worker) return null;
    worker.status = WorkerStatus.IDLE;
    worker.current_task_id = null;
    if (success) {
      worker.tasks_completed += 1;
    } else {
      worker.tasks_failed += 1;
    }
    worker.last_heartbeat = new Date().toISOString();
    return worker;
  }

  register(params: {
    name: string;
    region?: string;
    cpu_cores?: number;
    memory_gb?: number;
    has_gpu?: boolean;
    gpu_memory_gb?: number;
  }): WorkerRecord {
    const wid = generateId('worker');
    const worker: WorkerRecord = {
      worker_id: wid,
      name: params.name,
      region: params.region || 'local',
      cpu_cores: params.cpu_cores || 4,
      memory_gb: params.memory_gb || 8.0,
      has_gpu: params.has_gpu || false,
      gpu_memory_gb: params.gpu_memory_gb || 0.0,
      status: WorkerStatus.IDLE,
      current_task_id: null,
      tasks_completed: 0,
      tasks_failed: 0,
      last_heartbeat: new Date().toISOString(),
    };
    this.workers.set(wid, worker);
    return worker;
  }

  resourceSummary() {
    const workers = Array.from(this.workers.values());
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

  async submit<T>(
    taskId: string,
    work: () => Promise<T>,
    requireGpu: boolean = false,
    maxAttempts: number = 2
  ): Promise<ExecutionRecord> {
    const execId = generateId('exec');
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
