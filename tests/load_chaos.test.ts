import request from 'supertest';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetDbForTests } from '../src/storage.js';
import { getScheduler, getWorkerPool, resetDistributedForTests } from '../src/distributed.js';
import { resetEventBusForTests } from '../src/events.js';

describe('Track 4 Chaos & Load Resilience', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv };
    process.env.IUIN_DB_PATH = ':memory:';
    process.env.MOCK_MODE = 'true';
    process.env.REQUIRE_API_KEY = 'false';
    process.env.NODE_ENV = 'test';
    resetDbForTests();
    resetDistributedForTests();
    resetEventBusForTests();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    resetDbForTests();
    resetDistributedForTests();
    resetEventBusForTests();
  });

  it('survives 30+ concurrent mixed API/NLI/WASM requests with zero 5xx errors', async () => {
    const app = createApp();
    const tinyAddWasm = Buffer.from('AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=', 'base64').toString('base64');

    const calls = Array.from({ length: 30 }, (_, i) => {
      if (i % 3 === 0) return request(app).get('/metrics');
      if (i % 3 === 1) {
        return request(app).post('/v1/verification/nli').send({
          claim_text: `Load claim ${i} checks edge power draw`,
          evidence_text: `Load claim ${i} checks edge power draw inside verified envelope`,
        });
      }
      return request(app).post('/v1/sandbox/wasm').send({
        wasm_base64: tinyAddWasm,
        export_fn: 'add',
        args: [i, 5],
      });
    });

    const responses = await Promise.all(calls);
    for (const r of responses) {
      expect(r.status).toBeLessThan(500);
    }
  });

  it('recovers cleanly when Postgres, Redis, Neo4j, S3, and OTLP endpoints are unreachable', async () => {
    process.env.DATABASE_URL = 'postgresql://iuin:bad@127.0.0.1:59981/iuin';
    process.env.REDIS_URL = 'redis://127.0.0.1:59982';
    process.env.NEO4J_URI = 'bolt://127.0.0.1:59983';
    process.env.S3_BUCKET = 'unreachable-bucket';
    process.env.S3_ACCESS_KEY_ID = 'key';
    process.env.S3_SECRET_ACCESS_KEY = 'secret';
    process.env.S3_ENDPOINT = 'http://127.0.0.1:59984';
    process.env.S3_FORCE_PATH_STYLE = 'true';
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:59985';

    const app = createApp();

    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');

    const cluster = await request(app).get('/v1/cluster/status');
    expect(cluster.status).toBe(200);
    expect(cluster.body.external_backends.length).toBe(3);

    const art = await request(app).post('/v1/artifacts').send({
      filename: 'resilient.txt',
      content_base64: Buffer.from('fallback payload').toString('base64'),
    });
    expect(art.status).toBe(201);
    expect(art.body.storage_backend).toBe('local');

    const neo = await request(app).post('/v1/knowledge/neo4j/sync');
    expect(neo.status).toBe(200);
    expect(neo.body.mode).toBe('local_snapshot_fallback');

    const flush = await request(app).post('/v1/otel/flush');
    expect(flush.status).toBe(200);
  });

  it('routes repeatedly failing jobs into DLQ and allows operator requeue', async () => {
    const app = createApp();
    const worker = getWorkerPool().register({ name: 'chaos-node', cpu_cores: 2, memory_gb: 4 });
    const job = getScheduler().enqueueRemoteJob({
      task_id: 'chaos-dlq-task',
      job_type: 'chaos_step',
      payload: { idx: 1 },
      max_attempts: 1,
    });
    const leased = await getScheduler().leaseNextJobAsync(worker.worker_id, 60);
    expect(leased?.job_id).toBe(job.job_id);
    getScheduler().completeLeasedJob(worker.worker_id, job.job_id, {
      success: false,
      error: 'Chaos fault injection',
    });

    const dlqList = await request(app).get('/v1/workers/dlq');
    expect(dlqList.status).toBe(200);
    const entry = dlqList.body.find((d: any) => d.job_id === job.job_id);
    expect(entry).toBeDefined();

    const requeue = await request(app).post(`/v1/workers/dlq/${entry.dlq_id}/requeue`);
    expect(requeue.status).toBe(200);
    expect(requeue.body.requeued).toBe(true);
  });
});
