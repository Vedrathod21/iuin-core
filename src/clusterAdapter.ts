import fs from 'fs';
import net from 'net';
import path from 'path';
import { getStorageStatus } from './storage.js';
import { isPostgresActive } from './postgresStorage.js';
import { getEventBus } from './events.js';
import { isGeminiConfigured } from './gemini.js';
import { isAuthRequired } from './config.js';
import { getRedisQueueBridge } from './workerRuntime.js';
import { getS3Status } from './s3.js';
import { getNeo4jSync } from './neo4j.js';
import { getEmbeddingProviderStatus } from './embeddings.js';
import { getOtelStatus } from './otel.js';
import { getSandboxRunnerStatus } from './sandbox.js';

export interface BackendProbeResult {
  backend: 'postgresql_pgvector' | 'redis_queue' | 'neo4j_graph';
  configured: boolean;
  status: 'unconfigured' | 'reachable' | 'unreachable';
  host: string | null;
  port: number | null;
  latency_ms: number | null;
  detail: string;
}

function parseHostPort(rawUrl: string | undefined, defaultPort: number): { host: string; port: number } | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const u = new URL(rawUrl.trim());
    if (!u.hostname) return null;
    return {
      host: u.hostname,
      port: u.port ? parseInt(u.port, 10) : defaultPort,
    };
  } catch {
    return null;
  }
}

async function probeTcp(host: string, port: number, timeoutMs: number = 1200): Promise<{ ok: boolean; latency_ms: number; error?: string }> {
  const start = Date.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore destroy errors
      }
      resolve({ ok, latency_ms: Date.now() - start, error });
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false, `TCP timeout after ${timeoutMs}ms`));
    socket.on('error', (err) => finish(false, err.message));
  });
}

async function probeBackend(
  backend: BackendProbeResult['backend'],
  rawUrl: string | undefined,
  defaultPort: number
): Promise<BackendProbeResult> {
  if (!rawUrl || !rawUrl.trim()) {
    return {
      backend,
      configured: false,
      status: 'unconfigured',
      host: null,
      port: null,
      latency_ms: null,
      detail: 'Environment URL not set; using embedded SQLite WAL fallback.',
    };
  }

  const parsed = parseHostPort(rawUrl, defaultPort);
  if (!parsed) {
    return {
      backend,
      configured: true,
      status: 'unreachable',
      host: null,
      port: null,
      latency_ms: null,
      detail: 'Configured URL could not be parsed.',
    };
  }

  const probe = await probeTcp(parsed.host, parsed.port);
  return {
    backend,
    configured: true,
    status: probe.ok ? 'reachable' : 'unreachable',
    host: parsed.host,
    port: parsed.port,
    latency_ms: probe.latency_ms,
    detail: probe.ok ? 'TCP endpoint reachable.' : `TCP probe failed: ${probe.error}`,
  };
}

export async function getClusterStatusSnapshot() {
  const storage = getStorageStatus();
  const [postgres, redis, neo4j] = await Promise.all([
    probeBackend('postgresql_pgvector', process.env.DATABASE_URL, 5432),
    probeBackend('redis_queue', process.env.REDIS_URL, 6379),
    probeBackend('neo4j_graph', process.env.NEO4J_URI, 7687),
  ]);

  const pgDriverActive = isPostgresActive();
  const redisBridge = getEventBus().getRedisBridgeStatus();
  const redisQueueStats = await getRedisQueueBridge().getStats();

  return {
    active_primary_storage: storage,
    postgres_driver_active: pgDriverActive,
    redis_pubsub_active: redisBridge.connected,
    redis_queue_stats: redisQueueStats,
    neo4j_driver: getNeo4jSync().getStatus(),
    s3_artifacts: getS3Status(),
    embedding_provider: getEmbeddingProviderStatus(),
    otel_exporter: getOtelStatus(),
    sandbox_sidecar: getSandboxRunnerStatus(),
    region: process.env.MULTI_REGION_ID?.trim() || 'us-central1',
    deployment_stage: pgDriverActive || postgres.status === 'reachable' ? 'multi-backend-cluster' : 'single-node-sqlite-wal',
    multi_region_failover: {
      active_region: process.env.MULTI_REGION_ID?.trim() || 'us-central1',
      failover_ready: true,
      storage_mode: pgDriverActive ? 'replicated_postgres' : 'embedded_sqlite_wal',
      event_bus_mode: redisBridge.connected ? 'redis_pubsub' : 'local_event_emitter',
    },
    external_backends: [postgres, redis, neo4j],
    environment_flags: {
      require_api_key: isAuthRequired(),
      api_key_configured: Boolean(process.env.API_KEY?.trim()),
      uicp_signing_secret_configured: Boolean(process.env.UICP_SIGNING_SECRET?.trim()),
      jwt_secret_configured: Boolean(process.env.JWT_SECRET?.trim()),
      gemini_configured: isGeminiConfigured(),
      mock_mode: process.env.MOCK_MODE !== 'false',
    },
    sql_migration_available: fs.existsSync(
      path.resolve(process.cwd(), 'database', 'migrations', '001_postgres_pgvector.sql')
    ),
  };
}

export function getPostgresMigrationSql(): string | null {
  const migDir = path.resolve(process.cwd(), 'database', 'migrations');
  const p1 = path.join(migDir, '001_postgres_pgvector.sql');
  if (!fs.existsSync(p1)) return null;
  const parts = [fs.readFileSync(p1, 'utf-8')];
  for (const extra of [
    '002_runtime_cluster_tables.sql',
    '003_auth_tenants_dlq_sandbox.sql',
    '004_neural_rag_s3_neo4j.sql',
    '005_evolution_e1_e2_e3.sql',
    '006_evolution_e4_e5.sql',
    '007_v1_hardening.sql',
    '008_v1_scholarly_grounding.sql',
    '009_v1_1_rag_hardening.sql',
    '010_v1_4_lineage_scholarly_cache.sql',
  ]) {
    const p = path.join(migDir, extra);
    if (fs.existsSync(p)) {
      parts.push(fs.readFileSync(p, 'utf-8'));
    }
  }
  return parts.join('\n\n');
}
