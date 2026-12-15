import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { getSettings } from './src/config.js';
import {
  getNodeRegistry,
  getCapabilityRegistry,
  FIVE_DEPARTMENTS,
  GOVERNANCE_OFFICES,
  TWELVE_TECHNICAL_LAYERS,
  UICP_MODULES,
  getAuditLog,
} from './src/registry.js';
import { validateEnvelope, createTaskRequest } from './src/uicp.js';
import { getAgentRouter } from './src/agents.js';
import { getKnowledgeStore } from './src/knowledge.js';
import { getDomainRouter } from './src/domains.js';
import { getWorkerPool } from './src/distributed.js';
import { getMarketplace } from './src/marketplace.js';
import { runCollaborativeTask, listTasks, getTask, cancelTask } from './src/orchestrator.js';
import { generateReportDocx, generateReportPdf } from './src/exporter.js';
import { isGeminiConfigured } from './src/gemini.js';
import { renderDashboardHtml } from './src/ui.js';
import { NodeType, NodeStatus, ListingType, VerificationStatus } from './src/types.js';

const settings = getSettings();
const app = express();

app.use(cors({ origin: settings.cors_origins, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Optional API Key Guard
function optionalApiKey(req: Request, res: Response, next: NextFunction) {
  const xApiKey = req.headers['x-api-key'] as string | undefined;

  if (settings.require_api_key && !settings.api_key) {
    return res.status(503).json({ detail: 'API authentication is not configured' });
  }
  if (settings.require_api_key && !xApiKey) {
    return res.status(401).json({ detail: 'API key required' });
  }
  if (xApiKey !== undefined && xApiKey !== '') {
    if (!settings.api_key || xApiKey !== settings.api_key) {
      return res.status(401).json({ detail: 'Invalid API key' });
    }
  }
  next();
}

// ---------- System Endpoints ----------

app.get('/health', (req: Request, res: Response) => {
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
      '8.1-infrastructure-foundation',
      'uamie-1.0',
    ],
    timestamp: new Date().toISOString(),
  });
});

app.get('/ready', (req: Request, res: Response) => {
  res.json({
    status: 'ready',
    version: settings.version,
    environment: settings.environment,
    mock_mode: settings.mock_mode,
    gemini_configured: isGeminiConfigured(),
    authentication_required: settings.require_api_key,
    checks: { application: 'ok' },
  });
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
    phases: ['1', '2', '3', '4', '5', '6', '7', '8.1'],
    docs: '/docs',
    health: '/health',
  });
});

app.get('/console', (req: Request, res: Response) => {
  res.type('html').send(renderDashboardHtml());
});

app.get('/favicon.ico', (_req: Request, res: Response) => {
  res.status(204).end();
});

app.get('/docs', (req: Request, res: Response) => {
  const docsHtml = `<!DOCTYPE html>
<html>
<head>
  <title>IUIN Core API Documentation</title>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" type="text/css" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
  <style>body { margin: 0; background: #fafafa; }</style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      dom_id: '#swagger-ui',
      spec: {
        openapi: '3.0.2',
        info: {
          title: 'IUIN Core — Cloud Dynasty',
          description: 'Infinity Universal Intelligence Network · Core API (Phases 1–8.1)',
          version: '${settings.version}'
        },
        paths: {
          '/health': { get: { summary: 'System Health', responses: { '200': { description: 'Healthy' } } } },
          '/ready': { get: { summary: 'Readiness check', responses: { '200': { description: 'Ready' } } } },
          '/v1/tasks': {
            get: { summary: 'List collaborative task history', responses: { '200': { description: 'Task list' } } },
            post: { summary: 'Execute collaborative task (supports Idempotency-Key)', responses: { '200': { description: 'Task response' } } }
          },
          '/v1/tasks/{task_id}': { get: { summary: 'Get collaborative task report', responses: { '200': { description: 'Task report' } } } },
          '/v1/tasks/{task_id}/export/docx': { get: { summary: 'Download collaborative task report as DOCX', responses: { '200': { description: 'DOCX file' } } } },
          '/v1/tasks/{task_id}/export/pdf': { get: { summary: 'Download collaborative task report as PDF', responses: { '200': { description: 'PDF file' } } } },
          '/v1/tasks/{task_id}/cancel': { post: { summary: 'Cancel task', responses: { '200': { description: 'Cancelled task' } } } },
          '/v1/nodes': {
            get: { summary: 'List registered nodes', responses: { '200': { description: 'Node list' } } },
            post: { summary: 'Register node', responses: { '200': { description: 'Registered node' } } }
          },
          '/v1/nodes/{node_id}': {
            get: { summary: 'Get node details', responses: { '200': { description: 'Node record' } } },
            patch: { summary: 'Update node lifecycle status', responses: { '200': { description: 'Updated node' } } },
            delete: { summary: 'Remove node', responses: { '200': { description: 'Removal confirmation' } } }
          },
          '/v1/nodes/{node_id}/heartbeat': { post: { summary: 'Send node heartbeat', responses: { '200': { description: 'Heartbeat response' } } } },
          '/v1/network': { get: { summary: 'Full 9-node-type network graph snapshot', responses: { '200': { description: 'Network snapshot' } } } },
          '/v1/departments': { get: { summary: 'List 5 major departments', responses: { '200': { description: 'Departments list' } } } },
          '/v1/blueprint': { get: { summary: 'IUIN Master Blueprint governance, layers, and UICP modules', responses: { '200': { description: 'Blueprint reference' } } } },
          '/v1/audit': { get: { summary: 'System audit event log', responses: { '200': { description: 'Audit events' } } } },
          '/v1/connections': {
            get: { summary: 'List UICP node connections', responses: { '200': { description: 'Connection list' } } },
            post: { summary: 'Create UICP node connection', responses: { '200': { description: 'Created connection' } } }
          },
          '/v1/connections/{connection_id}': { delete: { summary: 'Remove UICP node connection', responses: { '200': { description: 'Deletion confirmation' } } } },
          '/v1/capabilities': { get: { summary: 'List capabilities', responses: { '200': { description: 'Capabilities list' } } } },
          '/v1/uicp/validate': { post: { summary: 'Validate UICP envelope', responses: { '200': { description: 'Validation status' } } } },
          '/v1/agents': { get: { summary: 'List agents', responses: { '200': { description: 'Agent list' } } } },
          '/v1/agents/plan': { post: { summary: 'Run planning agent', responses: { '200': { description: 'Plan' } } } },
          '/v1/agents/research': { post: { summary: 'Run research agent', responses: { '200': { description: 'Research' } } } },
          '/v1/knowledge': {
            get: { summary: 'Search knowledge', responses: { '200': { description: 'Knowledge list' } } },
            post: { summary: 'Ingest knowledge', responses: { '200': { description: 'Knowledge record' } } }
          },
          '/v1/knowledge/{record_id}/verify': { post: { summary: 'Human expert verification of knowledge record', responses: { '200': { description: 'Verified knowledge record' } } } },
          '/v1/evidence/{evidence_id}/review': { post: { summary: 'Human expert review of evidence item', responses: { '200': { description: 'Reviewed evidence record' } } } },
          '/v1/reproducibility': { get: { summary: 'List reproducibility records', responses: { '200': { description: 'Reproducibility records' } } } },
          '/v1/reproducibility/{task_id}': { get: { summary: 'Get task reproducibility record', responses: { '200': { description: 'Reproducibility record' } } } },
          '/v1/domains': { get: { summary: 'List 20 domains (3 Master Teams + 17 Universal)', responses: { '200': { description: 'Domain list' } } } },
          '/v1/domains/{domain_key}/run': { post: { summary: 'Run domain intelligence', responses: { '200': { description: 'Domain result' } } } },
          '/v1/workers': { get: { summary: 'List workers', responses: { '200': { description: 'Worker list' } } } },
          '/v1/workers/summary': { get: { summary: 'Worker pool resource summary', responses: { '200': { description: 'Resource summary' } } } },
          '/v1/marketplace': {
            get: { summary: 'List marketplace listings', responses: { '200': { description: 'Listings' } } },
            post: { summary: 'Publish marketplace listing', responses: { '200': { description: 'Published listing' } } }
          }
        }
      }
    });
  </script>
</body>
</html>`;
  res.type('html').send(docsHtml);
});

// ---------- Phase 1: Models / Tasks ----------

app.get('/v1/tasks', optionalApiKey, (_req: Request, res: Response) => {
  res.json(listTasks());
});

app.get('/v1/tasks/:task_id', optionalApiKey, (req: Request, res: Response) => {
  const report = getTask(req.params.task_id);
  if (!report) {
    return res.status(404).json({ detail: 'Task not found' });
  }
  res.json({ task_id: report.task_id, status: report.status, report });
});

app.post('/v1/tasks/:task_id/cancel', optionalApiKey, (req: Request, res: Response) => {
  const updated = cancelTask(req.params.task_id);
  if (!updated) {
    return res.status(404).json({ detail: 'Task not found' });
  }
  res.json({ task_id: updated.task_id, status: updated.status, report: updated });
});

app.get('/v1/tasks/:task_id/export/docx', optionalApiKey, async (req: Request, res: Response) => {
  try {
    const report = getTask(req.params.task_id);
    if (!report) {
      return res.status(404).json({ detail: 'Task not found' });
    }
    const buffer = await generateReportDocx(report);
    getAuditLog().record('tool-docgen-001', 'EXPORT_DOCX', report.task_id, `Generated DOCX deliverable (${buffer.length} bytes)`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="IUIN-Report-${report.task_id}.docx"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ detail: err.message || String(err) });
  }
});

app.get('/v1/tasks/:task_id/export/pdf', optionalApiKey, async (req: Request, res: Response) => {
  try {
    const report = getTask(req.params.task_id);
    if (!report) {
      return res.status(404).json({ detail: 'Task not found' });
    }
    const buffer = await generateReportPdf(report);
    getAuditLog().record('tool-docgen-001', 'EXPORT_PDF', report.task_id, `Generated PDF deliverable (${buffer.length} bytes)`);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="IUIN-Report-${report.task_id}.pdf"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ detail: err.message || String(err) });
  }
});

app.post('/v1/tasks', optionalApiKey, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    if (!body.title || !body.question) {
      return res.status(400).json({ detail: 'title and question are required' });
    }
    const idempotencyKey = (req.headers['idempotency-key'] as string | undefined) || body.idempotency_key || null;
    const { report, deduplicated } = await runCollaborativeTask(
      {
        title: body.title,
        question: body.question,
        context: body.context,
        constraints: Array.isArray(body.constraints) ? body.constraints : [],
        professions: Array.isArray(body.professions) ? body.professions : [],
        additional_requirements: body.additional_requirements,
        available_resources: body.available_resources,
        execution_mode: body.execution_mode,
        enable_uamie: body.enable_uamie !== false,
        output_format: body.output_format || 'structured_research_report',
        use_agents: body.use_agents !== false,
        ingest_knowledge: body.ingest_knowledge !== false,
        use_domains: body.use_domains !== false,
        use_distributed: body.use_distributed !== false,
      },
      idempotencyKey
    );
    res.json({
      task_id: report.task_id,
      status: report.status,
      deduplicated,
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

// ---------- Phase 2: Node Registry & UICP ----------

app.get('/v1/nodes', optionalApiKey, (req: Request, res: Response) => {
  const reg = getNodeRegistry();
  const nodeType = req.query.node_type as NodeType | undefined;
  const capability = req.query.capability as string | undefined;

  let nodes = reg.list({
    node_type: nodeType,
    capability: capability,
  });
  res.json(nodes);
});

app.post('/v1/nodes', optionalApiKey, (req: Request, res: Response) => {
  const reg = getNodeRegistry();
  const body = req.body || {};
  if (!body.name) {
    return res.status(400).json({ detail: 'Node name is required' });
  }

  const nodeType = body.node_type || NodeType.AI_MODEL;
  if (!Object.values(NodeType).includes(nodeType)) {
    return res.status(400).json({
      detail: `Invalid node_type. Allowed: ${Object.values(NodeType).join(', ')}`,
    });
  }

  const saved = reg.register({
    name: body.name,
    node_type: nodeType,
    version: body.version || '1.0.0',
    description: body.description || '',
    capabilities: body.capabilities || [],
    endpoints: body.endpoints || {},
  });
  res.json(saved);
});

app.get('/v1/nodes/:node_id', optionalApiKey, (req: Request, res: Response) => {
  const node = getNodeRegistry().get(req.params.node_id);
  if (!node) {
    return res.status(404).json({ detail: 'Node not found' });
  }
  res.json(node);
});

app.patch('/v1/nodes/:node_id', optionalApiKey, (req: Request, res: Response) => {
  const body = req.body || {};
  const nextStatus = String(body.status || '').toLowerCase() as NodeStatus;
  if (!Object.values(NodeStatus).includes(nextStatus)) {
    return res.status(400).json({
      detail: `Invalid status. Allowed: ${Object.values(NodeStatus).join(', ')}`,
    });
  }
  const updated = getNodeRegistry().updateStatus(req.params.node_id, nextStatus, body.actor_id || 'human-expert-001');
  if (!updated) {
    return res.status(404).json({ detail: 'Node not found' });
  }
  res.json(updated);
});

app.delete('/v1/nodes/:node_id', optionalApiKey, (req: Request, res: Response) => {
  const removed = getNodeRegistry().remove(req.params.node_id, 'human-expert-001');
  if (!removed) {
    return res.status(404).json({ detail: 'Node not found' });
  }
  res.json({ deleted: true, node_id: req.params.node_id });
});

app.post('/v1/nodes/:node_id/heartbeat', optionalApiKey, (req: Request, res: Response) => {
  const node = getNodeRegistry().heartbeat(req.params.node_id);
  if (!node) {
    return res.status(404).json({ detail: 'Node not found' });
  }
  res.json({
    node_id: node.node_id,
    status: node.status,
    last_heartbeat: node.last_heartbeat || '',
  });
});

app.get('/v1/network', optionalApiKey, (req: Request, res: Response) => {
  // Ensure domains are registered as nodes before snapshot
  getDomainRouter();
  res.json(getNodeRegistry().getGraphSnapshot());
});

app.get('/v1/departments', optionalApiKey, (req: Request, res: Response) => {
  res.json(FIVE_DEPARTMENTS);
});

app.get('/v1/blueprint', optionalApiKey, (req: Request, res: Response) => {
  res.json({
    version: '1.0',
    departments: FIVE_DEPARTMENTS,
    governance_offices: GOVERNANCE_OFFICES,
    technical_layers: TWELVE_TECHNICAL_LAYERS,
    uicp_modules: UICP_MODULES,
  });
});

app.get('/v1/audit', optionalApiKey, (req: Request, res: Response) => {
  const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
  res.json(getAuditLog().list(limit));
});

app.get('/v1/connections', optionalApiKey, (req: Request, res: Response) => {
  const nodeId = req.query.node_id as string | undefined;
  res.json(getNodeRegistry().listConnections(nodeId));
});

app.post('/v1/connections', optionalApiKey, (req: Request, res: Response) => {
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
  if (!conn) {
    return res.status(404).json({ detail: 'Source or target node not found' });
  }
  res.json(conn);
});

app.delete('/v1/connections/:connection_id', optionalApiKey, (req: Request, res: Response) => {
  const removed = getNodeRegistry().disconnect(req.params.connection_id);
  if (!removed) {
    return res.status(404).json({ detail: 'Connection not found' });
  }
  res.json({ deleted: true, connection_id: req.params.connection_id });
});

app.get('/v1/capabilities', optionalApiKey, (req: Request, res: Response) => {
  const caps = getCapabilityRegistry().list();
  res.json(
    caps.map((c) => ({
      capability_id: c.capability_id,
      name: c.name,
      version: c.version,
      description: c.description,
      supported_operations: c.supported_operations,
    }))
  );
});

app.post('/v1/uicp/validate', optionalApiKey, (req: Request, res: Response) => {
  const body = req.body || {};
  const message = body.message || body;
  const result = validateEnvelope(message, { checkReplay: body.check_replay === true });
  res.json(result);
});

app.post('/v1/uicp/task-request', optionalApiKey, (req: Request, res: Response) => {
  const title = (req.query.title as string) || req.body?.title || 'Default Title';
  const description = (req.query.description as string) || req.body?.description || 'Default Description';
  const sourceNodeId = (req.query.source_node_id as string) || req.body?.source_node_id || 'node-user-001';
  const targetNodeId = (req.query.target_node_id as string) || req.body?.target_node_id || null;

  const msg = createTaskRequest(sourceNodeId, targetNodeId, title, description);
  res.json(msg);
});

// ---------- Phase 3: Agents ----------

app.get('/v1/agents', optionalApiKey, (req: Request, res: Response) => {
  const router = getAgentRouter();
  res.json(router.listAgents());
});

app.post('/v1/agents/plan', optionalApiKey, async (req: Request, res: Response) => {
  const router = getAgentRouter();
  const title = (req.query.title as string) || req.body?.title || 'Untitled';
  const question = (req.query.question as string) || req.body?.question || '';
  let constraints: string[] = [];
  if (req.body?.constraints && Array.isArray(req.body.constraints)) {
    constraints = req.body.constraints;
  } else if (req.query.constraints) {
    constraints = Array.isArray(req.query.constraints)
      ? (req.query.constraints as string[])
      : [String(req.query.constraints)];
  }

  const result = await router.runPlanning({ title, question, constraints });
  res.json(result);
});

app.post('/v1/agents/research', optionalApiKey, async (req: Request, res: Response) => {
  const router = getAgentRouter();
  const title = (req.query.title as string) || req.body?.title || '';
  const question = (req.query.question as string) || req.body?.question || '';

  const result = await router.runResearch({ title, question });
  res.json(result);
});

// ---------- Phase 4: Knowledge ----------

app.post('/v1/knowledge', optionalApiKey, (req: Request, res: Response) => {
  const store = getKnowledgeStore();
  const body = req.body || {};
  if (!body.title) {
    return res.status(400).json({ detail: 'Title is required' });
  }

  const record = store.ingest(
    body.title,
    body.content || '',
    body.claims || [],
    body.task_id,
    'api',
    body.domain || 'general'
  );
  res.json(record);
});

app.get('/v1/knowledge', optionalApiKey, (req: Request, res: Response) => {
  const store = getKnowledgeStore();
  const domain = req.query.domain as string | undefined;
  const q = req.query.q as string | undefined;

  if (q) {
    return res.json(store.search(q));
  }
  res.json(store.list(domain));
});

app.get('/v1/knowledge/:record_id', optionalApiKey, (req: Request, res: Response) => {
  const store = getKnowledgeStore();
  const record = store.get(req.params.record_id);
  if (!record) {
    return res.status(404).json({ detail: 'Knowledge record not found' });
  }
  const evidence = store.listEvidenceForRecord(record.record_id);
  res.json({
    ...record,
    evidence,
  });
});

app.post('/v1/knowledge/:record_id/verify', optionalApiKey, (req: Request, res: Response) => {
  const store = getKnowledgeStore();
  const body = req.body || {};
  const status = String(body.status || VerificationStatus.HUMAN_REVIEWED).toUpperCase() as VerificationStatus;
  if (!Object.values(VerificationStatus).includes(status)) {
    return res.status(400).json({ detail: 'Invalid verification status' });
  }
  const updated = store.verifyRecord(
    req.params.record_id,
    status,
    body.reviewer_node_id || 'human-expert-001',
    body.review_notes || '',
    body.source_uri
  );
  if (!updated) {
    return res.status(404).json({ detail: 'Knowledge record not found' });
  }
  if (updated.task_id) {
    const taskRep = getTask(updated.task_id);
    if (taskRep) {
      taskRep.human_review_status = status;
    }
  }
  getAuditLog().record(body.reviewer_node_id || 'human-expert-001', 'KNOWLEDGE_VERIFIED', req.params.record_id, `Marked ${status}`);
  res.json(updated);
});

app.post('/v1/evidence/:evidence_id/review', optionalApiKey, (req: Request, res: Response) => {
  const store = getKnowledgeStore();
  const body = req.body || {};
  const status = String(body.status || VerificationStatus.SUPPORTED).toUpperCase() as VerificationStatus;
  if (!Object.values(VerificationStatus).includes(status)) {
    return res.status(400).json({ detail: 'Invalid verification status' });
  }
  const updated = store.reviewEvidence(
    req.params.evidence_id,
    status,
    body.reviewer_node_id || 'human-expert-001',
    body.note || '',
    body.source_uri,
    body.source_title
  );
  if (!updated) {
    return res.status(404).json({ detail: 'Evidence record not found' });
  }
  getAuditLog().record(body.reviewer_node_id || 'human-expert-001', 'EVIDENCE_REVIEWED', req.params.evidence_id, `Marked ${status}`);
  res.json(updated);
});

app.get('/v1/reproducibility', optionalApiKey, (req: Request, res: Response) => {
  res.json(getKnowledgeStore().listReproducibility());
});

app.get('/v1/reproducibility/:task_id', optionalApiKey, (req: Request, res: Response) => {
  const rec = getKnowledgeStore().getReproducibility(req.params.task_id);
  if (!rec) {
    return res.status(404).json({ detail: 'Reproducibility record not found' });
  }
  res.json(rec);
});

// ---------- Phase 5: Domains ----------

app.get('/v1/domains', optionalApiKey, (req: Request, res: Response) => {
  const router = getDomainRouter();
  res.json(
    router.listDomains().map((d) => ({
      domain_id: d.domain_id,
      key: d.key,
      name: d.name,
      team_tier: d.team_tier,
      department: d.department,
      specializations: d.specializations,
      capabilities: d.capabilities,
    }))
  );
});

app.post('/v1/domains/:domain_key/run', optionalApiKey, async (req: Request, res: Response) => {
  const router = getDomainRouter();
  const domainKey = req.params.domain_key;
  const title = (req.query.title as string) || req.body?.title || '';
  const question = (req.query.question as string) || req.body?.question || '';
  const context = (req.query.context as string) || req.body?.context || '';

  const result = await router.runDomain(domainKey, { title, question, context });
  res.json(result);
});

// ---------- Phase 6: Distributed Workers ----------

app.get('/v1/workers', optionalApiKey, (req: Request, res: Response) => {
  const pool = getWorkerPool();
  res.json(pool.list());
});

app.get('/v1/workers/summary', optionalApiKey, (req: Request, res: Response) => {
  const pool = getWorkerPool();
  res.json(pool.resourceSummary());
});

app.post('/v1/workers/register', optionalApiKey, (req: Request, res: Response) => {
  const pool = getWorkerPool();
  const name = (req.query.name as string) || req.body?.name;
  if (!name) {
    return res.status(400).json({ detail: 'name is required' });
  }
  const worker = pool.register({
    name,
    region: (req.query.region as string) || req.body?.region || 'local',
    cpu_cores: parseInt(String(req.query.cpu_cores || req.body?.cpu_cores || '4'), 10),
    memory_gb: parseFloat(String(req.query.memory_gb || req.body?.memory_gb || '8.0')),
    has_gpu: req.query.has_gpu === 'true' || req.body?.has_gpu === true,
    gpu_memory_gb: parseFloat(String(req.query.gpu_memory_gb || req.body?.gpu_memory_gb || '0.0')),
  });
  res.json(worker);
});

// ---------- Phase 7: Marketplace ----------

app.get('/v1/marketplace', optionalApiKey, (req: Request, res: Response) => {
  const mkt = getMarketplace();
  const q = req.query.q as string | undefined;
  const listingType = req.query.listing_type as ListingType | undefined;

  if (q) {
    return res.json(mkt.search(q));
  }
  if (listingType) {
    return res.json(mkt.list({ listing_type: listingType }));
  }
  res.json(mkt.list());
});

app.get('/v1/marketplace/:listing_id', optionalApiKey, (req: Request, res: Response) => {
  const item = getMarketplace().get(req.params.listing_id);
  if (!item) {
    return res.status(404).json({ detail: 'Listing not found' });
  }
  res.json(item);
});

app.post('/v1/marketplace', optionalApiKey, (req: Request, res: Response) => {
  const body = req.body || {};
  if (!body.name) {
    return res.status(400).json({ detail: 'name is required' });
  }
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
  });
  getAuditLog().record(item.publisher, 'MARKETPLACE_PUBLISHED', item.listing_id, `Published ${item.listing_type} '${item.name}'`);
  res.json(item);
});

// 404 Handler
app.use((req: Request, res: Response) => {
  res.status(404).json({ detail: 'Not Found', path: req.path });
});

// Error Handler
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  console.error('[IUIN Core Error]', err);
  res.status(500).json({ detail: err.message || 'Internal Server Error' });
});

// Listen on Port 3000, 0.0.0.0
const PORT = 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[IUIN Core] Dev server running at http://0.0.0.0:${PORT}`);
  console.log(`[IUIN Core] Cloud Dynasty · Active phases 1-8.1`);
});
