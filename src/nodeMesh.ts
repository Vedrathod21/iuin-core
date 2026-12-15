import { NodeType, NodeStatus, ListingType } from './types.js';
import { getNodeRegistry, DEPARTMENT_ID_BY_NAME } from './registry.js';
import { getAgentRouter } from './agents.js';
import { getModelHub } from './modelHub.js';
import { getDomainRouter } from './domains.js';
import { getWorkerPool } from './distributed.js';
import { getToolRegistry } from './tools.js';
import { getMarketplace } from './marketplace.js';

export interface NodeMeshSyncResult {
  total_nodes: number;
  total_connections: number;
  newly_created: number;
  synced_categories: {
    models: number;
    agents: number;
    domains: number;
    workers: number;
    tools: number;
    marketplace_installs: number;
    subsystems: number;
  };
  by_type: Record<string, number>;
}

function mapAgentDepartment(agentId: string): string {
  if (agentId.includes('security') || agentId.includes('verification')) {
    return 'Testing, Safety & Quality Department';
  }
  if (agentId.includes('coding') || agentId.includes('reasoning') || agentId.includes('data')) {
    return 'Technical Engineering Department';
  }
  if (agentId.includes('creative')) {
    return 'Concept & Creative Design Department';
  }
  if (agentId.includes('research') || agentId.includes('memory')) {
    return 'Research & Innovation Department';
  }
  return 'Production & Project Management Department';
}

export function syncAllPlatformNodesAndConnections(): NodeMeshSyncResult {
  const reg = getNodeRegistry();
  const baseMesh = reg.ensureFullMeshConnections();
  const beforeConns = baseMesh.total_connections;

  const edges: Array<{
    sourceNodeId: string;
    targetNodeId: string;
    relationType: string;
    permissions?: string[];
  }> = [];

  // 1. User / Requester Node & Shared Infrastructure Hubs (Tools + Memory)
  reg.ensureNode({
    node_id: 'node-user-001',
    name: 'Network Participant & Requester Node',
    node_type: NodeType.HUMAN,
    owner_id: 'iuin-community',
    description: 'Entry human/client node submitting collaborative tasks over signed UICP envelopes',
    capabilities: ['submit_task', 'human_feedback'],
    endpoints: { tasks: '/v1/tasks' },
    metadata: { org_role: 'requester' },
  });
  edges.push(
    { sourceNodeId: 'node-user-001', targetNodeId: 'iam-oidc-gateway-001', relationType: 'authenticates_participant' },
    { sourceNodeId: 'node-user-001', targetNodeId: 'tool-uicp-001', relationType: 'submit_uicp_request' },
    { sourceNodeId: 'node-user-001', targetNodeId: 'final-outcome-001', relationType: 'receives_verified_outcome' }
  );

  const toolsList = getToolRegistry().list();
  reg.ensureNode({
    node_id: 'tool-registry-001',
    name: 'Sandboxed Tool Execution Hub',
    node_type: NodeType.TOOL,
    owner_id: 'system',
    description: 'Schema-validated sandboxed tools (calculator, RAG search, static analyzer, safe HTTP fetch)',
    capabilities: toolsList.map((t) => t.tool_id),
    endpoints: { tools: '/v1/tools' },
    metadata: { department: 'Technical Engineering Department', tool_count: toolsList.length },
  });
  edges.push(
    { sourceNodeId: 'dept-technical-engineering', targetNodeId: 'tool-registry-001', relationType: 'governs_tools' },
    { sourceNodeId: 'agent-planning-001', targetNodeId: 'tool-registry-001', relationType: 'delegates_tool_calls' },
    { sourceNodeId: 'tool-registry-001', targetNodeId: 'verification-001', relationType: 'submits_tool_evidence' }
  );

  reg.ensureNode({
    node_id: 'memory-hub-001',
    name: 'Scoped Memory Intelligence Node',
    node_type: NodeType.KNOWLEDGE,
    owner_id: 'system',
    description: 'Task, session, project, and organizational TTL-governed memory ledger',
    capabilities: ['memory_read', 'memory_write', 'context_retrieval'],
    endpoints: { memory: '/v1/memory' },
    metadata: { department: 'Research & Innovation Department' },
  });
  edges.push(
    { sourceNodeId: 'dept-research-innovation', targetNodeId: 'memory-hub-001', relationType: 'governs_memory' },
    { sourceNodeId: 'memory-hub-001', targetNodeId: 'knowledge-001', relationType: 'shares_persistent_context' },
    { sourceNodeId: 'knowledge-001', targetNodeId: 'final-outcome-001', relationType: 'grounds_final_outcome' }
  );

  // 1b. Master Spec & Track 1-4 Core Subsystem Nodes (Full Ecosystem Connectivity)
  const subsystemNodes: Array<{
    node_id: string;
    name: string;
    node_type: NodeType;
    description: string;
    capabilities: string[];
    endpoints: Record<string, string>;
    department: string;
    subsystem: string;
  }> = [
    {
      node_id: 'iam-oidc-gateway-001',
      name: 'OIDC/JWT Identity & Tenant Isolation Gateway',
      node_type: NodeType.TOOL,
      description: 'Multi-tenant organization auth, OIDC federation, JWT rotation, and RBAC policy enforcement',
      capabilities: ['oidc_auth', 'jwt_rbac', 'tenant_isolation'],
      endpoints: { login: '/auth/login', oidc: '/auth/oidc/providers', me: '/auth/me' },
      department: 'Testing, Safety & Quality Department',
      subsystem: 'track1_identity',
    },
    {
      node_id: 'workflow-dag-001',
      name: 'Autonomous Workflow DAG Engine',
      node_type: NodeType.AI_AGENT,
      description: 'Executes parallel & sequential workflow waves with retry policies and human approval gates',
      capabilities: ['dag_orchestration', 'parallel_execution', 'human_approval_gate'],
      endpoints: { workflows: '/v1/workflows' },
      department: 'Production & Project Management Department',
      subsystem: 'workflows',
    },
    {
      node_id: 'security-sandbox-001',
      name: 'WASM & Untrusted Plugin Sandbox',
      node_type: NodeType.TOOL,
      description: 'Resource-bounded WebAssembly and isolated plugin execution with SSRF & static code guards',
      capabilities: ['wasm_sandbox', 'plugin_isolation', 'ssrf_guard'],
      endpoints: { wasm: '/v1/sandbox/wasm', executions: '/v1/sandbox/executions' },
      department: 'Testing, Safety & Quality Department',
      subsystem: 'track2_sandbox',
    },
    {
      node_id: 'knowledge-rag-001',
      name: 'Neural Embedding & pgvector RAG Engine',
      node_type: NodeType.KNOWLEDGE,
      description: 'Gemini, Ollama, and OpenAI-compatible embeddings projected to 128-d pgvector semantic search',
      capabilities: ['neural_embeddings', 'pgvector_rag', 'semantic_retrieval'],
      endpoints: { embeddings: '/v1/embeddings', semantic: '/v1/knowledge/semantic' },
      department: 'Research & Innovation Department',
      subsystem: 'track3_rag',
    },
    {
      node_id: 'knowledge-neo4j-001',
      name: 'Neo4j Knowledge Graph Sync Engine',
      node_type: NodeType.KNOWLEDGE,
      description: 'Synchronizes claims, domains, professions, and evidence triples to Neo4j over Bolt with local fallback',
      capabilities: ['neo4j_bolt_sync', 'cypher_graph_query', 'knowledge_graph'],
      endpoints: { sync: '/v1/knowledge/neo4j/sync', graph: '/v1/knowledge/neo4j/graph' },
      department: 'Research & Innovation Department',
      subsystem: 'track3_neo4j',
    },
    {
      node_id: 'verification-nli-001',
      name: 'NLI Entailment & Citation Verifier',
      node_type: NodeType.VERIFICATION,
      description: 'Evaluates claim entailment/contradiction against evidence and performs SSRF-guarded citation checks',
      capabilities: ['nli_entailment', 'contradiction_detection', 'citation_verification'],
      endpoints: { nli: '/v1/verification/nli', citation: '/v1/verification/citation' },
      department: 'Testing, Safety & Quality Department',
      subsystem: 'track3_nli',
    },
    {
      node_id: 'tool-artifacts-s3-001',
      name: 'S3 SigV4 & Deliverable Artifact Store',
      node_type: NodeType.TOOL,
      description: 'Persists DOCX, PDF, and research artifacts to S3-compatible buckets (AWS SigV4) or local object store',
      capabilities: ['s3_sigv4_storage', 'artifact_persistence', 'docx_pdf_archive'],
      endpoints: { artifacts: '/v1/artifacts', status: '/v1/artifacts/status' },
      department: 'Production & Project Management Department',
      subsystem: 'track3_s3',
    },
    {
      node_id: 'compute-dlq-001',
      name: 'Worker Lease Queue & DLQ Recovery Node',
      node_type: NodeType.COMPUTE,
      description: 'Redis/PostgreSQL-backed remote worker lease coordinator and Dead-Letter Queue requeue manager',
      capabilities: ['redis_worker_queue', 'dead_letter_recovery', 'job_requeue'],
      endpoints: { jobs: '/v1/workers/jobs', dlq: '/v1/workers/dlq' },
      department: 'Production & Project Management Department',
      subsystem: 'track2_dlq',
    },
    {
      node_id: 'obs-otel-prom-001',
      name: 'OpenTelemetry & Prometheus Telemetry Node',
      node_type: NodeType.TOOL,
      description: 'Exports W3C traceparent spans (OTLP) and Prometheus 0.0.4 metrics across all node executions',
      capabilities: ['opentelemetry_otlp', 'prometheus_metrics', 'audit_telemetry'],
      endpoints: { metrics: '/metrics', spans: '/v1/otel/spans' },
      department: 'Testing, Safety & Quality Department',
      subsystem: 'track4_observability',
    },
    {
      node_id: 'research-org-001',
      name: 'Open Research & Academic Federation Node',
      node_type: NodeType.RESEARCH,
      description: 'Connects open-source researchers, academic literature, and external research institutions into IUIN',
      capabilities: ['open_research_collab', 'cross_org_federation', 'knowledge_sharing'],
      endpoints: { knowledge: '/v1/knowledge', tasks: '/v1/tasks' },
      department: 'Research & Innovation Department',
      subsystem: 'open_research_federation',
    },
  ];

  for (const sub of subsystemNodes) {
    reg.ensureNode({
      node_id: sub.node_id,
      name: sub.name,
      node_type: sub.node_type,
      owner_id: 'iuin-core',
      description: sub.description,
      capabilities: sub.capabilities,
      endpoints: sub.endpoints,
      metadata: { department: sub.department, subsystem: sub.subsystem },
    });
    const deptId = DEPARTMENT_ID_BY_NAME[sub.department];
    if (deptId) {
      edges.push({ sourceNodeId: deptId, targetNodeId: sub.node_id, relationType: 'governs_subsystem' });
    }
  }

  edges.push(
    // Identity & Security Gateway
    { sourceNodeId: 'iam-oidc-gateway-001', targetNodeId: 'tool-uicp-001', relationType: 'authorizes_uicp_envelope' },
    { sourceNodeId: 'iam-oidc-gateway-001', targetNodeId: 'agent-security-001', relationType: 'enforces_tenant_rbac' },
    // Workflow DAG & Compute DLQ
    { sourceNodeId: 'agent-planning-001', targetNodeId: 'workflow-dag-001', relationType: 'executes_dag_waves' },
    { sourceNodeId: 'workflow-dag-001', targetNodeId: 'compute-pool-001', relationType: 'dispatches_wave_jobs' },
    { sourceNodeId: 'workflow-dag-001', targetNodeId: 'human-expert-001', relationType: 'pauses_for_human_gate' },
    { sourceNodeId: 'workflow-dag-001', targetNodeId: 'final-outcome-001', relationType: 'commits_workflow_output' },
    { sourceNodeId: 'compute-pool-001', targetNodeId: 'compute-dlq-001', relationType: 'routes_failed_to_dlq' },
    { sourceNodeId: 'compute-dlq-001', targetNodeId: 'agent-planning-001', relationType: 'requeues_recovered_jobs' },
    // Plugin Sandbox
    { sourceNodeId: 'marketplace-hub-001', targetNodeId: 'security-sandbox-001', relationType: 'isolates_untrusted_plugins' },
    { sourceNodeId: 'tool-registry-001', targetNodeId: 'security-sandbox-001', relationType: 'sandboxes_tool_execution' },
    { sourceNodeId: 'security-sandbox-001', targetNodeId: 'verification-001', relationType: 'reports_sandbox_telemetry' },
    // Neural RAG, Neo4j & Open Research
    { sourceNodeId: 'memory-hub-001', targetNodeId: 'knowledge-rag-001', relationType: 'embeds_semantic_context' },
    { sourceNodeId: 'knowledge-rag-001', targetNodeId: 'knowledge-001', relationType: 'indexes_neural_vectors' },
    { sourceNodeId: 'knowledge-rag-001', targetNodeId: 'agent-research-001', relationType: 'supplies_semantic_rag' },
    { sourceNodeId: 'knowledge-graph-001', targetNodeId: 'knowledge-neo4j-001', relationType: 'persists_cypher_graph' },
    { sourceNodeId: 'knowledge-neo4j-001', targetNodeId: 'final-outcome-001', relationType: 'grounds_graph_provenance' },
    { sourceNodeId: 'research-org-001', targetNodeId: 'research-node-001', relationType: 'feeds_open_research' },
    { sourceNodeId: 'research-org-001', targetNodeId: 'knowledge-001', relationType: 'contributes_shared_knowledge' },
    // NLI & Citation Verification
    { sourceNodeId: 'verification-001', targetNodeId: 'verification-nli-001', relationType: 'evaluates_claim_entailment' },
    { sourceNodeId: 'verification-nli-001', targetNodeId: 'human-expert-001', relationType: 'flags_contradictions_for_review' },
    { sourceNodeId: 'verification-nli-001', targetNodeId: 'final-outcome-001', relationType: 'certifies_claim_evidence' },
    // S3 Artifacts & OTel Observability
    { sourceNodeId: 'tool-docgen-001', targetNodeId: 'tool-artifacts-s3-001', relationType: 'persists_deliverable_artifacts' },
    { sourceNodeId: 'tool-artifacts-s3-001', targetNodeId: 'final-outcome-001', relationType: 'archives_final_deliverable' },
    { sourceNodeId: 'tool-uicp-001', targetNodeId: 'obs-otel-prom-001', relationType: 'traces_uicp_spans' },
    { sourceNodeId: 'compute-pool-001', targetNodeId: 'obs-otel-prom-001', relationType: 'monitors_worker_latency' },
    { sourceNodeId: 'obs-otel-prom-001', targetNodeId: 'final-outcome-001', relationType: 'records_outcome_telemetry' }
  );

  // 2. Sync all Specialized Agents (10+ AgentRouter entries + custom agents)
  const agents = getAgentRouter().listAgents();
  for (const ag of agents) {
    const deptName = mapAgentDepartment(ag.agent_id);
    const deptId = DEPARTMENT_ID_BY_NAME[deptName];
    reg.ensureNode({
      node_id: ag.agent_id,
      name: ag.name,
      node_type: NodeType.AI_AGENT,
      owner_id: 'agent-router',
      description: ag.role,
      capabilities: ag.capabilities,
      endpoints: { run: `/v1/agents/${ag.agent_id}/run` },
      metadata: {
        department: deptName,
        allowed_tools: ag.allowed_tools,
        requires_human_gate: ag.requires_human_gate,
      },
    });
    if (deptId) {
      edges.push({ sourceNodeId: deptId, targetNodeId: ag.agent_id, relationType: 'governs_agent' });
    }
    if (ag.agent_id !== 'agent-planning-001') {
      edges.push({ sourceNodeId: 'agent-planning-001', targetNodeId: ag.agent_id, relationType: 'capability_route' });
    }
    if (ag.allowed_tools.length > 0) {
      edges.push({ sourceNodeId: ag.agent_id, targetNodeId: 'tool-registry-001', relationType: 'invokes_tools' });
    }
    if (ag.requires_human_gate || ag.agent_id.includes('verification') || ag.agent_id.includes('security')) {
      edges.push({ sourceNodeId: ag.agent_id, targetNodeId: 'verification-001', relationType: 'enforces_safety_and_evidence' });
    }
    if (ag.agent_id === 'agent-memory-001') {
      edges.push({ sourceNodeId: ag.agent_id, targetNodeId: 'memory-hub-001', relationType: 'manages_scoped_memory' });
    }
    if (ag.agent_id === 'agent-orchestrator-001') {
      edges.push({ sourceNodeId: ag.agent_id, targetNodeId: 'final-outcome-001', relationType: 'converges_final_outcome' });
    }
  }
  edges.push({ sourceNodeId: 'tool-uicp-001', targetNodeId: 'agent-security-001', relationType: 'security_screen_ingress' });
  edges.push({ sourceNodeId: 'agent-security-001', targetNodeId: 'agent-planning-001', relationType: 'cleared_for_decomposition' });

  // 3. Sync all Model Hub models (including Gemini Cloud & user-registered models)
  const models = getModelHub().list();
  for (const m of models) {
    reg.ensureNode({
      node_id: m.node_id,
      name: m.display_name,
      node_type: NodeType.AI_MODEL,
      owner_id: 'model-hub',
      description: `${m.provider}:${m.model_name} (quality ${m.quality_score})`,
      status: m.health_status === 'offline' ? NodeStatus.OFFLINE : NodeStatus.ACTIVE,
      capabilities: m.capabilities,
      endpoints: { select: '/v1/models/select', benchmark: `/v1/models/${m.model_id}/benchmark` },
      metadata: {
        department: 'Research & Innovation Department',
        model_id: m.model_id,
        provider: m.provider,
        model_name: m.model_name,
      },
    });
    edges.push(
      { sourceNodeId: 'dept-research-innovation', targetNodeId: m.node_id, relationType: 'governs_model' },
      { sourceNodeId: 'compute-pool-001', targetNodeId: m.node_id, relationType: 'dispatch_model' },
      { sourceNodeId: m.node_id, targetNodeId: 'research-node-001', relationType: 'submit_findings' }
    );
  }

  // 4. Sync all 20+ Domain Intelligence Nodes
  const domains = getDomainRouter().listDomains();
  for (const d of domains) {
    const deptId = DEPARTMENT_ID_BY_NAME[d.department];
    reg.ensureNode({
      node_id: d.domain_id,
      name: d.name,
      node_type: NodeType.DOMAIN,
      owner_id: 'domain-router',
      description: `Domain intelligence node (${d.specializations.slice(0, 4).join(', ')})`,
      capabilities: d.capabilities,
      endpoints: { run: `/v1/domains/${d.key}/run` },
      metadata: {
        key: d.key,
        department: d.department,
        team_tier: d.team_tier,
        requires_human_oversight: Boolean(d.requires_human_oversight),
      },
    });
    edges.push(
      { sourceNodeId: 'agent-planning-001', targetNodeId: d.domain_id, relationType: 'domain_handoff' },
      { sourceNodeId: d.domain_id, targetNodeId: 'research-node-001', relationType: 'contributes_domain_findings' },
      { sourceNodeId: d.domain_id, targetNodeId: 'human-architect-001', relationType: 'domain_review' }
    );
    if (deptId) {
      edges.push({ sourceNodeId: deptId, targetNodeId: d.domain_id, relationType: 'governs_domain' });
    }
    for (const relKey of d.related_domains || []) {
      const targetDom = domains.find((x) => x.key === relKey);
      if (targetDom) {
        edges.push({ sourceNodeId: d.domain_id, targetNodeId: targetDom.domain_id, relationType: 'cross_domain_collab' });
      }
    }
  }

  // 5. Sync all Distributed Compute Workers
  const workers = getWorkerPool().list();
  for (const w of workers) {
    reg.ensureNode({
      node_id: w.worker_id,
      name: w.name,
      node_type: NodeType.COMPUTE,
      owner_id: 'worker-pool',
      description: `${w.cpu_cores} CPU cores, ${w.memory_gb}GB RAM${w.has_gpu ? `, GPU ${w.gpu_memory_gb}GB` : ''} (${w.region})`,
      status: w.status === 'offline' ? NodeStatus.OFFLINE : NodeStatus.ACTIVE,
      capabilities: w.has_gpu ? ['distributed_compute', 'gpu_compute', 'worker_lease'] : ['distributed_compute', 'worker_lease'],
      endpoints: { lease: `/v1/workers/${w.worker_id}/lease`, heartbeat: `/v1/workers/${w.worker_id}/heartbeat` },
      metadata: {
        department: 'Production & Project Management Department',
        region: w.region,
        has_gpu: w.has_gpu,
      },
    });
    edges.push(
      { sourceNodeId: 'compute-pool-001', targetNodeId: w.worker_id, relationType: 'schedules_worker' },
      { sourceNodeId: w.worker_id, targetNodeId: 'final-outcome-001', relationType: 'returns_compute_result' }
    );
  }

  // 6. Sync Installed Marketplace Items as live connected nodes
  const installs = getMarketplace().listInstalls();
  for (const inst of installs) {
    const listing = getMarketplace().get(inst.listing_id);
    if (!listing) continue;
    const nodeType =
      listing.listing_type === ListingType.DOMAIN
        ? NodeType.DOMAIN
        : listing.listing_type === ListingType.NODE
          ? NodeType.COMPUTE
          : listing.listing_type === ListingType.TOOL
            ? NodeType.TOOL
            : NodeType.AI_AGENT;
    const mktNodeId = `mkt-node-${listing.listing_id}`;
    reg.ensureNode({
      node_id: mktNodeId,
      name: `${listing.name} (Marketplace v${inst.version})`,
      node_type: nodeType,
      owner_id: listing.publisher,
      description: listing.description,
      capabilities: listing.capabilities,
      endpoints: { marketplace: `/v1/marketplace/${listing.listing_id}` },
      metadata: {
        installed_by: inst.installed_by,
        manifest_sha256: inst.manifest_sha256,
        listing_id: listing.listing_id,
      },
    });
    edges.push(
      { sourceNodeId: 'marketplace-hub-001', targetNodeId: mktNodeId, relationType: 'installed_extension' },
      { sourceNodeId: mktNodeId, targetNodeId: 'security-sandbox-001', relationType: 'sandbox_verified' },
      { sourceNodeId: mktNodeId, targetNodeId: 'agent-planning-001', relationType: 'extends_capabilities' }
    );
  }

  reg.connectMany(edges);

  const finalNodes = reg.list();
  const finalConns = reg.listConnections();
  const byType: Record<string, number> = {};
  for (const n of finalNodes) {
    byType[n.node_type] = (byType[n.node_type] || 0) + 1;
  }

  return {
    total_nodes: finalNodes.length,
    total_connections: finalConns.length,
    newly_created: baseMesh.newly_created + Math.max(0, finalConns.length - beforeConns),
    synced_categories: {
      models: models.length,
      agents: agents.length,
      domains: domains.length,
      workers: workers.length,
      tools: toolsList.length,
      marketplace_installs: installs.length,
      subsystems: subsystemNodes.length,
    },
    by_type: byType,
  };
}
