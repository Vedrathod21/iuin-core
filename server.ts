import { createApp } from './src/app.js';
import { getPostgresAdapter } from './src/postgresStorage.js';
import { getEventBus } from './src/events.js';
import { getRedisQueueBridge } from './src/workerRuntime.js';
import { getNeo4jSync } from './src/neo4j.js';
import { syncAllPlatformNodesAndConnections } from './src/nodeMesh.js';
import { startRetentionScheduler, stopRetentionScheduler } from './src/retention.js';
import { startReverificationScheduler, stopReverificationScheduler } from './src/reverification.js';

const PORT = parseInt(process.env.PORT || process.env.DEFAULT_APP_PORT || '3000', 10) || 3000;

async function retryDependency(
  label: string,
  configured: boolean,
  fn: () => Promise<boolean>,
  attempts: number,
  baseDelayMs: number
): Promise<boolean> {
  if (!configured) return false;
  for (let i = 1; i <= attempts; i++) {
    try {
      const ok = await fn();
      if (ok) return true;
    } catch {
      // retry on transient startup errors
    }
    if (i < attempts) {
      const delay = Math.min(4000, baseDelayMs * i);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  console.warn(`[IUIN Core] ${label} unavailable after ${attempts} attempt(s); operating with local fallback.`);
  return false;
}

async function bootstrap() {
  const attempts = Math.max(1, Math.min(10, parseInt(process.env.STARTUP_DEPENDENCY_RETRIES || '5', 10) || 5));
  const baseDelayMs = Math.max(100, Math.min(3000, parseInt(process.env.STARTUP_RETRY_DELAY_MS || '500', 10) || 500));

  const [pgOk, redisOk, redisQueueOk, neo4jOk] = await Promise.all([
    retryDependency('PostgreSQL', Boolean(process.env.DATABASE_URL?.trim()), () => getPostgresAdapter().init(), attempts, baseDelayMs),
    retryDependency('Redis Pub/Sub', Boolean(process.env.REDIS_URL?.trim()), () => getEventBus().initRedisBridge(), attempts, baseDelayMs),
    retryDependency('Redis WorkerQueue', Boolean(process.env.REDIS_URL?.trim()), () => getRedisQueueBridge().init(), attempts, baseDelayMs),
    retryDependency('Neo4j', Boolean(process.env.NEO4J_URI?.trim()), () => getNeo4jSync().init(), Math.min(attempts, 3), baseDelayMs),
  ]);

  const app = createApp();
  const mesh = syncAllPlatformNodesAndConnections();
  startRetentionScheduler();
  startReverificationScheduler();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[IUIN Core] Server running at http://0.0.0.0:${PORT}`);
    console.log(
      `[IUIN Core] Storage: ${pgOk ? 'PostgreSQL 16 + pgvector (primary)' : 'SQLite WAL (embedded)'} | EventBus: ${redisOk ? 'Redis Pub/Sub' : 'Local EventEmitter'} | WorkerQueue: ${redisQueueOk ? 'Redis' : 'Embedded Lease Pool'} | Neo4j: ${neo4jOk ? 'Connected' : 'Local Snapshot'} | NodeMesh: ${mesh.total_nodes} nodes / ${mesh.total_connections} links`
    );
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[IUIN Core] Received ${signal}; draining HTTP connections and closing cluster drivers...`);
    stopRetentionScheduler();
    stopReverificationScheduler();

    const forceTimer = setTimeout(() => {
      console.error('[IUIN Core] Graceful shutdown timed out after 8s; forcing exit.');
      process.exit(1);
    }, 8000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();

    server.close(async () => {
      await Promise.allSettled([
        getEventBus().closeRedisBridge(),
        getRedisQueueBridge().close(),
        getNeo4jSync().close(),
        getPostgresAdapter().close(),
      ]);
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => {
    gracefulShutdown('SIGTERM').catch(() => process.exit(1));
  });
  process.on('SIGINT', () => {
    gracefulShutdown('SIGINT').catch(() => process.exit(1));
  });
}

bootstrap();
