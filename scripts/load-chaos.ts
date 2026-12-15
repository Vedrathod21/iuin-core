import http from 'http';
import assert from 'assert';
import { createApp } from '../src/app.js';
import { getScheduler, getWorkerPool } from '../src/distributed.js';
import { resetDbForTests } from '../src/storage.js';

async function main() {
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.MOCK_MODE = 'true';
  process.env.REQUIRE_API_KEY = 'false';
  // Deliberately point external backends at closed ports to simulate multi-service outage chaos
  process.env.NEO4J_URI = 'bolt://127.0.0.1:59991';
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:59992';
  process.env.S3_BUCKET = 'chaos-bucket';
  process.env.S3_ACCESS_KEY_ID = 'chaos-key';
  process.env.S3_SECRET_ACCESS_KEY = 'chaos-secret';
  process.env.S3_ENDPOINT = 'http://127.0.0.1:59993';
  process.env.S3_FORCE_PATH_STYLE = 'true';

  resetDbForTests();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    console.log(`[chaos] Running load + chaos verification against ${baseUrl}`);

    // 1. Concurrent load burst (40 parallel requests across API + NLI + metrics)
    const start = Date.now();
    const burst = Array.from({ length: 40 }, async (_, idx) => {
      const url =
        idx % 4 === 0
          ? `${baseUrl}/metrics`
          : idx % 4 === 1
            ? `${baseUrl}/ready`
            : idx % 4 === 2
              ? `${baseUrl}/v1/knowledge/semantic?q=telemetry`
              : `${baseUrl}/v1/verification/nli`;
      const resp =
        idx % 4 === 3
          ? await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                claim_text: `Sensor node ${idx} uses low power`,
                evidence_text: `Telemetry confirmed sensor node ${idx} operates in low power mode`,
              }),
            })
          : await fetch(url);
      assert.strictEqual(resp.status < 500, true, `Unexpected 5xx on ${url}: ${resp.status}`);
      return resp.status;
    });
    const statuses = await Promise.all(burst);
    const elapsedMs = Date.now() - start;
    assert.strictEqual(statuses.every((s) => s === 200), true);
    console.log(`[chaos] 40 concurrent requests succeeded in ${elapsedMs}ms`);

    // 2. Worker lease expiration + DLQ chaos recovery
    const worker = getWorkerPool().register({ name: 'chaos-worker-1', cpu_cores: 2, memory_gb: 4 });
    const job = getScheduler().enqueueRemoteJob({
      task_id: 'chaos-task-1',
      job_type: 'chaos_unit',
      payload: { step: 1 },
      max_attempts: 1,
    });
    const leased = await getScheduler().leaseNextJobAsync(worker.worker_id, 60);
    assert.ok(leased && leased.job_id === job.job_id);
    getScheduler().completeLeasedJob(worker.worker_id, job.job_id, {
      success: false,
      error: 'Simulated worker OOM kill',
    });
    const dlq = getScheduler().listDlq();
    assert.ok(dlq.some((d) => d.job_id === job.job_id), 'Failed job must move to DLQ');

    // 3. Outage graceful degradation (Neo4j/S3/OTLP down -> fallback without 5xx)
    const neoResp = await fetch(`${baseUrl}/v1/knowledge/neo4j/sync`, { method: 'POST' });
    assert.strictEqual(neoResp.status, 200);
    const neoBody = (await neoResp.json()) as { mode: string };
    assert.strictEqual(neoBody.mode, 'local_snapshot_fallback');

    const artResp = await fetch(`${baseUrl}/v1/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'chaos.txt',
        content_base64: Buffer.from('chaos fallback test').toString('base64'),
      }),
    });
    assert.strictEqual(artResp.status, 201);
    const artBody = (await artResp.json()) as { storage_backend: string };
    assert.strictEqual(artBody.storage_backend, 'local');

    const otelFlush = await fetch(`${baseUrl}/v1/otel/flush`, { method: 'POST' });
    assert.strictEqual(otelFlush.status, 200);

    console.log('[chaos] All load and chaos resilience assertions passed.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error('[chaos] FAILED:', err);
  process.exit(1);
});
