import { Express, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { isAuthRequired } from '../config.js';
import { getAuditLog } from '../registry.js';
import { getWorkerPool, getScheduler } from '../distributed.js';
import { getMarketplace } from '../marketplace.js';
import { rbacGuard } from '../security.js';
import { getPluginSandbox, listPluginExecutions, validatePluginSource, getSandboxRunnerStatus } from '../sandbox.js';
import { putArtifact, getArtifactMetadata, listArtifacts, downloadArtifactBuffer, getS3Status, sanitizeFilename } from '../s3.js';
import { ListingType } from '../types.js';
import { applyPaginationResponse, parsePaginationQuery } from '../pagination.js';
import { tenantIdOf } from './helpers.js';

export function registerComputeAndMarketplaceRoutes(app: Express): void {
  // Distributed Workers & Remote Leases
  app.get('/v1/workers', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getWorkerPool().list());
  });

  app.get('/v1/workers/summary', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getWorkerPool().resourceSummary());
  });

  app.post('/v1/workers/register', rbacGuard('operator', 'workers:write'), (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(1).max(120),
      region: z.string().max(80).optional(),
      cpu_cores: z.coerce.number().int().min(1).max(512).optional(),
      memory_gb: z.coerce.number().min(0.25).max(4096).optional(),
      has_gpu: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
      gpu_memory_gb: z.coerce.number().min(0).max(2048).optional(),
    });
    const merged = {
      name: (req.query.name as string) || req.body?.name,
      region: (req.query.region as string) || req.body?.region,
      cpu_cores: req.query.cpu_cores ?? req.body?.cpu_cores,
      memory_gb: req.query.memory_gb ?? req.body?.memory_gb,
      has_gpu: req.query.has_gpu ?? req.body?.has_gpu,
      gpu_memory_gb: req.query.gpu_memory_gb ?? req.body?.gpu_memory_gb,
    };
    const parsed = schema.safeParse(merged);
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const worker = getWorkerPool().register({
      name: parsed.data.name,
      region: parsed.data.region || 'remote',
      cpu_cores: parsed.data.cpu_cores ?? 4,
      memory_gb: parsed.data.memory_gb ?? 8.0,
      has_gpu: parsed.data.has_gpu === true || parsed.data.has_gpu === 'true',
      gpu_memory_gb: parsed.data.gpu_memory_gb ?? 0.0,
      tenant_id: tenantIdOf(req),
    });
    res.json(worker);
  });

  const workerNodeGuard = (req: Request, res: Response, next: NextFunction) => {
    const xWorkerToken = req.headers['x-worker-token'];
    const authHeader = req.headers.authorization;
    const bearerWorker =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer wkr_')
        ? authHeader.slice(7).trim()
        : undefined;
    const workerToken =
      typeof xWorkerToken === 'string' && xWorkerToken.trim() ? xWorkerToken.trim() : bearerWorker;

    if (workerToken !== undefined) {
      if (!getWorkerPool().verifyWorkerToken(req.params.worker_id, workerToken)) {
        return res.status(401).json({ detail: 'Invalid worker token for worker_id' });
      }
      req.auth = {
        authenticated: true,
        role: 'node',
        actor_id: req.params.worker_id,
        tenant_id: getWorkerPool().getWorkerTenantId(req.params.worker_id),
      };
      return next();
    }

    return rbacGuard('node')(req, res, () => {
      if (isAuthRequired() && req.auth?.role === 'node' && getWorkerPool().hasRegisteredToken(req.params.worker_id)) {
        return res.status(403).json({ detail: 'Worker token required for registered worker' });
      }
      next();
    });
  };

  app.post('/v1/workers/:worker_id/heartbeat', workerNodeGuard, (req: Request, res: Response) => {
    const updated = getWorkerPool().heartbeat(req.params.worker_id);
    if (!updated) return res.status(404).json({ detail: 'Worker not found' });
    res.json(updated);
  });

  app.get('/v1/workers/jobs', rbacGuard('readonly'), (req: Request, res: Response) => {
    const items = getScheduler().listJobs(tenantIdOf(req));
    res.json(applyPaginationResponse(res, req, items, 50, (j) => j.updated_at || j.created_at, (j) => j.job_id));
  });

  app.post('/v1/workers/jobs', rbacGuard('operator', 'workers:write'), (req: Request, res: Response) => {
    const schema = z.object({
      task_id: z.string().min(1).max(120),
      job_type: z.string().min(1).max(120),
      payload: z.record(z.string(), z.any()).optional(),
      require_gpu: z.boolean().optional(),
      max_attempts: z.number().int().min(1).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    res.json(
      getScheduler().enqueueRemoteJob({
        task_id: parsed.data.task_id,
        job_type: parsed.data.job_type,
        payload: parsed.data.payload || {},
        require_gpu: parsed.data.require_gpu === true,
        max_attempts: parsed.data.max_attempts,
        tenant_id: tenantIdOf(req),
      })
    );
  });

  app.get('/v1/workers/dlq', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getScheduler().listDlq(tenantIdOf(req)));
  });

  app.post('/v1/workers/dlq/:dlq_id/requeue', rbacGuard('operator'), (req: Request, res: Response) => {
    const job = getScheduler().requeueDlq(req.params.dlq_id, tenantIdOf(req));
    if (!job) return res.status(404).json({ detail: 'DLQ entry not found' });
    res.json({ requeued: true, job });
  });

  app.delete('/v1/workers/dlq/:dlq_id', rbacGuard('admin'), (req: Request, res: Response) => {
    const deleted = getScheduler().purgeDlq(req.params.dlq_id, tenantIdOf(req));
    if (!deleted) return res.status(404).json({ detail: 'DLQ entry not found' });
    res.json({ purged: true, dlq_id: req.params.dlq_id });
  });

  app.post('/v1/workers/:worker_id/lease', workerNodeGuard, async (req: Request, res: Response) => {
    const leaseSeconds = Math.min(600, Math.max(10, Number(req.body?.lease_seconds || 120)));
    const job = await getScheduler().leaseNextJobAsync(req.params.worker_id, leaseSeconds);
    if (!job) return res.json({ leased: false, job: null });
    res.json({ leased: true, job });
  });

  app.post('/v1/workers/:worker_id/complete', workerNodeGuard, (req: Request, res: Response) => {
    const schema = z.object({
      job_id: z.string().min(1).max(120),
      success: z.boolean().optional(),
      result: z.any().optional(),
      error: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const updated = getScheduler().completeLeasedJob(req.params.worker_id, parsed.data.job_id, {
        success: parsed.data.success !== false,
        result: parsed.data.result,
        error: parsed.data.error,
      });
      if (!updated) return res.status(404).json({ detail: 'Job not found' });
      res.json(updated);
    } catch (err: any) {
      res.status(403).json({ detail: err.message });
    }
  });

  // Marketplace 2.0 & Ed25519 Supply Chain Keys (async dual-repo parity)
  app.get('/v1/marketplace', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const mkt = getMarketplace();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const listingType = req.query.listing_type as ListingType | undefined;
    let items = await mkt.listAsync(listingType ? { listing_type: listingType } : undefined);
    if (q) {
      items = items.filter(
        (x) =>
          x.name.toLowerCase().includes(q) ||
          x.description.toLowerCase().includes(q) ||
          x.capabilities.some((c) => c.toLowerCase().includes(q))
      );
    }
    res.json(applyPaginationResponse(res, req, items, 50, (m: any) => m.created_at || m.name, (m: any) => m.listing_id));
  });

  app.get('/v1/marketplace/installs', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getMarketplace().listInstalls());
  });

  app.get('/v1/marketplace/publishers/keys', rbacGuard('readonly'), (req: Request, res: Response) => {
    const publisherId = typeof req.query.publisher_id === 'string' ? req.query.publisher_id : undefined;
    res.json(getMarketplace().listPublisherKeys(publisherId));
  });

  app.post('/v1/marketplace/publishers/keys', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      publisher_id: z.string().min(2).max(120),
      public_key_pem: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const created = getMarketplace().registerPublisherKey({
        publisher_id: parsed.data.publisher_id,
        public_key_pem: parsed.data.public_key_pem,
        tenant_id: tenantIdOf(req),
        actor_id: req.auth?.actor_id || 'operator',
      });
      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Failed to register publisher key' });
    }
  });

  app.delete('/v1/marketplace/publishers/keys/:pub_key_id', rbacGuard('admin'), (req: Request, res: Response) => {
    const revoked = getMarketplace().revokePublisherKey(req.params.pub_key_id, req.auth?.actor_id || 'admin');
    if (!revoked) return res.status(404).json({ detail: 'Publisher key not found' });
    res.json(revoked);
  });

  app.get('/v1/marketplace/:listing_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const item = getMarketplace().get(req.params.listing_id);
    if (!item) return res.status(404).json({ detail: 'Listing not found' });
    res.json(item);
  });

  app.post('/v1/marketplace', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(1).max(160),
      listing_type: z.nativeEnum(ListingType).optional(),
      version: z.string().max(40).optional(),
      description: z.string().max(4000).optional(),
      capabilities: z.array(z.string().max(120)).max(50).optional(),
      publisher: z.string().max(120).optional(),
      license: z.string().max(80).optional(),
      plugin_bundle: z.record(z.string(), z.any()).optional(),
      publisher_key_id: z.string().max(120).optional(),
      publisher_signature: z.string().max(1024).optional(),
      dependencies: z.array(z.string().max(120)).max(50).optional(),
      metadata: z.record(z.string(), z.any()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const body = parsed.data;
    const listingType = body.listing_type || ListingType.AGENT;
    const item = getMarketplace().publish({
      name: body.name,
      listing_type: listingType,
      version: body.version || '0.1.0',
      description: body.description || '',
      capabilities: body.capabilities || [],
      publisher: body.publisher || 'community',
      license: body.license || 'Apache-2.0',
      plugin_bundle: body.plugin_bundle as any,
      publisher_key_id: body.publisher_key_id,
      publisher_signature: body.publisher_signature,
      metadata: {
        ...(body.metadata || {}),
        dependencies: Array.isArray(body.dependencies)
          ? body.dependencies
          : Array.isArray(body.metadata?.dependencies)
            ? body.metadata.dependencies
            : [],
      },
    });
    getAuditLog().record(
      item.publisher,
      'MARKETPLACE_PUBLISHED',
      item.listing_id,
      `Published ${item.listing_type} '${item.name}' (security_review=${item.security_review})`,
      'public',
      tenantIdOf(req)
    );
    res.json(item);
  });

  app.post('/v1/marketplace/:listing_id/review', rbacGuard('reviewer'), (req: Request, res: Response) => {
    const decision = req.body?.decision;
    if (!['passed', 'rejected', 'pending'].includes(decision)) {
      return res.status(400).json({ detail: 'decision must be passed, rejected, or pending' });
    }
    const updated = getMarketplace().reviewSecurity(req.params.listing_id, decision, req.auth?.actor_id || 'reviewer');
    if (!updated) return res.status(404).json({ detail: 'Listing not found' });
    res.json(updated);
  });

  app.post('/v1/marketplace/:listing_id/install', rbacGuard('operator'), (req: Request, res: Response) => {
    try {
      res.json(getMarketplace().installListing(req.params.listing_id, req.auth?.actor_id || 'operator'));
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.post('/v1/marketplace/:listing_id/execute', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const result = await getMarketplace().executeInstalledPlugin(
        req.params.listing_id,
        body.input || body,
        {
          actorId: req.auth?.actor_id || 'operator',
          tenantId: tenantIdOf(req),
          args: Array.isArray(body.args) ? body.args.map(Number) : undefined,
          export_fn: typeof body.export_fn === 'string' ? body.export_fn : undefined,
        }
      );
      res.json(result);
    } catch (err: any) {
      const msg = err?.message || String(err);
      const status = msg.includes('not found') ? 404 : msg.includes('Security Policy') || msg.includes('Supply Chain Policy') ? 403 : 400;
      res.status(status).json({ detail: msg });
    }
  });

  app.delete('/v1/marketplace/:listing_id/install', rbacGuard('operator'), (req: Request, res: Response) => {
    const removed = getMarketplace().uninstallListing(req.params.listing_id, req.auth?.actor_id || 'operator');
    if (!removed) return res.status(404).json({ detail: 'Install record not found' });
    res.json({ uninstalled: true, listing_id: req.params.listing_id });
  });

  app.get('/v1/marketplace/:listing_id/reviews', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getMarketplace().listReviews(req.params.listing_id));
  });

  app.post('/v1/marketplace/:listing_id/reviews', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      rating: z.number().min(1).max(5),
      comment: z.string().min(1).max(1000),
      author: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'rating (1-5) and comment required' });
    try {
      res.json(getMarketplace().addReview(req.params.listing_id, parsed.data.rating, parsed.data.comment, parsed.data.author));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // Standalone WASM & Plugin Sandbox
  app.get('/v1/sandbox/executions', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    res.json(listPluginExecutions(tenantIdOf(req), limit));
  });

  app.post('/v1/sandbox/validate', rbacGuard('readonly'), (req: Request, res: Response) => {
    const code = String(req.body?.code || '');
    res.json(validatePluginSource(code));
  });

  app.get('/v1/sandbox/runner/status', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getSandboxRunnerStatus());
  });

  app.post('/v1/sandbox/js', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      code: z.string().min(1).max(64000),
      input: z.record(z.string(), z.any()).optional(),
      timeout_ms: z.number().int().min(50).max(5000).optional(),
      max_memory_mb: z.number().int().min(16).max(64).optional(),
      strict_wasm_only: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const result = await getPluginSandbox().executeIsolatedJs({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
      actor_id: req.auth?.actor_id || 'operator',
    });
    res.json(result);
  });

  app.post('/v1/sandbox/wasm', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      wasm_base64: z.string().min(8).max(1000000),
      export_fn: z.string().min(1).max(80).optional(),
      args: z.array(z.number()).max(16).optional(),
      timeout_ms: z.number().int().min(50).max(5000).optional(),
      max_memory_pages: z.number().int().min(1).max(32).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const result = await getPluginSandbox().executeWasm({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
      actor_id: req.auth?.actor_id || 'operator',
    });
    res.json(result);
  });

  // S3 / Local Artifact Storage
  app.get('/v1/artifacts/status', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getS3Status());
  });

  app.get('/v1/artifacts', rbacGuard('readonly'), (req: Request, res: Response) => {
    const taskId = typeof req.query.task_id === 'string' ? req.query.task_id : undefined;
    const pq = parsePaginationQuery(req, 50, 200);
    const items = listArtifacts({
      tenant_id: tenantIdOf(req),
      task_id: taskId,
      limit: pq.isExplicitPagination ? 200 : pq.limit,
    });
    res.json(applyPaginationResponse(res, req, items, 50, (a) => a.created_at, (a) => a.artifact_id));
  });

  app.post('/v1/artifacts', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      filename: z.string().min(1).max(160),
      kind: z.string().min(1).max(60).optional(),
      content_type: z.string().min(3).max(120).optional(),
      content_base64: z.string().min(1).max(4000000),
      task_id: z.string().max(120).optional(),
      metadata: z.record(z.string(), z.any()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const data = Buffer.from(parsed.data.content_base64, 'base64');
    const artifact = await putArtifact({
      task_id: parsed.data.task_id || null,
      tenant_id: tenantIdOf(req),
      kind: parsed.data.kind || 'custom_artifact',
      filename: parsed.data.filename,
      content_type: parsed.data.content_type || 'application/octet-stream',
      data,
      metadata: parsed.data.metadata,
    });
    res.status(201).json(artifact);
  });

  app.get('/v1/artifacts/:artifact_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const meta = getArtifactMetadata(req.params.artifact_id, tenantIdOf(req));
    if (!meta) return res.status(404).json({ detail: 'Artifact not found' });
    res.json(meta);
  });

  app.get('/v1/artifacts/:artifact_id/download', rbacGuard('readonly'), async (req: Request, res: Response) => {
    try {
      const item = await downloadArtifactBuffer(req.params.artifact_id, tenantIdOf(req));
      if (!item) return res.status(404).json({ detail: 'Artifact not found' });
      const safeName = sanitizeFilename(item.record.filename);
      res.setHeader('Content-Type', item.record.content_type);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(item.buffer);
    } catch (err: any) {
      res.status(502).json({ detail: err?.message || 'Artifact retrieval failed' });
    }
  });
}
