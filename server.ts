import { createApp } from './src/app.js';
import { getPostgresAdapter } from './src/postgresStorage.js';
import { getEventBus } from './src/events.js';
import { getRedisQueueBridge } from './src/workerRuntime.js';
import { syncAllPlatformNodesAndConnections } from './src/nodeMesh.js';
import { startRetentionScheduler } from './src/retention.js';

const PORT = parseInt(process.env.PORT || process.env.DEFAULT_APP_PORT || '3000', 10) || 3000;

async function bootstrap() {
  const pgOk = await getPostgresAdapter().init();
  const redisOk = await getEventBus().initRedisBridge();
  const redisQueueOk = await getRedisQueueBridge().init();
  const app = createApp();
  const mesh = syncAllPlatformNodesAndConnections();
  startRetentionScheduler();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[IUIN Core] Server running at http://0.0.0.0:${PORT}`);
    console.log(
      `[IUIN Core] Storage: ${pgOk ? 'PostgreSQL 16 + pgvector (primary)' : 'SQLite WAL (embedded)'} | EventBus: ${redisOk ? 'Redis Pub/Sub' : 'Local EventEmitter'} | WorkerQueue: ${redisQueueOk ? 'Redis' : 'Embedded Lease Pool'} | NodeMesh: ${mesh.total_nodes} nodes / ${mesh.total_connections} links`
    );
  });
}

bootstrap();
