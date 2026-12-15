import 'dotenv/config';
import { initDb } from './src/storage.js';
import { getPostgresAdapter } from './src/postgresStorage.js';
import { getRedisQueueBridge, RemoteWorkerRunner } from './src/workerRuntime.js';

async function main() {
  const controlUrl = process.env.IUIN_CONTROL_URL?.trim();
  const mode = controlUrl ? 'http' : 'embedded';

  if (mode === 'embedded') {
    initDb();
    await getPostgresAdapter().init().catch(() => false);
    await getRedisQueueBridge().init().catch(() => false);
  }

  const runner = new RemoteWorkerRunner({
    mode,
    controlUrl,
    workerId: process.env.WORKER_ID?.trim() || undefined,
    workerToken: process.env.WORKER_TOKEN?.trim() || undefined,
    name: process.env.WORKER_NAME?.trim() || `IUIN Remote Worker (${process.pid})`,
    region: process.env.WORKER_REGION?.trim() || 'remote-worker',
    hasGpu: process.env.WORKER_HAS_GPU === 'true',
    pollIntervalMs: parseInt(process.env.WORKER_POLL_MS || '1500', 10) || 1500,
    leaseSeconds: parseInt(process.env.WORKER_LEASE_SECONDS || '120', 10) || 120,
  });

  await runner.start();
  console.log(`[IUIN Worker] Started in ${mode} mode (worker_id=${runner.getWorkerId()})`);

  const shutdown = async () => {
    runner.stop();
    await getRedisQueueBridge().close();
    await getPostgresAdapter().close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[IUIN Worker] Fatal error:', err?.message || err);
  process.exit(1);
});
