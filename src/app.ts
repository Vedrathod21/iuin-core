import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getSettings, isAuthRequired } from './config.js';
import {
  getNodeRegistry,
  getCapabilityRegistry,
  FIVE_DEPARTMENTS,
  GOVERNANCE_OFFICES,
  TWELVE_TECHNICAL_LAYERS,
  UICP_MODULES,
  SIX_ROADMAP_PHASES,
  PROPOSED_TECH_STACK,
  FOUNDATIONAL_DECISIONS,
  CORE_OBJECTIVES,
  UNIVERSAL_DOMAIN_NODE_TEMPLATE,
  MODEL_COLLABORATION_MODULES,
  AGENT_CATEGORIES,
  ENGINEERING_ROADMAP_PHASES,
  ENGINEERING_COMPLETION_MATRIX,
  CENTRAL_INTELLIGENCE_OFFICE_ROLES,
  UAMIE_EXECUTION_STAGES,
  getAuditLog,
} from './registry.js';
import { validateEnvelope, createTaskRequest, signEnvelope } from './uicp.js';
import { getAgentRouter } from './agents.js';
import { getKnowledgeStore } from './knowledge.js';
import { getDomainRouter } from './domains.js';
import { getWorkerPool, getScheduler } from './distributed.js';
import { getMarketplace } from './marketplace.js';
import { getModelHub } from './modelHub.js';
import { getWorkflowEngine } from './workflows.js';
import { getToolRegistry } from './tools.js';
import { getMemoryManager, MemoryScope } from './memory.js';
import {
  runCollaborativeTask,
  submitCollaborativeTaskAsync,
  listTasksAsync,
  getTask,
  getTaskAsync,
  cancelTask,
  finalizeTaskOutcomeFromVerification,
} from './orchestrator.js';
import { syncAllPlatformNodesAndConnections } from './nodeMesh.js';
import { generateReportDocx, generateReportPdf } from './exporter.js';
import { isGeminiConfigured } from './gemini.js';
import { renderDashboardHtml } from './ui.js';
import {
  rbacGuard,
  registerJwtVerifier,
  issueApiKey,
  listApiKeys,
  revokeApiKey,
  detectPromptInjection,
  RbacRole,
} from './security.js';
import {
  registerUserAndOrg,
  loginWithPassword,
  verifyJwt,
  issueSessionTokens,
  revokeToken,
  getUserById,
  getOrganization,
  listOrgMembers,
  addMemberToOrg,
  updateMemberRole,
  registerOidcProvider,
  listOidcProviders,
  getOidcProvider,
  buildOidcAuthUrl,
  verifyOidcIdTokenAndProvision,
} from './auth.js';
import { getPluginSandbox, listPluginExecutions, validatePluginSource } from './sandbox.js';
import { getStorageStatus, exportDatabaseBackupSnapshot } from './storage.js';
import { getClusterStatusSnapshot, getPostgresMigrationSql } from './clusterAdapter.js';
import { getEventBus, IUINStreamEvent } from './events.js';
import { observabilityMiddleware, getMetricsSnapshot, renderPrometheusMetrics } from './observability.js';
import { getRecentSpans, getOtelStatus, flushOtelSpans } from './otel.js';
import { embedTextAsync, getEmbeddingProviderStatus } from './embeddings.js';
import { getNeo4jSync } from './neo4j.js';
import { verifyClaimNli, verifyCitationUrl, listNliVerifications, verifyKnowledgeRecordWithNli, verifyMultiSourceNli, listMultiSourceNliVerifications } from './verification.js';
import {
  provisionNodeEd25519Key,
  rotateNodeEd25519Key,
  revokeNodeEd25519Key,
  listNodeEd25519Keys,
} from './uicpKeys.js';
import {
  getRetentionPolicy,
  listRetentionPolicies,
  upsertRetentionPolicy,
  runRetentionSweep,
  listRetentionRuns,
  purgeTenantData,
} from './retention.js';
import { putArtifact, getArtifactMetadata, listArtifacts, downloadArtifactBuffer, getS3Status } from './s3.js';
import { NodeType, NodeStatus, ListingType, VerificationStatus } from './types.js';

function buildOpenApiSpec(version: string) {
  return {
    openapi: '3.0.2',
    info: {
      title: 'IUIN Core — Cloud Dynasty',
      description: 'Infinity Universal Intelligence Network · Core API (Phases 1–22)',
      version,
    },
    paths: {
      '/health': { get: { summary: 'System Health', responses: { '200': { description: 'Healthy' } } } },
      '/ready': { get: { summary: 'Readiness & Storage Check', responses: { '200': { description: 'Ready' } } } },
      '/v1/tasks': {
        get: { summary: 'List collaborative task history', responses: { '200': { description: 'Task list' } } },
        post: { summary: 'Execute collaborative task (supports Idempotency-Key)', responses: { '200': { description: 'Task response' } } },
      },
      '/v1/tasks/{task_id}': { get: { summary: 'Get collaborative task report', responses: { '200': { description: 'Task report' } } } },
      '/v1/tasks/{task_id}/export/docx': { get: { summary: 'Download collaborative task report as DOCX', responses: { '200': { description: 'DOCX file' } } } },
      '/v1/tasks/{task_id}/export/pdf': { get: { summary: 'Download collaborative task report as PDF', responses: { '200': { description: 'PDF file' } } } },
      '/v1/models': {
        get: { summary: 'List Model Hub providers & health telemetry', responses: { '200': { description: 'Models' } } },
        post: { summary: 'Register AI model provider', responses: { '200': { description: 'Registered model' } } },
      },
      '/v1/models/select': { post: { summary: 'Select optimal models by quality/latency/cost strategy', responses: { '200': { description: 'Selected models' } } } },
      '/v1/models/telemetry': { get: { summary: 'Inspect persistent model latency, token & USD cost telemetry', responses: { '200': { description: 'Telemetry summary & entries' } } } },
      '/v1/models/{model_id}/telemetry': { get: { summary: 'Inspect model-specific latency & cost telemetry', responses: { '200': { description: 'Model telemetry' } } } },
      '/v1/models/{model_id}/benchmark': { post: { summary: 'Benchmark & probe model health', responses: { '200': { description: 'Benchmark result' } } } },
      '/v1/audit/verify': { get: { summary: 'Verify cryptographic SHA-256 audit log chain integrity', responses: { '200': { description: 'Audit verification result' } } } },
      '/v1/agents': {
        get: { summary: 'List 10+ specialized agents', responses: { '200': { description: 'Agents' } } },
        post: { summary: 'Register custom specialized agent', responses: { '200': { description: 'Agent' } } },
      },
      '/v1/agents/{agent_id}/run': { post: { summary: 'Execute a specific agent with task payload', responses: { '200': { description: 'Agent output' } } } },
      '/v1/agents/{agent_id}/execute-with-tools': { post: { summary: 'Run agent with allowed_tools policy enforcement', responses: { '200': { description: 'Agent & tool outputs' } } } },
      '/v1/agents/workflow': { post: { summary: 'Execute multi-agent delegation chain with human-gate checks', responses: { '200': { description: 'Chain execution result' } } } },
      '/v1/workflows': {
        get: { summary: 'List autonomous DAG workflows', responses: { '200': { description: 'Workflows' } } },
        post: { summary: 'Create and start autonomous DAG workflow', responses: { '200': { description: 'Workflow' } } },
      },
      '/v1/workflows/{workflow_id}/approve': { post: { summary: 'Approve human workflow gate and resume DAG', responses: { '200': { description: 'Updated workflow' } } } },
      '/v1/knowledge/semantic': { get: { summary: 'Vector cosine semantic RAG search', responses: { '200': { description: 'Ranked hits' } } } },
      '/v1/knowledge/ingest-document': { post: { summary: 'Chunk & vector-index text document', responses: { '200': { description: 'Ingested chunks' } } } },
      '/v1/knowledge/ingest-url': { post: { summary: 'SSRF-guarded URL knowledge ingestion', responses: { '200': { description: 'Ingested chunks' } } } },
      '/v1/knowledge/graph': { get: { summary: 'Knowledge graph triples snapshot', responses: { '200': { description: 'Graph' } } } },
      '/v1/tools': { get: { summary: 'List sandboxed plugin tools', responses: { '200': { description: 'Tools' } } } },
      '/v1/tools/{tool_id}/execute': { post: { summary: 'Execute schema-validated tool', responses: { '200': { description: 'Tool output' } } } },
      '/v1/workers/jobs': {
        get: { summary: 'List remote worker queue jobs', responses: { '200': { description: 'Jobs' } } },
        post: { summary: 'Enqueue job for remote worker lease', responses: { '200': { description: 'Enqueued job' } } },
      },
      '/v1/workers/{worker_id}/lease': { post: { summary: 'Lease next queued job for worker', responses: { '200': { description: 'Leased job or empty' } } } },
      '/v1/workers/{worker_id}/complete': { post: { summary: 'Complete or fail leased worker job', responses: { '200': { description: 'Updated job' } } } },
      '/v1/memory': {
        get: { summary: 'Query scoped memory intelligence', responses: { '200': { description: 'Memory entries' } } },
        post: { summary: 'Store scoped memory with optional TTL', responses: { '200': { description: 'Memory entry' } } },
      },
      '/v1/marketplace': { get: { summary: 'List Marketplace 2.0 catalog', responses: { '200': { description: 'Listings' } } } },
      '/v1/marketplace/{listing_id}/install': { post: { summary: 'Install security-reviewed marketplace item', responses: { '200': { description: 'Install record' } } } },
      '/v1/security/keys': {
        get: { summary: 'List RBAC API keys (hashes excluded)', responses: { '200': { description: 'Key metadata' } } },
        post: { summary: 'Issue scoped RBAC API key', responses: { '200': { description: 'Issued key' } } },
      },
      '/v1/metrics': { get: { summary: 'Observability & storage metrics snapshot', responses: { '200': { description: 'Metrics' } } } },
      '/v1/cluster/status': { get: { summary: 'Live SQLite & external backend cluster readiness probe', responses: { '200': { description: 'Cluster readiness snapshot' } } } },
      '/v1/cluster/schema': { get: { summary: 'PostgreSQL 16 + pgvector migration SQL schema', responses: { '200': { description: 'SQL schema' } } } },
      '/v1/events/recent': { get: { summary: 'Recent live system audit and workflow events', responses: { '200': { description: 'Recent events' } } } },
      '/v1/events/stream': { get: { summary: 'Real-time Server-Sent Events (SSE) system stream', responses: { '200': { description: 'text/event-stream' } } } },
      '/v1/admin/backup': { get: { summary: 'Export JSON backup snapshot of persistent SQLite state', responses: { '200': { description: 'Backup JSON' } } } },
      '/auth/register': { post: { summary: 'Register user and isolated organization tenant (JWT)', responses: { '201': { description: 'User, org, tokens' } } } },
      '/auth/login': { post: { summary: 'Authenticate user with email & password (JWT)', responses: { '200': { description: 'Session tokens' } } } },
      '/auth/token/refresh': { post: { summary: 'Rotate refresh token and issue fresh JWT pair', responses: { '200': { description: 'Rotated tokens' } } } },
      '/auth/refresh': { post: { summary: 'Alias for /auth/token/refresh', responses: { '200': { description: 'Rotated tokens' } } } },
      '/auth/logout': { post: { summary: 'Revoke active Bearer JWT session', responses: { '200': { description: 'Logged out' } } } },
      '/auth/me': { get: { summary: 'Get authenticated user & tenant profile', responses: { '200': { description: 'Current identity' } } } },
      '/auth/org': { get: { summary: 'Get current organization metadata', responses: { '200': { description: 'Organization' } } } },
      '/auth/org/members': {
        get: { summary: 'List organization members', responses: { '200': { description: 'Members' } } },
        post: { summary: 'Add member to organization (admin)', responses: { '201': { description: 'Member created' } } },
      },
      '/auth/oidc/providers': {
        get: { summary: 'List configured OIDC providers', responses: { '200': { description: 'Providers' } } },
        post: { summary: 'Register OIDC provider with JWKS / issuer validation (admin)', responses: { '201': { description: 'Provider' } } },
      },
      '/auth/oidc/login': { get: { summary: 'Generate PKCE + state OIDC authorization URL', responses: { '200': { description: 'Auth URL' } } } },
      '/auth/oidc/callback': { post: { summary: 'Verify OIDC id_token signature & provision tenant session', responses: { '200': { description: 'Session tokens' } } } },
      '/v1/workers/dlq': { get: { summary: 'List Dead-Letter Queue jobs for tenant', responses: { '200': { description: 'DLQ entries' } } } },
      '/v1/workers/dlq/{dlq_id}/requeue': { post: { summary: 'Requeue a dead-lettered job back into worker pool', responses: { '200': { description: 'Requeued job' } } } },
      '/v1/marketplace/{listing_id}/execute': { post: { summary: 'Execute security-reviewed plugin in WASM/worker sandbox', responses: { '200': { description: 'Sandbox result' } } } },
      '/v1/sandbox/wasm': { post: { summary: 'Run standalone WebAssembly module in resource-limited sandbox', responses: { '200': { description: 'WASM result' } } } },
      '/v1/sandbox/executions': { get: { summary: 'List tenant sandbox execution telemetry', responses: { '200': { description: 'Executions' } } } },
      '/metrics': { get: { summary: 'Prometheus 0.0.4 text exposition metrics', responses: { '200': { description: 'Prometheus metrics' } } } },
      '/v1/otel/spans': { get: { summary: 'Inspect recent OpenTelemetry spans and OTLP exporter state', responses: { '200': { description: 'Spans & exporter status' } } } },
      '/v1/embeddings': { post: { summary: 'Generate normalized neural embeddings (Gemini / Ollama / OpenAI / local)', responses: { '200': { description: 'Embedding vector' } } } },
      '/v1/knowledge/neo4j/sync': { post: { summary: 'Sync Knowledge & Evidence graph to Neo4j', responses: { '200': { description: 'Sync summary' } } } },
      '/v1/verification/nli': {
        get: { summary: 'List NLI claim-evidence verifications', responses: { '200': { description: 'NLI records' } } },
        post: { summary: 'Run NLI entailment/contradiction & SSRF-safe citation check', responses: { '200': { description: 'NLI verdict' } } },
      },
      '/v1/verification/nli/multi': {
        get: { summary: 'List multi-source NLI consensus runs', responses: { '200': { description: 'Multi-source NLI records' } } },
        post: { summary: 'Run multi-source NLI entailment pipeline with citation quality scoring', responses: { '200': { description: 'Consensus verdict' } } },
      },
      '/v1/uicp/keys': { get: { summary: 'List per-node Ed25519 signing keys', responses: { '200': { description: 'Signing keys' } } } },
      '/v1/uicp/keys/provision': { post: { summary: 'Provision per-node Ed25519 keypair or register public key', responses: { '201': { description: 'Provisioned key' } } } },
      '/v1/uicp/keys/{node_id}/rotate': { post: { summary: 'Rotate node Ed25519 signing key with configurable grace window', responses: { '200': { description: 'Rotated key' } } } },
      '/v1/uicp/keys/{key_id}': { delete: { summary: 'Revoke a node Ed25519 signing key', responses: { '200': { description: 'Revoked' } } } },
      '/v1/admin/retention/policies': {
        get: { summary: 'List tenant data retention TTL policies', responses: { '200': { description: 'Policies' } } },
        put: { summary: 'Create or update tenant data retention policy', responses: { '200': { description: 'Policy' } } },
      },
      '/v1/admin/retention/sweep': { post: { summary: 'Execute or dry-run automated TTL retention sweep', responses: { '200': { description: 'Sweep report' } } } },
      '/v1/admin/retention/runs': { get: { summary: 'List retention sweep execution history', responses: { '200': { description: 'Runs' } } } },
      '/v1/admin/tenants/{tenant_id}/purge': { post: { summary: 'GDPR/Offboarding full tenant data purge with explicit confirmation', responses: { '200': { description: 'Purge summary' } } } },
      '/v1/blueprint': { get: { summary: 'Get IUIN Master Blueprint & UAMIE capability manifest', responses: { '200': { description: 'Blueprint manifest' } } } },
      '/v1/nodes': {
        get: { summary: 'Discover nodes (filterable by node_type, status, capability, domain, protocol_version)', responses: { '200': { description: 'Nodes list' } } },
        post: { summary: 'Register a Universal Node', responses: { '200': { description: 'Registered node' } } },
      },
      '/v1/nodes/{node_id}/capabilities': { get: { summary: 'List declared capabilities for a node', responses: { '200': { description: 'Node capabilities' } } } },
      '/v1/capabilities': {
        get: { summary: 'List registered network capabilities', responses: { '200': { description: 'Capabilities' } } },
        post: { summary: 'Register capability schema', responses: { '200': { description: 'Capability created' } } },
      },
      '/v1/mesh/traverse': { post: { summary: 'Traverse governed Universal Node Mesh pathways', responses: { '200': { description: 'Mesh traversal result' } } } },
      '/v1/uicp/send': { post: { summary: 'Send signed UICP 0.1/0.2 message envelope with replay protection', responses: { '200': { description: 'UICP delivery receipt' } } } },
      '/v1/tasks/{task_id}/results': { get: { summary: 'Fetch structured results & comparison matrix for task', responses: { '200': { description: 'Task results' } } } },
      '/v1/tasks/{task_id}/cancel': { post: { summary: 'Cancel an active task execution', responses: { '200': { description: 'Cancelled status' } } } },
      '/v1/uamie/plan': { post: { summary: 'Generate standalone UAMIE v1.0 multi-department execution plan', responses: { '200': { description: 'UAMIE plan' } } } },
      '/v1/knowledge/documents': { post: { summary: 'Document 04 alias to ingest knowledge document', responses: { '200': { description: 'Ingested record' } } } },
      '/v1/knowledge/search': { get: { summary: 'Unified keyword or semantic knowledge search', responses: { '200': { description: 'Search results' } } } },
      '/v1/verification/requests': { post: { summary: 'Create human/automated verification request', responses: { '200': { description: 'Verification request' } } } },
      '/v1/verification/{verification_id}/review': { post: { summary: 'Submit expert verification decision', responses: { '200': { description: 'Reviewed verification' } } } },
      '/v1/domains': {
        get: { summary: 'List 20+ specialized & universal domain nodes', responses: { '200': { description: 'Domains' } } },
        post: { summary: 'Register custom domain intelligence node', responses: { '200': { description: 'Domain registered' } } },
      },
      '/v1/domains/{domain_key}/evaluate': { post: { summary: 'Evaluate objective using a domain specialist node', responses: { '200': { description: 'Domain evaluation' } } } },
      '/v1/artifacts': {
        get: { summary: 'List persisted S3/local task deliverables & artifacts', responses: { '200': { description: 'Artifacts' } } },
        post: { summary: 'Persist artifact payload to S3 or local object storage', responses: { '201': { description: 'Artifact metadata' } } },
      },
    },
  };
}

export function createApp(options?: { regionId?: string }) {
  const settings = getSettings();
  const capturedRegionId = options?.regionId || process.env.MULTI_REGION_ID?.trim() || 'us-central1';
  const app = express();
  app.set('trust proxy', 1);

  registerJwtVerifier((tok) => verifyJwt(tok, 'access'));

  const tenantIdOf = (req: Request): string => req.auth?.tenant_id || 'default';

  // Security headers (iframe-compatible for AI Studio preview)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginResourcePolicy: false,
    })
  );

  // Safe CORS policy: never combine wildcard '*' with credentials: true
  const hasWildcardCors = settings.cors_origins.includes('*');
  app.use(
    cors({
      origin: hasWildcardCors ? true : settings.cors_origins,
      credentials: !hasWildcardCors,
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(observabilityMiddleware);

  // API v2, /api/v1, and /v1/auth compatibility aliases
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.url.startsWith('/v2/')) {
      req.url = '/v1/' + req.url.slice(4);
    } else if (req.url.startsWith('/api/v1/')) {
      req.url = '/v1/' + req.url.slice(8);
    }
    if (req.url.startsWith('/v1/auth/')) {
      req.url = '/auth/' + req.url.slice(9);
    }
    next();
  });

  if (process.env.NODE_ENV !== 'test') {
    const apiLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 240,
      standardHeaders: true,
      legacyHeaders: false,
      message: { detail: 'Too many requests; rate limit exceeded' },
    });
    app.use('/v1', apiLimiter);
    app.use('/auth', apiLimiter);
  }

  // ---------- System & Observability Endpoints ----------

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
      ],
      region: capturedRegionId,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', (_req: Request, res: Response) => {
    let storageOk = false;
    let storageDetail: any = null;
    try {
      storageDetail = getStorageStatus();
      storageOk = true;
    } catch (err: any) {
      storageDetail = { error: err.message };
    }
    res.status(storageOk ? 200 : 503).json({
      status: storageOk ? 'ready' : 'degraded',
      version: settings.version,
      environment: settings.environment,
      mock_mode: settings.mock_mode,
      gemini_configured: isGeminiConfigured(),
      authentication_required: isAuthRequired(),
      checks: { application: 'ok', sqlite_storage: storageOk ? 'ok' : 'error' },
      storage: storageDetail,
    });
  });

  app.get('/openapi.json', (_req: Request, res: Response) => {
    res.json(buildOpenApiSpec(settings.version));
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
  <title>IUIN Core API Documentation</title>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: #0b1020; color: #e2e8f0; padding: 32px; }
    .wrap { max-width: 960px; margin: 0 auto; }
    h1 { font-size: 1.5rem; margin: 0 0 6px; }
    .meta { color: #94a3b8; font-size: 0.9rem; margin-bottom: 24px; }
    .meta a { color: #38bdf8; text-decoration: none; }
    .endpoint { background: #131a2e; border: 1px solid #24304d; border-radius: 8px; padding: 12px 16px; margin-bottom: 10px; }
    .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .method { font-weight: 700; font-size: 0.75rem; padding: 3px 8px; border-radius: 4px; text-transform: uppercase; background: #1e293b; color: #38bdf8; }
    .method.post { color: #34d399; }
    .path { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.95rem; color: #f8fafc; }
    .summary { color: #94a3b8; font-size: 0.88rem; margin-top: 6px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>IUIN Core — OpenAPI Reference</h1>
    <div class="meta">Self-contained documentation viewer · Raw spec: <a href="/openapi.json">/openapi.json</a></div>
    <div id="api-list">Loading specification...</div>
  </div>
  <script>
    fetch('/openapi.json')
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
  </script>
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

  app.get('/v1/admin/backup', rbacGuard('admin'), (req: Request, res: Response) => {
    const snapshot = exportDatabaseBackupSnapshot();
    getAuditLog().record(req.auth?.actor_id || 'admin', 'BACKUP_EXPORTED', 'sqlite', 'Exported system backup snapshot');
    res.json(snapshot);
  });

  // Stage E4: Automated Retention Policies & Tenant Purge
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

  // ---------- Track 1 (Phase 21.2): OIDC / JWT User & Organization Authentication ----------

  app.post('/auth/register', async (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email().max(180),
      password: z.string().min(8).max(160),
      display_name: z.string().min(1).max(80).optional(),
      org_name: z.string().min(2).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const result = await registerUserAndOrg(parsed.data);
      getAuditLog().record(
        result.user.user_id,
        'USER_REGISTERED',
        result.organization.org_id,
        `Registered user '${result.user.email}' and organization '${result.organization.name}'`,
        'public',
        result.user.tenant_id
      );
      res.status(201).json(result);
    } catch (err: any) {
      const msg = err?.message || 'Registration failed';
      res.status(msg.includes('already exists') ? 409 : 400).json({ detail: msg });
    }
  });

  app.post('/auth/login', async (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: 'Valid email and password required' });
    }
    try {
      const session = await loginWithPassword(parsed.data.email, parsed.data.password);
      getAuditLog().record(
        session.user.user_id,
        'USER_LOGIN',
        session.user.user_id,
        `Password login succeeded`,
        'public',
        session.user.tenant_id
      );
      res.json(session);
    } catch (err: any) {
      res.status(401).json({ detail: err?.message || 'Authentication failed' });
    }
  });

  const handleRefreshToken = async (req: Request, res: Response) => {
    const refreshToken = String(req.body?.refresh_token || '').trim();
    const claims = verifyJwt(refreshToken, 'refresh');
    if (!claims) {
      return res.status(401).json({ detail: 'Invalid, expired, or revoked refresh token' });
    }
    const user = getUserById(claims.sub);
    if (!user || user.status !== 'active') {
      return res.status(401).json({ detail: 'User account not active' });
    }
    await revokeToken(claims.jti, new Date(claims.exp * 1000).toISOString());
    res.json({
      user,
      ...issueSessionTokens(user),
    });
  };

  app.post('/auth/token/refresh', handleRefreshToken);
  app.post('/auth/refresh', handleRefreshToken);

  app.post('/auth/logout', rbacGuard(), async (req: Request, res: Response) => {
    const futureExp = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    if (req.auth?.jti) {
      await revokeToken(req.auth.jti, futureExp);
    }
    const refreshToken = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token.trim() : '';
    if (refreshToken) {
      const refClaims = verifyJwt(refreshToken, 'refresh');
      if (refClaims && (!req.auth?.user_id || refClaims.sub === req.auth.user_id)) {
        await revokeToken(refClaims.jti, new Date(refClaims.exp * 1000).toISOString());
      }
    }
    res.json({ logged_out: true });
  });

  app.get('/auth/me', rbacGuard(), (req: Request, res: Response) => {
    const user = req.auth?.user_id ? getUserById(req.auth.user_id) || null : null;
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    const organization = getOrganization(orgId) || null;
    res.json({
      auth: req.auth,
      user,
      organization,
    });
  });

  app.get('/auth/org', rbacGuard('readonly'), (req: Request, res: Response) => {
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    const org = getOrganization(orgId);
    if (!org) {
      return res.json({ org_id: orgId, slug: orgId, name: 'Tenant Organization', plan: 'community' });
    }
    res.json(org);
  });

  app.get('/auth/org/members', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(listOrgMembers(tenantIdOf(req)));
  });

  app.post('/auth/org/members', rbacGuard('admin'), async (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email().max(180),
      password: z.string().min(8).max(160),
      display_name: z.string().min(1).max(80).optional(),
      role: z.enum(['admin', 'operator', 'reviewer', 'node', 'readonly']),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    try {
      const member = await addMemberToOrg({
        org_id: orgId,
        ...parsed.data,
      });
      getAuditLog().record(
        req.auth?.actor_id || 'admin',
        'ORG_MEMBER_ADDED',
        member.user_id,
        `Added ${member.email} as ${member.role}`,
        'public',
        member.tenant_id
      );
      res.status(201).json(member);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Failed to add member' });
    }
  });

  app.patch('/auth/org/members/:user_id/role', rbacGuard('admin'), async (req: Request, res: Response) => {
    const role = String(req.body?.role || '') as RbacRole;
    if (!['admin', 'operator', 'reviewer', 'node', 'readonly'].includes(role)) {
      return res.status(400).json({ detail: 'Valid role required' });
    }
    const updated = await updateMemberRole(tenantIdOf(req), req.params.user_id, role);
    if (!updated) return res.status(404).json({ detail: 'Organization member not found' });
    getAuditLog().record(
      req.auth?.actor_id || 'admin',
      'ORG_MEMBER_ROLE_UPDATED',
      updated.user_id,
      `Updated role to ${role}`,
      'public',
      tenantIdOf(req)
    );
    res.json(updated);
  });

  app.get('/auth/oidc/providers', (req: Request, res: Response) => {
    const orgId = typeof req.query.org_id === 'string' && req.query.org_id.trim() ? req.query.org_id.trim() : undefined;
    res.json(listOidcProviders(orgId));
  });

  app.post('/auth/oidc/providers', rbacGuard('admin'), async (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(2).max(80),
      issuer_url: z.string().url().max(300),
      client_id: z.string().min(2).max(160),
      authorization_endpoint: z.string().url().optional(),
      token_endpoint: z.string().url().optional(),
      jwks_uri: z.string().url().optional(),
      public_jwks: z.array(z.record(z.string(), z.any())).optional(),
      default_role: z.enum(['admin', 'operator', 'reviewer', 'node', 'readonly']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    try {
      const provider = await registerOidcProvider({
        ...parsed.data,
        org_id: orgId,
      });
      getAuditLog().record(
        req.auth?.actor_id || 'admin',
        'OIDC_PROVIDER_REGISTERED',
        provider.provider_id,
        `Registered OIDC provider '${provider.name}'`,
        'public',
        orgId
      );
      res.status(201).json(provider);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Invalid OIDC provider configuration' });
    }
  });

  app.get('/auth/oidc/login', (req: Request, res: Response) => {
    const providerId = String(req.query.provider_id || '').trim();
    const redirectUri = String(req.query.redirect_uri || 'http://127.0.0.1:3000/auth/oidc/callback').trim();
    const provider = getOidcProvider(providerId);
    if (!provider || !provider.enabled) {
      return res.status(404).json({ detail: 'OIDC provider not found or disabled' });
    }
    const authParams = buildOidcAuthUrl(provider, redirectUri);
    res.json({
      provider_id: provider.provider_id,
      ...authParams,
    });
  });

  app.post('/auth/oidc/callback', async (req: Request, res: Response) => {
    const schema = z.object({
      provider_id: z.string().min(2),
      id_token: z.string().min(10),
      nonce: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: 'provider_id and id_token are required' });
    }
    try {
      const session = await verifyOidcIdTokenAndProvision(
        parsed.data.provider_id,
        parsed.data.id_token,
        parsed.data.nonce
      );
      getAuditLog().record(
        session.user.user_id,
        'OIDC_LOGIN',
        parsed.data.provider_id,
        `Authenticated via OIDC provider ${parsed.data.provider_id}`,
        'public',
        session.user.tenant_id
      );
      res.json(session);
    } catch (err: any) {
      res.status(401).json({ detail: err?.message || 'OIDC verification failed' });
    }
  });

  // ---------- Phase 1 & UAMIE: Tasks ----------

  const taskSchema = z.object({
    title: z.string().min(1).max(300),
    question: z.string().min(1).max(8000).optional(),
    description: z.string().min(1).max(8000).optional(),
    input: z.record(z.string(), z.any()).optional(),
    execution_policy: z
      .object({
        parallel: z.boolean().optional(),
        human_review: z.boolean().optional(),
        async: z.boolean().optional(),
        selection_strategy: z.enum(['balanced', 'quality', 'latency', 'cost']).optional(),
      })
      .optional(),
    context: z.string().max(5000).optional(),
    constraints: z.array(z.string().max(300)).max(25).optional(),
    professions: z.array(z.string().max(120)).max(20).optional(),
    target_domains: z.array(z.string().max(80)).max(20).optional(),
    target_departments: z.array(z.string().max(120)).max(10).optional(),
    additional_requirements: z.string().max(3000).optional(),
    available_resources: z.string().max(3000).optional(),
    execution_mode: z.enum(['gemini', 'mock', 'external']).optional(),
    selection_strategy: z.enum(['balanced', 'quality', 'latency', 'cost']).optional(),
    async: z.boolean().optional(),
    enable_uamie: z.boolean().optional(),
    output_format: z.string().max(80).optional(),
    use_agents: z.boolean().optional(),
    ingest_knowledge: z.boolean().optional(),
    use_domains: z.boolean().optional(),
    use_distributed: z.boolean().optional(),
    idempotency_key: z.string().max(128).optional(),
  });

  app.get('/v1/tasks', rbacGuard('readonly'), async (req: Request, res: Response) => {
    res.json(await listTasksAsync(tenantIdOf(req)));
  });

  app.get('/v1/tasks/:task_id', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const report = await getTaskAsync(req.params.task_id, tenantIdOf(req));
    if (!report) return res.status(404).json({ detail: 'Task not found' });
    res.json({ task_id: report.task_id, status: report.status, report });
  });

  app.post('/v1/tasks/:task_id/cancel', rbacGuard('operator'), (req: Request, res: Response) => {
    const updated = cancelTask(req.params.task_id, tenantIdOf(req));
    if (!updated) return res.status(404).json({ detail: 'Task not found' });
    res.json({ task_id: updated.task_id, status: updated.status, report: updated });
  });

  app.get('/v1/tasks/:task_id/results', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const report = await getTaskAsync(req.params.task_id, tenantIdOf(req));
    if (!report) return res.status(404).json({ detail: 'Task not found' });
    res.json({
      task_id: report.task_id,
      status: report.status,
      human_review_status: report.human_review_status,
      final_outcome: report.final_outcome || null,
      model_results: report.model_results,
      domain_results: report.domain_results || [],
      comparison: report.comparison || null,
      verification_notes: report.verification_notes,
      reproducibility: report.reproducibility || null,
    });
  });

  app.get('/v1/tasks/:task_id/export/docx', rbacGuard('readonly'), async (req: Request, res: Response) => {
    try {
      const tenantId = tenantIdOf(req);
      const report = await getTaskAsync(req.params.task_id, tenantId);
      if (!report) return res.status(404).json({ detail: 'Task not found' });
      const buffer = await generateReportDocx(report);
      if (req.query.persist === 'true') {
        const artifact = await putArtifact({
          task_id: report.task_id,
          tenant_id: tenantId,
          kind: 'task_export_docx',
          filename: `IUIN-Report-${report.task_id}.docx`,
          content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          data: buffer,
        });
        res.setHeader('X-Artifact-Id', artifact.artifact_id);
        res.setHeader('X-Artifact-Backend', artifact.storage_backend);
      }
      getAuditLog().record('tool-docgen-001', 'EXPORT_DOCX', report.task_id, `Generated DOCX deliverable (${buffer.length} bytes)`, 'public', tenantId);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="IUIN-Report-${report.task_id}.docx"`);
      res.send(buffer);
    } catch (err: any) {
      res.status(500).json({ detail: err.message || String(err) });
    }
  });

  app.get('/v1/tasks/:task_id/export/pdf', rbacGuard('readonly'), async (req: Request, res: Response) => {
    try {
      const tenantId = tenantIdOf(req);
      const report = await getTaskAsync(req.params.task_id, tenantId);
      if (!report) return res.status(404).json({ detail: 'Task not found' });
      const buffer = await generateReportPdf(report);
      if (req.query.persist === 'true') {
        const artifact = await putArtifact({
          task_id: report.task_id,
          tenant_id: tenantId,
          kind: 'task_export_pdf',
          filename: `IUIN-Report-${report.task_id}.pdf`,
          content_type: 'application/pdf',
          data: buffer,
        });
        res.setHeader('X-Artifact-Id', artifact.artifact_id);
        res.setHeader('X-Artifact-Backend', artifact.storage_backend);
      }
      getAuditLog().record('tool-docgen-001', 'EXPORT_PDF', report.task_id, `Generated PDF deliverable (${buffer.length} bytes)`, 'public', tenantId);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="IUIN-Report-${report.task_id}.pdf"`);
      res.send(buffer);
    } catch (err: any) {
      res.status(500).json({ detail: err.message || String(err) });
    }
  });

  app.post('/v1/tasks/:task_id/artifacts', rbacGuard('operator'), async (req: Request, res: Response) => {
    const tenantId = tenantIdOf(req);
    const report = await getTaskAsync(req.params.task_id, tenantId);
    if (!report) return res.status(404).json({ detail: 'Task not found' });
    const format = String(req.body?.format || 'pdf').toLowerCase() === 'docx' ? 'docx' : 'pdf';
    const buffer = format === 'docx' ? await generateReportDocx(report) : await generateReportPdf(report);
    const artifact = await putArtifact({
      task_id: report.task_id,
      tenant_id: tenantId,
      kind: `task_export_${format}`,
      filename: `IUIN-Report-${report.task_id}.${format}`,
      content_type:
        format === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
      data: buffer,
    });
    res.status(201).json(artifact);
  });

  app.post('/v1/tasks', rbacGuard('operator'), async (req: Request, res: Response) => {
    const parsed = taskSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        detail: 'Invalid task payload',
        errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid task request',
          details: parsed.error.issues.map((i) => ({
            field: i.path.join('.') || 'body',
            reason: i.message,
          })),
          request_id: (req.headers['x-request-id'] as string) || `req-${Date.now()}`,
        },
      });
    }
    const body = parsed.data;
    const resolvedQuestion = (
      body.question ||
      body.description ||
      (body.input ? JSON.stringify(body.input) : '')
    ).trim();
    if (!resolvedQuestion) {
      return res.status(400).json({
        detail: 'Invalid task payload: question or description is required',
        errors: ['question: Required field'],
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid task request',
          details: [{ field: 'question', reason: 'question or description is required' }],
          request_id: (req.headers['x-request-id'] as string) || `req-${Date.now()}`,
        },
      });
    }
    const resolvedContext =
      body.context ||
      (body.input
        ? Object.entries(body.input)
            .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
            .join('; ')
        : undefined);
    try {
      const idempotencyKey = (req.headers['idempotency-key'] as string | undefined) || body.idempotency_key || null;
      const runAsync = body.async === true || body.execution_policy?.async === true;
      const selectionStrategy = body.selection_strategy || body.execution_policy?.selection_strategy;
      const taskRequest = {
        title: body.title,
        question: resolvedQuestion,
        context: resolvedContext,
        constraints: body.constraints || [],
        professions: body.professions || [],
        target_domains: body.target_domains || [],
        target_departments: body.target_departments || [],
        additional_requirements: body.additional_requirements,
        available_resources: body.available_resources,
        execution_mode: body.execution_mode,
        selection_strategy: selectionStrategy,
        async: runAsync,
        enable_uamie: body.enable_uamie !== false,
        output_format: body.output_format || 'structured_research_report',
        use_agents: body.use_agents !== false,
        ingest_knowledge: body.ingest_knowledge !== false,
        use_domains: body.use_domains !== false,
        use_distributed: body.use_distributed !== false,
      };

      if (runAsync) {
        const accepted = await submitCollaborativeTaskAsync(taskRequest, idempotencyKey, tenantIdOf(req));
        const isDoneReplay = accepted.deduplicated && accepted.report && accepted.report.status !== 'running';
        return res.status(isDoneReplay ? 200 : 202).json({
          task_id: accepted.task_id,
          status: accepted.status,
          deduplicated: accepted.deduplicated,
          created_at: accepted.created_at,
          links: {
            self: `/api/v1/tasks/${accepted.task_id}`,
            results: `/api/v1/tasks/${accepted.task_id}/results`,
            events: `/api/v1/events/stream?task_id=${accepted.task_id}`,
          },
          message: isDoneReplay
            ? 'Returned deduplicated task report for Idempotency-Key.'
            : 'Collaborative task accepted for asynchronous execution. Stream live progress via links.events.',
          ...(accepted.report ? { report: accepted.report } : {}),
        });
      }

      const { report, deduplicated } = await runCollaborativeTask(
        taskRequest,
        idempotencyKey,
        tenantIdOf(req)
      );
      res.json({
        task_id: report.task_id,
        status: report.status,
        deduplicated,
        created_at: report.created_at,
        links: {
          self: `/api/v1/tasks/${report.task_id}`,
          results: `/api/v1/tasks/${report.task_id}/results`,
        },
        message: deduplicated
          ? 'Returned deduplicated task report for Idempotency-Key.'
          : 'Collaborative task completed (IUIN Core + UAMIE v1.0). Review verification notes carefully.',
        report,
      });
    } catch (err: any) {
      const statusCode = err?.status || (String(err?.message || '').includes('GEMINI_API_KEY') ? 400 : 500);
      res.status(statusCode).json({ detail: err.message || String(err) });
    }
  });

  // ---------- Phase 9: Universal AI Model Hub ----------

  app.get('/v1/models', rbacGuard('readonly'), (req: Request, res: Response) => {
    const hub = getModelHub();
    res.json(
      hub.list({
        provider: req.query.provider as any,
        capability: req.query.capability as string | undefined,
      })
    );
  });

  app.post('/v1/models', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      display_name: z.string().min(2).max(120),
      provider: z.enum(['gemini', 'openai_compatible', 'ollama', 'mock']),
      model_name: z.string().min(1).max(120),
      node_id: z.string().max(80).optional(),
      base_url: z.string().url().optional(),
      capabilities: z.array(z.string()).optional(),
      cost_per_1k_tokens: z.number().min(0).optional(),
      quality_score: z.number().min(0).max(1).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const created = getModelHub().register(parsed.data);
      res.json(created);
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.post('/v1/models/select', rbacGuard('readonly'), (req: Request, res: Response) => {
    const body = req.body || {};
    const selected = getModelHub().selectModels({
      strategy: body.strategy || 'balanced',
      capability: body.capability,
      count: body.count,
    });
    res.json({ strategy: body.strategy || 'balanced', models: selected });
  });

  app.get('/v1/models/telemetry', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100));
    res.json(getModelHub().getTelemetry(undefined, limit));
  });

  app.get('/v1/models/:model_id/telemetry', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100));
    res.json(getModelHub().getTelemetry(req.params.model_id, limit));
  });

  app.post('/v1/models/:model_id/benchmark', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const bench = await getModelHub().benchmark(req.params.model_id);
      res.json(bench);
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // ---------- Phase 2 & 21: Node Registry, UICP & Security ----------

  app.get('/v1/nodes', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const reg = getNodeRegistry();
    res.json(
      await reg.listAsync({
        node_type: req.query.node_type as NodeType | undefined,
        status: req.query.status as NodeStatus | undefined,
        capability: req.query.capability as string | undefined,
        domain: req.query.domain as string | undefined,
        protocol_version: req.query.protocol_version as string | undefined,
        tenant_id: tenantIdOf(req),
      })
    );
  });

  app.post('/v1/nodes', rbacGuard('operator'), (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.name) return res.status(400).json({ detail: 'Node name is required' });
    const nodeType = body.node_type || NodeType.AI_MODEL;
    if (!Object.values(NodeType).includes(nodeType)) {
      return res.status(400).json({ detail: `Invalid node_type. Allowed: ${Object.values(NodeType).join(', ')}` });
    }
    res.json(
      getNodeRegistry().register(
        {
          name: body.name,
          node_type: nodeType,
          version: body.version || '1.0.0',
          description: body.description || '',
          capabilities: body.capabilities || [],
          endpoints: body.endpoints || {},
        },
        tenantIdOf(req)
      )
    );
  });

  app.get('/v1/nodes/:node_id', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const node = await getNodeRegistry().getAsync(req.params.node_id, tenantIdOf(req));
    if (!node) return res.status(404).json({ detail: 'Node not found' });
    res.json(node);
  });

  app.patch('/v1/nodes/:node_id', rbacGuard('operator'), (req: Request, res: Response) => {
    const nextStatus = String(req.body?.status || '').toLowerCase() as NodeStatus;
    if (!Object.values(NodeStatus).includes(nextStatus)) {
      return res.status(400).json({ detail: `Invalid status. Allowed: ${Object.values(NodeStatus).join(', ')}` });
    }
    const updated = getNodeRegistry().updateStatus(
      req.params.node_id,
      nextStatus,
      req.auth?.actor_id || 'human-expert-001',
      tenantIdOf(req)
    );
    if (!updated) return res.status(404).json({ detail: 'Node not found' });
    res.json(updated);
  });

  app.delete('/v1/nodes/:node_id', rbacGuard('admin'), (req: Request, res: Response) => {
    const removed = getNodeRegistry().remove(req.params.node_id, req.auth?.actor_id || 'human-expert-001', tenantIdOf(req));
    if (!removed) return res.status(404).json({ detail: 'Node not found' });
    res.json({ deleted: true, node_id: req.params.node_id });
  });

  app.post('/v1/nodes/:node_id/heartbeat', rbacGuard('node'), (req: Request, res: Response) => {
    const node = getNodeRegistry().heartbeat(req.params.node_id, tenantIdOf(req));
    if (!node) return res.status(404).json({ detail: 'Node not found' });
    res.json({ node_id: node.node_id, status: node.status, last_heartbeat: node.last_heartbeat || '' });
  });

  app.get('/v1/nodes/:node_id/capabilities', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const node = await getNodeRegistry().getAsync(req.params.node_id, tenantIdOf(req));
    if (!node) return res.status(404).json({ detail: 'Node not found' });
    const capReg = getCapabilityRegistry();
    res.json({
      node_id: node.node_id,
      capabilities: node.capabilities,
      schemas: node.capabilities.map((cap) => capReg.get(cap) || { name: cap, version: '1.0', status: 'declared' }),
    });
  });

  app.get('/v1/network', rbacGuard('readonly'), (req: Request, res: Response) => {
    getDomainRouter();
    const meshSummary = syncAllPlatformNodesAndConnections();
    res.json({
      ...getNodeRegistry().getGraphSnapshot(tenantIdOf(req)),
      mesh_summary: meshSummary,
    });
  });

  app.post('/v1/network/wire-all', rbacGuard('operator'), (_req: Request, res: Response) => {
    const drouter = getDomainRouter();
    drouter.ensureDomainGraphConnections();
    const mesh = syncAllPlatformNodesAndConnections();
    res.json({
      status: 'wired',
      total_nodes: mesh.total_nodes,
      total_connections: mesh.total_connections,
      newly_created: mesh.newly_created,
      synced_categories: mesh.synced_categories,
      by_type: mesh.by_type,
      departments: FIVE_DEPARTMENTS.length,
      domains: drouter.listDomains().length,
    });
  });

  app.get('/v1/departments', rbacGuard('readonly'), (_req: Request, res: Response) => res.json(FIVE_DEPARTMENTS));

  app.get('/v1/blueprint', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json({
      version: '2.0',
      master_blueprint_version: '1.0',
      vision:
        'Build an open-source collaborative intelligence infrastructure connecting independent AI models, humans, specialized agents, domain experts, research systems, and distributed computing resources.',
      core_principle:
        'One Universal Network + Multiple Independent Intelligence Systems + Shared Knowledge + Verifiable Collaboration.',
      foundational_decisions: FOUNDATIONAL_DECISIONS,
      core_objectives: CORE_OBJECTIVES,
      departments: FIVE_DEPARTMENTS,
      governance_offices: GOVERNANCE_OFFICES,
      technical_layers: TWELVE_TECHNICAL_LAYERS,
      uicp_modules: UICP_MODULES,
      roadmap_phases: SIX_ROADMAP_PHASES,
      engineering_roadmap: ENGINEERING_ROADMAP_PHASES,
      proposed_stack: PROPOSED_TECH_STACK,
      domain_node_template: UNIVERSAL_DOMAIN_NODE_TEMPLATE,
      model_collaboration_modules: MODEL_COLLABORATION_MODULES,
      agent_categories: AGENT_CATEGORIES,
      central_intelligence_office_roles: CENTRAL_INTELLIGENCE_OFFICE_ROLES,
      uamie_execution_stages: UAMIE_EXECUTION_STAGES,
      completion_matrix: ENGINEERING_COMPLETION_MATRIX,
    });
  });

  app.get('/v1/audit', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    res.json(await getAuditLog().listAsync(limit, tenantIdOf(req)));
  });

  app.get('/v1/audit/verify', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getAuditLog().verifyChain(tenantIdOf(req)));
  });

  app.get('/v1/connections', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getNodeRegistry().listConnections(req.query.node_id as string | undefined));
  });

  app.post('/v1/connections', rbacGuard('operator'), (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.source_node_id || !body.target_node_id) {
      return res.status(400).json({ detail: 'source_node_id and target_node_id are required' });
    }
    const conn = getNodeRegistry().connect(
      body.source_node_id,
      body.target_node_id,
      body.relation_type || 'collaborates_with',
      Array.isArray(body.permissions) ? body.permissions : ['execute', 'submit_result', 'read_evidence']
    );
    if (!conn) return res.status(404).json({ detail: 'Source or target node not found' });
    res.json(conn);
  });

  app.delete('/v1/connections/:connection_id', rbacGuard('admin'), (req: Request, res: Response) => {
    const removed = getNodeRegistry().disconnect(req.params.connection_id);
    if (!removed) return res.status(404).json({ detail: 'Connection not found' });
    res.json({ deleted: true, connection_id: req.params.connection_id });
  });

  app.get('/v1/capabilities', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getCapabilityRegistry().list());
  });

  app.post('/v1/capabilities', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(2).max(120),
      version: z.string().max(30).optional(),
      description: z.string().max(1000).optional(),
      input_formats: z.array(z.string()).optional(),
      output_formats: z.array(z.string()).optional(),
      supported_operations: z.array(z.string()).optional(),
      resource_requirements: z.record(z.string(), z.any()).optional(),
      security_permissions: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(getCapabilityRegistry().register(parsed.data));
  });

  app.post('/v1/uicp/validate', rbacGuard('readonly'), (req: Request, res: Response) => {
    const body = req.body || {};
    const message = body.message || body;
    res.json(
      validateEnvelope(message, {
        checkReplay: body.check_replay === true,
        verifySignature: body.verify_signature === true,
        verifyTimestamp: body.verify_timestamp === true,
        maxAgeSeconds: typeof body.max_age_seconds === 'number' ? body.max_age_seconds : undefined,
        requireEd25519: body.require_ed25519 === true,
      })
    );
  });

  app.post('/v1/uicp/sign', rbacGuard('operator'), (req: Request, res: Response) => {
    const body = req.body || {};
    const msg = body.message || body;
    const baseCheck = validateEnvelope(msg);
    if (!baseCheck.valid) return res.status(400).json(baseCheck);
    try {
      const alg = body.algorithm === 'Ed25519' ? 'Ed25519' : 'HMAC-SHA256';
      res.json(
        signEnvelope(msg, {
          algorithm: alg,
          key_id: typeof body.key_id === 'string' ? body.key_id : undefined,
          private_key_pem: typeof body.private_key_pem === 'string' ? body.private_key_pem : undefined,
          tenant_id: tenantIdOf(req),
        })
      );
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'UICP signing failed' });
    }
  });

  app.get('/v1/uicp/keys', rbacGuard('readonly'), (req: Request, res: Response) => {
    const nodeId = typeof req.query.node_id === 'string' ? req.query.node_id : undefined;
    res.json(listNodeEd25519Keys({ node_id: nodeId, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/uicp/keys/provision', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      node_id: z.string().min(2).max(120),
      public_key_pem: z.string().max(4000).optional(),
      expires_in_days: z.number().int().min(1).max(3650).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const created = provisionNodeEd25519Key(parsed.data.node_id, {
        tenant_id: tenantIdOf(req),
        public_key_pem: parsed.data.public_key_pem,
        expires_in_days: parsed.data.expires_in_days,
        actor_id: req.auth?.actor_id || 'operator',
      });
      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Failed to provision Ed25519 key' });
    }
  });

  app.post('/v1/uicp/keys/:node_id/rotate', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      public_key_pem: z.string().max(4000).optional(),
      grace_period_seconds: z.number().int().min(0).max(86400 * 30).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const rotated = rotateNodeEd25519Key(req.params.node_id, {
        tenant_id: tenantIdOf(req),
        public_key_pem: parsed.data.public_key_pem,
        grace_period_seconds: parsed.data.grace_period_seconds,
        actor_id: req.auth?.actor_id || 'operator',
      });
      res.json(rotated);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Failed to rotate Ed25519 key' });
    }
  });

  app.delete('/v1/uicp/keys/:key_id', rbacGuard('admin'), (req: Request, res: Response) => {
    const ok = revokeNodeEd25519Key(req.params.key_id, tenantIdOf(req), req.auth?.actor_id || 'admin');
    if (!ok) return res.status(404).json({ detail: 'Node Ed25519 key not found' });
    res.json({ revoked: true, key_id: req.params.key_id });
  });

  app.post('/v1/uicp/task-request', rbacGuard('operator'), (req: Request, res: Response) => {
    const title = (req.query.title as string) || req.body?.title || 'Default Title';
    const description = (req.query.description as string) || req.body?.description || 'Default Description';
    const sourceNodeId = (req.query.source_node_id as string) || req.body?.source_node_id || 'node-user-001';
    const targetNodeId = (req.query.target_node_id as string) || req.body?.target_node_id || null;
    res.json(createTaskRequest(sourceNodeId, targetNodeId, title, description));
  });

  // Phase 21: RBAC API Key Management & Prompt Injection Scanner
  app.get('/v1/security/keys', rbacGuard('admin'), (req: Request, res: Response) => {
    res.json(listApiKeys(tenantIdOf(req)));
  });

  app.post('/v1/security/keys', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      role: z.enum(['admin', 'operator', 'reviewer', 'node', 'readonly']),
      label: z.string().min(2).max(80),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid role and label required' });
    const tenantId = tenantIdOf(req);
    const issued = issueApiKey(parsed.data.role as RbacRole, parsed.data.label, tenantId);
    getAuditLog().record(req.auth?.actor_id || 'admin', 'API_KEY_ISSUED', issued.key_id, `Role=${issued.role}`, 'public', tenantId);
    res.json(issued);
  });

  app.delete('/v1/security/keys/:key_id', rbacGuard('admin'), (req: Request, res: Response) => {
    const tenantId = tenantIdOf(req);
    const ok = revokeApiKey(req.params.key_id, tenantId);
    if (!ok) return res.status(404).json({ detail: 'API key not found' });
    getAuditLog().record(req.auth?.actor_id || 'admin', 'API_KEY_REVOKED', req.params.key_id, 'Revoked key', 'public', tenantId);
    res.json({ revoked: true, key_id: req.params.key_id });
  });

  app.post('/v1/security/scan-prompt', rbacGuard('readonly'), (req: Request, res: Response) => {
    const text = String(req.body?.text || '');
    res.json(detectPromptInjection(text));
  });

  // ---------- Phase 3 & 10: Agents ----------

  app.get('/v1/agents', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getAgentRouter().listAgents());
  });

  app.post('/v1/agents', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(2).max(100),
      role: z.string().min(2).max(200),
      capabilities: z.array(z.string()).min(1),
      allowed_tools: z.array(z.string()).optional(),
      requires_human_gate: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const agent = getAgentRouter().registerAgent(parsed.data);
    res.json({ agent_id: agent.agent_id, name: agent.name, role: agent.role, capabilities: agent.capabilities });
  });

  app.post('/v1/agents/plan', rbacGuard('operator'), async (req: Request, res: Response) => {
    const router = getAgentRouter();
    const title = (req.query.title as string) || req.body?.title || 'Untitled';
    const question = (req.query.question as string) || req.body?.question || '';
    const constraints = Array.isArray(req.body?.constraints) ? req.body.constraints : [];
    res.json(await router.runPlanning({ title, question, constraints }));
  });

  app.post('/v1/agents/research', rbacGuard('operator'), async (req: Request, res: Response) => {
    const title = (req.query.title as string) || req.body?.title || '';
    const question = (req.query.question as string) || req.body?.question || '';
    res.json(await getAgentRouter().runResearch({ title, question }));
  });

  app.post('/v1/agents/delegate', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const { from_agent_id, to_agent_id, task } = req.body || {};
      if (!from_agent_id || !to_agent_id) return res.status(400).json({ detail: 'from_agent_id and to_agent_id required' });
      res.json(await getAgentRouter().delegate(from_agent_id, to_agent_id, task || {}));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  app.post('/v1/agents/workflow', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      steps: z
        .array(
          z.object({
            agent_id: z.string().min(1).max(120),
            task: z.record(z.string(), z.any()).optional(),
            tool_calls: z
              .array(
                z.object({
                  tool_id: z.string().min(1).max(80),
                  input: z.record(z.string(), z.any()).optional(),
                })
              )
              .max(10)
              .optional(),
          })
        )
        .min(1)
        .max(10),
      initial_task: z.record(z.string(), z.any()).optional(),
      approve_human_gates: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const result = await getAgentRouter().delegateChain(parsed.data.steps, {
        initial_task: parsed.data.initial_task,
        approve_human_gates: parsed.data.approve_human_gates,
        tenantId: tenantIdOf(req),
      });
      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 400).json({ detail: err?.message || String(err) });
    }
  });

  app.post('/v1/agents/:agent_id/execute-with-tools', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      task: z.record(z.string(), z.any()).optional(),
      tool_calls: z
        .array(
          z.object({
            tool_id: z.string().min(1).max(80),
            input: z.record(z.string(), z.any()).optional(),
          })
        )
        .max(10)
        .optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const result = await getAgentRouter().executeWithTools(
        req.params.agent_id,
        parsed.data.task || req.body || {},
        parsed.data.tool_calls || [],
        { tenantId: tenantIdOf(req) }
      );
      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 400).json({ detail: err?.message || String(err) });
    }
  });

  app.post('/v1/agents/:agent_id/run', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      res.json(await getAgentRouter().runAgent(req.params.agent_id, req.body || {}));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // ---------- Phase 11: Autonomous Workflow Engine ----------

  app.get('/v1/workflows', rbacGuard('readonly'), async (req: Request, res: Response) => {
    res.json(await getWorkflowEngine().listAsync(tenantIdOf(req)));
  });

  app.get('/v1/workflows/:workflow_id', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const wf = await getWorkflowEngine().getAsync(req.params.workflow_id, tenantIdOf(req));
    if (!wf) return res.status(404).json({ detail: 'Workflow not found' });
    res.json(wf);
  });

  app.post('/v1/workflows', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(2).max(200),
      objective: z.string().min(2).max(4000),
      require_human_approval: z.boolean().optional(),
      auto_run: z.boolean().optional(),
      custom_steps: z.array(z.any()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getWorkflowEngine().createWorkflow({ ...parsed.data, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/workflows/:workflow_id/approve', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    try {
      const existing = await getWorkflowEngine().getAsync(req.params.workflow_id, tenantIdOf(req));
      if (!existing) return res.status(404).json({ detail: 'Workflow not found' });
      const stepId = req.body?.step_id || 'step-human-gate';
      const reviewerId = req.body?.reviewer_id || req.auth?.actor_id || 'human-expert-001';
      res.json(await getWorkflowEngine().approveStep(req.params.workflow_id, stepId, reviewerId));
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.post('/v1/workflows/:workflow_id/resume', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const existing = await getWorkflowEngine().getAsync(req.params.workflow_id, tenantIdOf(req));
      if (!existing) return res.status(404).json({ detail: 'Workflow not found' });
      res.json(await getWorkflowEngine().executeReadyWaves(req.params.workflow_id));
    } catch (err: any) {
      res.status(404).json({ detail: err.message });
    }
  });

  // ---------- Phase 4 & 12: Knowledge, Vector RAG & Verification ----------

  app.get('/v1/embeddings/status', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getEmbeddingProviderStatus());
  });

  app.post('/v1/embeddings', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      text: z.string().min(1).max(20000),
      provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
      model: z.string().max(120).optional(),
      base_url: z.string().url().optional(),
      allow_fallback: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    try {
      const emb = await embedTextAsync(parsed.data.text, {
        provider: parsed.data.provider,
        model: parsed.data.model,
        baseUrl: parsed.data.base_url,
        allowFallback: parsed.data.allow_fallback,
      });
      res.json(emb);
    } catch (err: any) {
      res.status(502).json({ detail: err?.message || 'Embedding generation failed' });
    }
  });

  app.post('/v1/knowledge', rbacGuard('operator'), async (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.title) return res.status(400).json({ detail: 'Title is required' });
    res.json(
      await getKnowledgeStore().ingestAsync(
        body.title,
        body.content || '',
        body.claims || [],
        body.task_id,
        'api',
        body.domain || 'general',
        {
          epistemicClass: body.epistemic_class || 'UNVERIFIED',
          embeddingProvider: body.embedding_provider,
        }
      )
    );
  });

  app.post('/v1/knowledge/ingest-document', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(1).max(200),
      text: z.string().min(10).max(50000),
      domain: z.string().max(80).optional(),
      chunk_size: z.number().int().min(200).max(2000).optional(),
      source_uri: z.string().url().optional(),
      embedding_provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getKnowledgeStore().ingestDocumentAsync(parsed.data));
  });

  app.post('/v1/knowledge/documents', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(1).max(200),
      text: z.string().min(10).max(50000),
      domain: z.string().max(80).optional(),
      chunk_size: z.number().int().min(200).max(2000).optional(),
      source_uri: z.string().url().optional(),
      embedding_provider: z.enum(['gemini', 'ollama', 'openai_compatible', 'local_hash']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(await getKnowledgeStore().ingestDocumentAsync(parsed.data));
  });

  app.post('/v1/knowledge/ingest-url', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      url: z.string().url().max(500),
      title: z.string().max(200).optional(),
      domain: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid http/https URL required' });
    try {
      const records = await getKnowledgeStore().ingestUrl(parsed.data);
      res.json({ chunks_created: records.length, records });
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  app.get('/v1/knowledge/semantic', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ detail: 'Query parameter q is required' });
    const topK = Math.min(20, Math.max(1, parseInt(String(req.query.top_k || '5'), 10) || 5));
    const provider = typeof req.query.provider === 'string' ? (req.query.provider as any) : undefined;
    res.json(await getKnowledgeStore().semanticSearchAsync(q, topK, provider));
  });

  app.get('/v1/knowledge/search', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json(getKnowledgeStore().list(req.query.domain as string | undefined));
    if (req.query.mode === 'semantic') {
      const topK = Math.min(20, Math.max(1, parseInt(String(req.query.top_k || '5'), 10) || 5));
      return res.json(await getKnowledgeStore().semanticSearchAsync(q, topK));
    }
    res.json(getKnowledgeStore().search(q));
  });

  app.get('/v1/knowledge/graph', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getKnowledgeStore().buildKnowledgeGraphSnapshot());
  });

  app.post('/v1/knowledge/neo4j/sync', rbacGuard('operator'), async (_req: Request, res: Response) => {
    const result = await getKnowledgeStore().syncToNeo4j();
    res.json({ ...result, neo4j_status: getNeo4jSync().getStatus() });
  });

  app.get('/v1/knowledge/neo4j/graph', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const domain = typeof req.query.domain === 'string' ? req.query.domain : undefined;
    const neo = await getNeo4jSync().queryDomainGraph(domain);
    if (neo.source === 'neo4j') {
      return res.json({ ...neo, neo4j_status: getNeo4jSync().getStatus() });
    }
    return res.json({
      source: 'local_snapshot_fallback',
      ...getKnowledgeStore().buildKnowledgeGraphSnapshot(),
      neo4j_status: getNeo4jSync().getStatus(),
    });
  });

  app.get('/v1/knowledge', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const q = req.query.q as string | undefined;
    if (q) return res.json(store.search(q));
    res.json(store.list(req.query.domain as string | undefined));
  });

  app.get('/v1/knowledge/:record_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const record = store.get(req.params.record_id);
    if (!record) return res.status(404).json({ detail: 'Knowledge record not found' });
    res.json({ ...record, evidence: store.listEvidenceForRecord(record.record_id) });
  });

  const handleRecordVerification = (req: Request, res: Response) => {
    const body = req.body || {};
    const status = String(body.status || VerificationStatus.HUMAN_REVIEWED).toUpperCase() as VerificationStatus;
    if (!Object.values(VerificationStatus).includes(status)) {
      return res.status(400).json({ detail: 'Invalid verification status' });
    }
    const reviewerId = body.reviewer_node_id || req.auth?.actor_id || 'human-expert-001';
    const updated = getKnowledgeStore().verifyRecord(
      req.params.record_id,
      status,
      reviewerId,
      body.review_notes || body.note || '',
      body.source_uri
    );
    if (!updated) return res.status(404).json({ detail: 'Knowledge record not found' });
    let finalizedReport = null;
    if (updated.task_id) {
      finalizedReport = finalizeTaskOutcomeFromVerification(
        updated.task_id,
        status,
        reviewerId,
        body.review_notes || body.note || ''
      );
    }
    getAuditLog().record(reviewerId, 'KNOWLEDGE_VERIFIED', req.params.record_id, `Marked ${status}`);
    res.json({ ...updated, final_outcome: finalizedReport?.final_outcome || null });
  };

  app.post('/v1/knowledge/:record_id/verify', rbacGuard('reviewer'), handleRecordVerification);
  app.post('/v1/knowledge/:record_id/review', rbacGuard('reviewer'), handleRecordVerification);

  app.post('/v1/knowledge/:record_id/nli-verify', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    const evidenceText = String(req.body?.evidence_text || '').trim();
    if (!evidenceText) {
      return res.status(400).json({ detail: 'evidence_text is required' });
    }
    const results = await verifyKnowledgeRecordWithNli(req.params.record_id, evidenceText, {
      source_uri: typeof req.body?.source_uri === 'string' ? req.body.source_uri : undefined,
      tenant_id: tenantIdOf(req),
      use_llm: req.body?.use_llm === true,
    });
    if (results.length === 0) return res.status(404).json({ detail: 'Knowledge record not found' });
    res.json({ record_id: req.params.record_id, verifications: results });
  });

  app.get('/v1/verification/nli', rbacGuard('readonly'), (req: Request, res: Response) => {
    const recordId = typeof req.query.record_id === 'string' ? req.query.record_id : undefined;
    res.json(listNliVerifications({ record_id: recordId, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/verification/nli', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      claim_text: z.string().min(3).max(4000),
      evidence_text: z.string().max(8000).optional(),
      source_uri: z.string().url().max(500).optional(),
      claim_id: z.string().max(120).optional(),
      record_id: z.string().max(120).optional(),
      use_llm: z.boolean().optional(),
      verify_citation: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const verdict = await verifyClaimNli({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
    });
    res.json(verdict);
  });

  app.get('/v1/verification/nli/multi', rbacGuard('readonly'), (req: Request, res: Response) => {
    const recordId = typeof req.query.record_id === 'string' ? req.query.record_id : undefined;
    res.json(listMultiSourceNliVerifications({ record_id: recordId, tenant_id: tenantIdOf(req) }));
  });

  app.post('/v1/verification/nli/multi', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      claim_text: z.string().min(3).max(4000),
      sources: z
        .array(
          z.object({
            source_id: z.string().max(80).optional(),
            source_uri: z.string().url().max(500).optional().nullable(),
            source_title: z.string().max(240).optional().nullable(),
            evidence_text: z.string().max(8000).optional(),
            published_at: z.string().max(60).optional().nullable(),
          })
        )
        .min(1)
        .max(10),
      claim_id: z.string().max(120).optional(),
      record_id: z.string().max(120).optional(),
      use_llm: z.boolean().optional(),
      verify_citations: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const result = await verifyMultiSourceNli({
      ...parsed.data,
      tenant_id: tenantIdOf(req),
    });
    res.json(result);
  });

  app.post('/v1/verification/citation', rbacGuard('operator'), async (req: Request, res: Response) => {
    const schema = z.object({
      url: z.string().url().max(500),
      claim_text: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid http/https url required' });
    res.json(await verifyCitationUrl(parsed.data.url, parsed.data.claim_text));
  });

  app.post('/v1/verification/requests', rbacGuard('operator'), (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.title) return res.status(400).json({ detail: 'title is required' });
    const record = getKnowledgeStore().ingest(
      body.title,
      body.content || '',
      Array.isArray(body.claims) ? body.claims : [],
      body.task_id,
      req.auth?.actor_id || 'verification-requester',
      body.domain || 'general',
      { epistemicClass: body.epistemic_class || 'UNVERIFIED' }
    );
    res.json({ verification_id: record.record_id, ...record });
  });

  app.get('/v1/verification/:record_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const store = getKnowledgeStore();
    const record = store.get(req.params.record_id);
    if (!record) return res.status(404).json({ detail: 'Verification record not found' });
    res.json({ verification_id: record.record_id, ...record, evidence: store.listEvidenceForRecord(record.record_id) });
  });

  app.post('/v1/verification/:record_id/review', rbacGuard('reviewer'), handleRecordVerification);

  app.post('/v1/tasks/:task_id/finalize', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    const body = req.body || {};
    const status = String(body.status || VerificationStatus.HUMAN_REVIEWED).toUpperCase() as VerificationStatus;
    if (!Object.values(VerificationStatus).includes(status)) {
      return res.status(400).json({ detail: 'Invalid verification status' });
    }
    const tenantId = tenantIdOf(req);
    const reviewerId = body.reviewer_node_id || req.auth?.actor_id || 'human-expert-001';
    const existing = await getTaskAsync(req.params.task_id, tenantId);
    if (!existing) return res.status(404).json({ detail: 'Task not found' });
    if (existing.knowledge?.record_id) {
      getKnowledgeStore().verifyRecord(
        existing.knowledge.record_id,
        status,
        reviewerId,
        body.review_notes || '',
        body.source_uri
      );
    }
    const updated = finalizeTaskOutcomeFromVerification(
      req.params.task_id,
      status,
      reviewerId,
      body.review_notes || '',
      tenantId
    );
    getAuditLog().record(reviewerId, 'TASK_FINALIZED', req.params.task_id, `Finalized task outcome as ${status}`, 'public', tenantId);
    res.json({ task_id: req.params.task_id, status: updated?.status, human_review_status: updated?.human_review_status, report: updated });
  });

  app.post('/v1/evidence/:evidence_id/review', rbacGuard('reviewer'), (req: Request, res: Response) => {
    const body = req.body || {};
    const status = String(body.status || VerificationStatus.SUPPORTED).toUpperCase() as VerificationStatus;
    if (!Object.values(VerificationStatus).includes(status)) {
      return res.status(400).json({ detail: 'Invalid verification status' });
    }
    const updated = getKnowledgeStore().reviewEvidence(
      req.params.evidence_id,
      status,
      body.reviewer_node_id || req.auth?.actor_id || 'human-expert-001',
      body.note || '',
      body.source_uri,
      body.source_title
    );
    if (!updated) return res.status(404).json({ detail: 'Evidence record not found' });
    getAuditLog().record(body.reviewer_node_id || 'human-expert-001', 'EVIDENCE_REVIEWED', req.params.evidence_id, `Marked ${status}`);
    res.json(updated);
  });

  app.get('/v1/reproducibility', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getKnowledgeStore().listReproducibility());
  });

  app.get('/v1/reproducibility/:task_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const rec = getKnowledgeStore().getReproducibility(req.params.task_id);
    if (!rec) return res.status(404).json({ detail: 'Reproducibility record not found' });
    res.json(rec);
  });

  // ---------- Phase 15: Universal Tools ----------

  app.get('/v1/tools', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getToolRegistry().list());
  });

  app.post('/v1/tools/:tool_id/execute', rbacGuard('operator'), async (req: Request, res: Response) => {
    try {
      const result = await getToolRegistry().execute(req.params.tool_id, req.body, req.auth?.actor_id || 'api-caller');
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ detail: err.message });
    }
  });

  // ---------- Phase 5 & 16: Domains ----------

  app.get('/v1/domains', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(
      getDomainRouter().listDomains().map((d) => ({
        domain_id: d.domain_id,
        key: d.key,
        name: d.name,
        team_tier: d.team_tier,
        department: d.department,
        specializations: d.specializations,
        capabilities: d.capabilities,
        related_domains: d.related_domains || [],
        template_modules: d.template_modules || UNIVERSAL_DOMAIN_NODE_TEMPLATE,
        requires_human_oversight: Boolean(d.requires_human_oversight),
      }))
    );
  });

  app.post('/v1/domains', rbacGuard('admin'), (req: Request, res: Response) => {
    const schema = z.object({
      key: z.string().min(2).max(60),
      name: z.string().min(2).max(120),
      department: z.string().min(2).max(120),
      specializations: z.array(z.string()).min(1),
      keywords: z.array(z.string()).min(1),
      related_domains: z.array(z.string()).optional(),
      requires_human_oversight: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    const d = getDomainRouter().registerDomain(parsed.data);
    res.json({ domain_id: d.domain_id, key: d.key, name: d.name, department: d.department });
  });

  app.post('/v1/domains/:domain_key/run', rbacGuard('operator'), async (req: Request, res: Response) => {
    const title = (req.query.title as string) || req.body?.title || '';
    const question = (req.query.question as string) || req.body?.question || '';
    const context = (req.query.context as string) || req.body?.context || '';
    res.json(await getDomainRouter().runDomain(req.params.domain_key, { title, question, context }));
  });

  // ---------- Phase 6 & 14: Distributed Workers & Remote Leases ----------

  app.get('/v1/workers', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getWorkerPool().list());
  });

  app.get('/v1/workers/summary', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getWorkerPool().resourceSummary());
  });

  app.post('/v1/workers/register', rbacGuard('operator'), (req: Request, res: Response) => {
    const name = (req.query.name as string) || req.body?.name;
    if (!name) return res.status(400).json({ detail: 'name is required' });
    const worker = getWorkerPool().register({
      name,
      region: (req.query.region as string) || req.body?.region || 'remote',
      cpu_cores: parseInt(String(req.query.cpu_cores || req.body?.cpu_cores || '4'), 10),
      memory_gb: parseFloat(String(req.query.memory_gb || req.body?.memory_gb || '8.0')),
      has_gpu: req.query.has_gpu === 'true' || req.body?.has_gpu === true,
      gpu_memory_gb: parseFloat(String(req.query.gpu_memory_gb || req.body?.gpu_memory_gb || '0.0')),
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
        tenant_id: 'default',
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
    res.json(getScheduler().listJobs(tenantIdOf(req)));
  });

  app.post('/v1/workers/jobs', rbacGuard('operator'), (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.task_id || !body.job_type) return res.status(400).json({ detail: 'task_id and job_type required' });
    res.json(
      getScheduler().enqueueRemoteJob({
        task_id: body.task_id,
        job_type: body.job_type,
        payload: body.payload || {},
        require_gpu: body.require_gpu === true,
        max_attempts: typeof body.max_attempts === 'number' ? body.max_attempts : undefined,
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
    try {
      const { job_id, success, result, error } = req.body || {};
      if (!job_id) return res.status(400).json({ detail: 'job_id is required' });
      const updated = getScheduler().completeLeasedJob(req.params.worker_id, job_id, {
        success: success !== false,
        result,
        error,
      });
      if (!updated) return res.status(404).json({ detail: 'Job not found' });
      res.json(updated);
    } catch (err: any) {
      res.status(403).json({ detail: err.message });
    }
  });

  // ---------- Phase 7 & 17 & Track 2: Marketplace 2.0 & Sandboxed Plugins ----------

  app.get('/v1/marketplace', rbacGuard('readonly'), (req: Request, res: Response) => {
    const mkt = getMarketplace();
    const q = req.query.q as string | undefined;
    const listingType = req.query.listing_type as ListingType | undefined;
    if (q) return res.json(mkt.search(q));
    if (listingType) return res.json(mkt.list({ listing_type: listingType }));
    res.json(mkt.list());
  });

  app.get('/v1/marketplace/installs', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getMarketplace().listInstalls());
  });

  app.get('/v1/marketplace/:listing_id', rbacGuard('readonly'), (req: Request, res: Response) => {
    const item = getMarketplace().get(req.params.listing_id);
    if (!item) return res.status(404).json({ detail: 'Listing not found' });
    res.json(item);
  });

  app.post('/v1/marketplace', rbacGuard('operator'), (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.name) return res.status(400).json({ detail: 'name is required' });
    const listingType = (body.listing_type || ListingType.AGENT) as ListingType;
    if (!Object.values(ListingType).includes(listingType)) {
      return res.status(400).json({ detail: 'Invalid listing_type' });
    }
    const item = getMarketplace().publish({
      name: body.name,
      listing_type: listingType,
      version: body.version || '0.1.0',
      description: body.description || '',
      capabilities: Array.isArray(body.capabilities) ? body.capabilities : [],
      publisher: body.publisher || 'community',
      license: body.license || 'Apache-2.0',
      plugin_bundle: body.plugin_bundle,
      metadata: { dependencies: Array.isArray(body.dependencies) ? body.dependencies : [] },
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
      const status = msg.includes('not found') ? 404 : msg.includes('Security Policy') ? 403 : 400;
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

  // ---------- Track 2 (Phase 15.2): Standalone WASM & Plugin Sandbox ----------

  app.get('/v1/sandbox/executions', rbacGuard('readonly'), (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    res.json(listPluginExecutions(tenantIdOf(req), limit));
  });

  app.post('/v1/sandbox/validate', rbacGuard('readonly'), (req: Request, res: Response) => {
    const code = String(req.body?.code || '');
    res.json(validatePluginSource(code));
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

  // ---------- Phase 18: Scoped Memory Intelligence ----------

  app.get('/v1/memory', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(
      getMemoryManager().list({
        scope: req.query.scope as MemoryScope | undefined,
        owner_id: req.query.owner_id as string | undefined,
        q: req.query.q as string | undefined,
      })
    );
  });

  app.post('/v1/memory', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      scope: z.enum(['task', 'session', 'agent', 'project', 'organizational', 'long_term']),
      owner_id: z.string().min(1).max(100),
      key_name: z.string().min(1).max(140),
      value: z.any(),
      provenance: z.string().max(200).optional(),
      ttl_seconds: z.number().int().positive().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    res.json(getMemoryManager().put(parsed.data));
  });

  app.delete('/v1/memory/:memory_id', rbacGuard('operator'), (req: Request, res: Response) => {
    const deleted = getMemoryManager().delete(req.params.memory_id, req.auth?.actor_id || 'api');
    if (!deleted) return res.status(404).json({ detail: 'Memory entry not found' });
    res.json({ deleted: true, memory_id: req.params.memory_id });
  });

  // ---------- Track 3 (Phase 13.2): S3 / Local Artifact Storage ----------

  app.get('/v1/artifacts/status', rbacGuard('readonly'), (_req: Request, res: Response) => {
    res.json(getS3Status());
  });

  app.get('/v1/artifacts', rbacGuard('readonly'), (req: Request, res: Response) => {
    const taskId = typeof req.query.task_id === 'string' ? req.query.task_id : undefined;
    res.json(listArtifacts({ tenant_id: tenantIdOf(req), task_id: taskId }));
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
      res.setHeader('Content-Type', item.record.content_type);
      res.setHeader('Content-Disposition', `attachment; filename="${item.record.filename}"`);
      res.send(item.buffer);
    } catch (err: any) {
      res.status(502).json({ detail: err?.message || 'Artifact retrieval failed' });
    }
  });

  // 404 Handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({ detail: 'Not Found', path: req.path });
  });

  // Centralized Error Handler
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[IUIN Core Error]', err?.message || 'Unexpected error');
    res.status(500).json({ detail: 'Internal Server Error' });
  });

  return app;
}
