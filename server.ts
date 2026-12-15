import { createApp } from './src/app.js';
import { getPostgresAdapter } from './src/postgresStorage.js';
import { getEventBus } from './src/events.js';
import { syncAllPlatformNodesAndConnections } from './src/nodeMesh.js';

const PORT = 3000;

async function bootstrap() {
  const pgOk = await getPostgresAdapter().init();
  const redisOk = await getEventBus().initRedisBridge();
  const app = createApp();
  const mesh = syncAllPlatformNodesAndConnections();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[IUIN Core] Server running at http://0.0.0.0:${PORT}`);
    console.log(
      `[IUIN Core] Storage: ${pgOk ? 'PostgreSQL 16 + pgvector (primary)' : 'SQLite WAL (embedded)'} | EventBus: ${redisOk ? 'Redis Pub/Sub' : 'Local EventEmitter'} | NodeMesh: ${mesh.total_nodes} nodes / ${mesh.total_connections} links`
    );
  });
}

bootstrap();
