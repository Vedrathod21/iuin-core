import { Express, Request, Response } from 'express';
import { z } from 'zod';
import { getSettings, isAuthRequired } from '../config.js';
import { getAuditLog } from '../registry.js';
import { isGeminiConfigured } from '../gemini.js';
import { renderDashboardHtml } from '../ui.js';
import { renderUiClientScript } from '../uiClientScript.js';
import { rbacGuard } from '../security.js';
import { getStorageStatus, exportDatabaseBackupSnapshot } from '../storage.js';
import { isPostgresActive } from '../postgresStorage.js';
import { getClusterStatusSnapshot, getPostgresMigrationSql } from '../clusterAdapter.js';
import { getEventBus, IUINStreamEvent } from '../events.js';
import { getRedisQueueBridge } from '../workerRuntime.js';
import { getSandboxRunnerStatus } from '../sandbox.js';
import { getMetricsSnapshot, renderPrometheusMetrics } from '../observability.js';
import { getRecentSpans, getOtelStatus, flushOtelSpans } from '../otel.js';
import {
  getRetentionPolicy,
  listRetentionPolicies,
  upsertRetentionPolicy,
  runRetentionSweep,
  listRetentionRuns,
  purgeTenantData,
} from '../retention.js';
import { buildOpenApiSpec } from '../openapi.js';
import { tenantIdOf } from './helpers.js';

const DOCS_CLIENT_JS = `fetch('/openapi.json')
  .then(function (r) { return r.json(); })
  .then(function (spec) {
    var root = document.getElementById('api-list');
    root.textContent = '';
    var paths = spec.paths || {};
    Object.keys(paths).forEach(function (path) {
      var ops = paths[path] || {};
      Object.keys(ops).forEach(function (method) {
        var op = ops[method] || {};
        var card = document.createElement('div');
        card.className = 'endpoint';
        var row = document.createElement('div');
        row.className = 'row';
        var badge = document.createElement('span');
        badge.className = 'method ' + method.toLowerCase();
        badge.textContent = method;
        var p = document.createElement('span');
        p.className = 'path';
        p.textContent = path;
        row.appendChild(badge);
        row.appendChild(p);
        card.appendChild(row);
        if (op.summary) {
          var sum = document.createElement('div');
          sum.className = 'summary';
          sum.textContent = op.summary;
          card.appendChild(sum);
        }
        root.appendChild(card);
      });
    });
  })
  .catch(function () {
    document.getElementById('api-list').textContent = 'Failed to load /openapi.json';
  });
`;

export function registerSystemRoutes(app: Express, capturedRegionId: string): void {
  const settings = getSettings();

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'healthy',
      version: settings.version,
      brand: settings.brand_name,
      project: settings.project_name,
      mock_mode: settings.mock_mode,
      gemini_configured: isGeminiConfigured(),
      phases_active: [
        '1-models',
        '2-nodes-uicp',
        '3-agents',
        '4-knowledge',
        '5-domains',
        '6-distributed',
        '7-marketplace',
        '8-persistence-security',
        '9-model-hub',
        '10-multi-agent',
        '11-workflows',
        '12-vector-rag',
        '13-verification',
        '14-worker-leases',
        '15-tools',
        '16-domains-extensible',
        '17-marketplace-v2',
        '18-memory-intelligence',
        '19-sdks-openapi',
        '20-control-center',
        '21-rbac-signing',
        '22-observability-backup',
        'uamie-1.0',
        'e4-federated-uicp-nli-retention',
        'e5-15section-ui-sdk-failover',
        'v1.0-a-modularity-csp-redis-rl',
        'v1.0-b-cluster-ops-verification',
        'v1.0-c-zero-trust-supply-chain',
        'v1.0-d-scholarly-grounding-e2e',
        'v1.1-a-security-hardening',
        'v1.1-b-cursor-hybrid-rag',
        'v1.2-autonomous-critique',
        'v1.3-sandbox-sidecar-cluster',
        'v1.4-knowledge-lineage-scholarly-cache',
      ],
      region: capturedRegionId,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', async (_req: Request, res: Response) => {
    let storageOk = false;
    let storageDetail: any = null;
    try {
      storageDetail = getStorageStatus();
      storageOk = true;
    } catch (err: any) {
      storageDetail = { error: err.message };
    }

    const strictReadiness = process.env.CLUSTER_STRICT_READINESS === 'true';
    const pgConfigured = Boolean(process.env.DATABASE_URL?.trim());
    const pgActive = isPostgresActive();
    const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
    const redisEventConnected = getEventBus().getRedisBridgeStatus().connected;
    const redisQueueStats = await getRedisQueueBridge().getStats().catch(() => ({ connected: false }));
    const redisConnected = redisEventConnected || Boolean(redisQueueStats.connected);
    const sandboxSidecar = getSandboxRunnerStatus();

    const pgCheckOk = !strictReadiness || !pgConfigured || pgActive;
    const redisCheckOk = !strictReadiness || !redisConfigured || redisConnected;
    const sidecarCheckOk = !strictReadiness || !sandboxSidecar.configured || sandboxSidecar.circuit_state !== 'open';
    const overallReady = storageOk && pgCheckOk && redisCheckOk && sidecarCheckOk;

    res.status(overallReady ? 200 : 503).json({
      status: overallReady ? 'ready' : 'degraded',
      version: settings.version,
      environment: settings.environment,
      mock_mode: settings.mock_mode,
      gemini_configured: isGeminiConfigured(),
      authentication_required: isAuthRequired(),
      strict_cluster_readiness: strictReadiness,
      checks: {
        application: 'ok',
        sqlite_storage: storageOk ? 'ok' : 'error',
        postgres: pgConfigured ? (pgActive ? 'ok' : 'degraded') : 'unconfigured',
        redis: redisConfigured ? (redisConnected ? 'ok' : 'degraded') : 'unconfigured',
        sandbox_sidecar: sandboxSidecar.configured ? sandboxSidecar.circuit_state : 'unconfigured',
      },
      storage: storageDetail,
    });
  });

  app.get('/openapi.json', (_req: Request, res: Response) => {
    res.json(buildOpenApiSpec(settings.version));
  });

  app.get('/ui-app.js', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(renderUiClientScript());
  });

  app.get('/docs-app.js', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(DOCS_CLIENT_JS);
  });

  app.get('/', (req: Request, res: Response) => {
    const accept = req.headers.accept || '';
    const wantsJson =
      req.query.format === 'json' ||
      (accept.includes('application/json') && !accept.includes('text/html') && !accept.includes('*/*'));
    if (!wantsJson) {
      return res.type('html').send(renderDashboardHtml());
    }
    res.json({
      project: settings.project_name,
      abbr: settings.project_abbr,
      brand: settings.brand_name,
      tagline: settings.tagline,
      version: settings.version,
      phases: '1-22',
      docs: '/docs',
      openapi: '/openapi.json',
      health: '/health',
    });
  });

  app.get('/console', (_req: Request, res: Response) => {
    res.type('html').send(renderDashboardHtml());
  });

  app.get('/favicon.ico', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  app.get('/docs', (_req: Request, res: Response) => {
    const docsHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Cloud Dynasty · IUIN Core — API Documentation</title>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,400&family=IBM+Plex+Mono:wght@400;500&family=Manrope:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: "Manrope", ui-sans-serif, system-ui, sans-serif; background: radial-gradient(ellipse 80% 50% at 20% 0%, rgba(49,93,145,0.16), transparent 60%), #030509; color: #D9E0E8; padding: 40px 24px; }
    .wrap { max-width: 980px; margin: 0 auto; }
    .kicker { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 0.72rem; letter-spacing: 0.2em; text-transform: uppercase; color: #C8A96B; margin-bottom: 8px; }
    h1 { font-family: "Cormorant Garamond", Georgia, serif; font-size: 2.25rem; font-weight: 600; color: #F4F3EF; margin: 0 0 8px; letter-spacing: -0.01em; }
    .meta { color: #929CAB; font-size: 0.9rem; margin-bottom: 28px; padding-bottom: 20px; border-bottom: 1px solid #252F3D; }
    .meta a { color: #C8A96B; text-decoration: none; }
    .meta a:hover { text-decoration: underline; }
    .endpoint { background: linear-gradient(160deg, rgba(16,24,39,0.9), rgba(8,15,29,0.94)); border: 1px solid #252F3D; border-radius: 14px; padding: 14px 18px; margin-bottom: 12px; }
    .row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .method { font-family: "IBM Plex Mono", ui-monospace, monospace; font-weight: 600; font-size: 0.72rem; padding: 3px 9px; border-radius: 8px; text-transform: uppercase; background: #080F1D; border: 1px solid #252F3D; color: #AAB7C8; }
    .method.post { color: #C8A96B; border-color: rgba(200,169,107,0.4); }
    .method.put, .method.patch { color: #6550A0; }
    .method.delete { color: #f87171; }
    .path { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 0.92rem; color: #F4F3EF; }
    .summary { color: #929CAB; font-size: 0.88rem; margin-top: 8px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="kicker">Cloud Dynasty · Beyond Boundaries. Beyond Time.</div>
    <h1>Cloud Dynasty · IUIN Core — OpenAPI Reference</h1>
    <div class="meta">Sovereign API specification viewer · Raw schema: <a href="/openapi.json">/openapi.json</a> · <a href="/">Return to Control Center</a></div>
    <div id="api-list">Loading specification...</div>
  </div>
  <script src="/docs-app.js" defer></script>
</body>
</html>`;
    res.type('html').send(docsHtml);
  });

  app.get('/metrics', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderPrometheusMetrics());
  });

  app.get('/v1/metrics/prometheus', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderPrometheusMetrics());
  });

  app.get('/v1/metrics', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getMetricsSnapshot());
  });

  app.get('/v1/otel/spans', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    res.json({
      exporter: getOtelStatus(),
      spans: getRecentSpans(limit),
    });
  });

  app.post('/v1/otel/flush', rbacGuard('operator'), async (_req: Request, res: Response) => {
    res.json(await flushOtelSpans());
  });

  app.get('/v1/storage/status', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getStorageStatus());
  });

  app.get('/v1/cluster/status', rbacGuard('readonly'), async (_req: Request, res: Response) => {
    res.json(await getClusterStatusSnapshot());
  });

  app.get('/v1/cluster/schema', rbacGuard('readonly'), (_req: Request, res: Response) => {
    const sql = getPostgresMigrationSql();
    if (!sql) return res.status(404).json({ detail: 'Migration SQL not found' });
    res.json({ engine: 'postgresql-pgvector', file: 'database/migrations/001_postgres_pgvector.sql', sql });
  });

  app.get('/v1/events/recent', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30));
    res.json(getEventBus().getRecent(limit));
  });

  app.get('/v1/events/stream', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const bus = getEventBus();
    const taskIdFilter =
      typeof req.query.task_id === 'string' && req.query.task_id.trim()
        ? req.query.task_id.trim()
        : null;
    const rawLastEventId = req.headers['last-event-id'] ?? req.query.last_event_id;
    const lastEventId =
      typeof rawLastEventId === 'string' && rawLastEventId.trim() ? rawLastEventId.trim() : null;

    const hello = {
      type: 'connected',
      timestamp: new Date().toISOString(),
      recent_count: bus.getRecent(30).length,
      filtered_task_id: taskIdFilter,
      resumed_from_event_id: lastEventId,
    };
    res.write(`retry: 3000\nevent: connected\ndata: ${JSON.stringify(hello)}\n\n`);

    const seenIds = new Set<string>();
    const writeEvent = (evt: IUINStreamEvent) => {
      if (taskIdFilter && evt.target_id !== taskIdFilter) {
        return;
      }
      if (seenIds.has(evt.event_id)) {
        return;
      }
      seenIds.add(evt.event_id);
      if (!res.writableEnded) {
        res.write(`id: ${evt.event_id}\nevent: iuin_event\ndata: ${JSON.stringify(evt)}\n\n`);
      }
    };

    if (taskIdFilter || req.query.replay === 'true' || lastEventId) {
      const recentChronological = bus.getRecent(250).slice().reverse();
      let startIdx = 0;
      if (lastEventId) {
        const foundIdx = recentChronological.findIndex((e) => e.event_id === lastEventId);
        if (foundIdx >= 0) {
          seenIds.add(lastEventId);
          startIdx = foundIdx + 1;
        }
      }
      for (const evt of recentChronological.slice(startIdx)) {
        writeEvent(evt);
      }
    }

    const onEvent = (evt: IUINStreamEvent) => {
      writeEvent(evt);
    };

    bus.on('iuin_event', onEvent);
    const keepalive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 25000);
    if (typeof keepalive.unref === 'function') {
      keepalive.unref();
    }

    req.on('close', () => {
      clearInterval(keepalive);
      bus.off('iuin_event', onEvent);
      if (!res.writableEnded) {
        res.end();
      }
    });
  });

  app.get('/v1/admin/backup', rbacGuard('admin', 'admin:backup'), (req: Request, res: Response) => {
    const tenantId = tenantIdOf(req);
    const requestedAll = req.query.scope === 'all';
    const scope = tenantId === 'default' && requestedAll ? 'all' : tenantId === 'default' && req.query.scope !== 'tenant' ? 'all' : 'tenant';
    if (requestedAll && tenantId !== 'default') {
      return res.status(403).json({ detail: 'Cross-tenant full backup export requires default platform admin scope' });
    }
    const snapshot = exportDatabaseBackupSnapshot({ tenant_id: tenantId, scope });
    getAuditLog().record(
      req.auth?.actor_id || 'admin',
      'BACKUP_EXPORTED',
      'sqlite',
      `Exported ${scope} backup snapshot`,
      'public',
      tenantId
    );
    res.json(snapshot);
  });

  // Automated Retention Policies & Tenant Purge
  app.get('/v1/admin/retention/policies', rbacGuard('admin'), (req: Request, res: Response) => {
    const tenantFilter = typeof req.query.tenant_id === 'string' ? req.query.tenant_id.trim() : '';
    if (tenantFilter) {
      return res.json([getRetentionPolicy(tenantFilter)]);
    }
    res.json(listRetentionPolicies());
  });

  app.put('/v1/admin/retention/policies', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      tenant_id: z.string().min(1).max(64).optional(),
      tasks_ttl_days: z.number().int().min(0).max(3650).optional(),
      audit_ttl_days: z.number().int().min(0).max(3650).optional(),
      nli_ttl_days: z.number().int().min(0).max(3650).optional(),
      memory_ttl_days: z.number().int().min(0).max(3650).optional(),
      artifacts_ttl_days: z.number().int().min(0).max(3650).optional(),
      sandbox_ttl_days: z.number().int().min(0).max(3650).optional(),
      auto_purge_enabled: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const policy = upsertRetentionPolicy({
      ...parsed.data,
      tenant_id: parsed.data.tenant_id || tenantIdOf(req),
      actor_id: req.auth?.actor_id || 'admin',
    });
    res.json(policy);
  });

  app.post('/v1/admin/retention/sweep', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      tenant_id: z.string().min(1).max(64).optional(),
      dry_run: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const result = runRetentionSweep({
      tenant_id: parsed.data.tenant_id,
      dry_run: parsed.data.dry_run === true,
      actor_id: req.auth?.actor_id || 'admin',
    });
    res.json(result);
  });

  app.get('/v1/admin/retention/runs', rbacGuard('admin'), (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30));
    res.json(listRetentionRuns(limit));
  });

  app.post('/v1/admin/tenants/:tenant_id/purge', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      confirm_tenant_id: z.string().min(1).max(64),
      dry_run: z.boolean().optional(),
      include_users: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'confirm_tenant_id is required to execute tenant purge' });
    if (parsed.data.confirm_tenant_id !== req.params.tenant_id) {
      return res.status(400).json({ detail: 'confirm_tenant_id must match :tenant_id exactly' });
    }
    try {
      const result = purgeTenantData(req.params.tenant_id, {
        actor_id: req.auth?.actor_id || 'admin',
        dry_run: parsed.data.dry_run === true,
        include_users: parsed.data.include_users === true,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Tenant purge failed' });
    }
  });
}
