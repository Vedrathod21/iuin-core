import { Express, Request, Response } from 'express';
import { z } from 'zod';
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
} from '../registry.js';
import { validateEnvelope, createTaskRequest, signEnvelope } from '../uicp.js';
import { getDomainRouter } from '../domains.js';
import { syncAllPlatformNodesAndConnections } from '../nodeMesh.js';
import { rbacGuard } from '../security.js';
import {
  provisionNodeEd25519Key,
  rotateNodeEd25519Key,
  revokeNodeEd25519Key,
  listNodeEd25519Keys,
} from '../uicpKeys.js';
import { NodeType, NodeStatus } from '../types.js';
import { applyPaginationResponse, parsePaginationQuery } from '../pagination.js';
import { tenantIdOf } from './helpers.js';

export function registerNodeAndUicpRoutes(app: Express): void {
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
    const schema = z.object({
      name: z.string().min(1).max(160),
      node_type: z.nativeEnum(NodeType).optional(),
      version: z.string().max(40).optional(),
      description: z.string().max(2000).optional(),
      capabilities: z.array(z.string().max(120)).max(50).optional(),
      endpoints: z.record(z.string(), z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const body = parsed.data;
    res.json(
      getNodeRegistry().register(
        {
          name: body.name,
          node_type: body.node_type || NodeType.AI_MODEL,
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
    const pq = parsePaginationQuery(req, 50, 200);
    const fetchLimit = pq.isExplicitPagination ? 500 : pq.limit;
    const items = await getAuditLog().listAsync(fetchLimit, tenantIdOf(req));
    res.json(applyPaginationResponse(res, req, items, 50, (e) => e.timestamp, (e) => e.event_id));
  });

  app.get('/v1/audit/verify', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getAuditLog().verifyChain(tenantIdOf(req)));
  });

  app.get('/v1/connections', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(getNodeRegistry().listConnections(req.query.node_id as string | undefined));
  });

  app.post('/v1/connections', rbacGuard('operator'), (req: Request, res: Response) => {
    const schema = z.object({
      source_node_id: z.string().min(1).max(120),
      target_node_id: z.string().min(1).max(120),
      relation_type: z.string().min(1).max(80).optional(),
      permissions: z.array(z.string().max(80)).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const body = parsed.data;
    const conn = getNodeRegistry().connect(
      body.source_node_id,
      body.target_node_id,
      body.relation_type || 'collaborates_with',
      body.permissions || ['execute', 'submit_result', 'read_evidence']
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

  app.post('/v1/uicp/send', rbacGuard('node'), (req: Request, res: Response) => {
    const body = req.body || {};
    const message = body.message || body;
    const requireEd25519 = body.require_ed25519 === true || message?.protocol_version === '0.2';
    const check = validateEnvelope(message, {
      checkReplay: true,
      verifySignature: true,
      verifyTimestamp: body.verify_timestamp !== false,
      requireEd25519: body.verify_signature === false ? false : body.require_ed25519 === true,
    });
    if (!check.valid) {
      return res.status(check.error_code === 'DUPLICATE_MESSAGE' ? 409 : 400).json(check);
    }
    const tenantId = tenantIdOf(req);
    getAuditLog().record(
      message.source_node_id,
      'UICP_MESSAGE_DELIVERED',
      message.message_id,
      `Delivered ${message.message_type} (${message.protocol_version}, sig=${check.signature_alg || 'none'})`,
      message.security_context?.classification || 'public',
      tenantId
    );
    res.json({
      delivered: true,
      message_id: message.message_id,
      protocol_version: message.protocol_version,
      source_node_id: message.source_node_id,
      target_node_id: message.target_node_id || null,
      signature_valid: check.signature_valid,
      signature_algorithm: check.signature_alg || null,
      ed25519_enforced: requireEd25519,
      received_at: new Date().toISOString(),
    });
  });
}
