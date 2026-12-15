import crypto from 'crypto';
import {
  NodeRecord,
  NodeStatus,
  NodeType,
  Capability,
  NodeConnection,
  DepartmentInfo,
  AuditEvent,
} from './types.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { nodeRepository, auditRepository } from './repositories.js';
import { secureId } from './security.js';
import { getEventBus } from './events.js';

export const FIVE_DEPARTMENTS: DepartmentInfo[] = [
  {
    department_id: 'dept-research-innovation',
    name: 'Research & Innovation Department',
    leadership: 'Chief Research Officer',
    focus: 'Multi-model synthesis, scientific literature review, and experimental frontiers',
    responsibilities: [
      'Scientific research & emerging technology evaluation',
      'Knowledge discovery & feasibility studies',
      'Cross-model synthesis & publications',
    ],
    lead_node_types: [NodeType.RESEARCH, NodeType.AI_MODEL, NodeType.KNOWLEDGE],
  },
  {
    department_id: 'dept-concept-design',
    name: 'Concept & Creative Design Department',
    leadership: 'Chief Design Architect',
    focus: 'Spatial aesthetics, Interior Design, Cafe Design, and human-centered concepts',
    responsibilities: [
      'Concept development & architecture design',
      'Interior & Cafe hospitality experience planning',
      'Design language & prototype concepts',
    ],
    lead_node_types: [NodeType.DOMAIN, NodeType.HUMAN],
  },
  {
    department_id: 'dept-technical-engineering',
    name: 'Technical Engineering Department',
    leadership: 'Chief Technology Officer',
    focus: 'Logic Design, hardware/software architecture, UICP protocol, and compute scaling',
    responsibilities: [
      'Software, hardware & RTL/FPGA logic engineering',
      'Distributed computing & API integration',
      'CAD/BIM, simulations & technical verification',
    ],
    lead_node_types: [NodeType.DOMAIN, NodeType.TOOL, NodeType.COMPUTE],
  },
  {
    department_id: 'dept-testing-safety-quality',
    name: 'Testing, Safety & Quality Department',
    leadership: 'Chief Quality and Security Officer',
    focus: 'Cross-model comparison, evidence verification, human expert sign-off, and reproducibility',
    responsibilities: [
      'Evidence verification & standards compliance',
      'Security assessment & risk management',
      'Reproducibility & human expert review gates',
    ],
    lead_node_types: [NodeType.VERIFICATION, NodeType.HUMAN],
  },
  {
    department_id: 'dept-production-pm',
    name: 'Production & Project Management Department',
    leadership: 'Chief Operations Officer',
    focus: 'Task decomposition, capability routing, distributed scheduling, and marketplace governance',
    responsibilities: [
      'Project planning & resource allocation',
      'Execution monitoring & delivery management',
      'Open-source agent marketplace operations',
    ],
    lead_node_types: [NodeType.AI_AGENT, NodeType.COMPUTE],
  },
];

export const GOVERNANCE_OFFICES = [
  'Architecture Review Board',
  'Open-Source Governance Office',
  'AI Ethics and Responsible Intelligence Office',
  'Security and Privacy Office',
  'Global Research Coordination Office',
  'Human Expert Advisory Council',
  'Standards and Interoperability Office',
];

export const TWELVE_TECHNICAL_LAYERS = [
  { layer: 1, name: 'User Interface', role: 'Dashboards, collaborative workspace, and human review console' },
  { layer: 2, name: 'API Gateway', role: 'Authentication, request validation, and external integrations' },
  { layer: 3, name: 'Orchestration', role: 'Task decomposition, capability coordination, and scheduling' },
  { layer: 4, name: 'Intelligence', role: 'Multiple independent AI model nodes' },
  { layer: 5, name: 'Agent', role: 'Specialized AI agent execution' },
  { layer: 6, name: 'Domain', role: '3 master design teams and 17 universal domain nodes' },
  { layer: 7, name: 'Human Collaboration', role: 'Human experts, reviewers, and safety sign-offs' },
  { layer: 8, name: 'Distributed Compute', role: 'Cloud, GPU, and edge worker pool' },
  { layer: 9, name: 'Knowledge', role: 'Structured claims, evidence records, and shared memory' },
  { layer: 10, name: 'Verification', role: 'Cross-model comparison, provenance, and quality control' },
  { layer: 11, name: 'Security & Governance', role: 'Identity, permissions, audit trails, and accountability' },
  { layer: 12, name: 'Output', role: 'Verified combined reports, designs, and reproducibility digests' },
];

export const UICP_MODULES = [
  { code: 'UICP-ID', name: 'Universal Node Identity' },
  { code: 'UICP-CAP', name: 'Node Capability Declaration' },
  { code: 'UICP-TASK', name: 'Standardized Task Structure' },
  { code: 'UICP-MSG', name: 'Node Messaging' },
  { code: 'UICP-ROUTE', name: 'Intelligent Task Routing' },
  { code: 'UICP-EVID', name: 'Evidence Tracking' },
  { code: 'UICP-SEC', name: 'Authentication and Permissions' },
  { code: 'UICP-RES', name: 'Result Exchange' },
  { code: 'UICP-VER', name: 'Result Verification' },
  { code: 'UICP-AUD', name: 'Audit and Reproducibility' },
];

export const SIX_ROADMAP_PHASES = [
  { phase: 1, title: 'Three-Model Prototype', summary: 'Three independent open-source AI models solve tasks in parallel with cross-model comparison and combined reporting.', status: 'active' },
  { phase: 2, title: 'Intelligent Agent Orchestration', summary: 'Planning, Research, Meta, and Innovation agents decompose tasks into parallel WBS tracks over UICP envelopes.', status: 'active' },
  { phase: 3, title: 'Human Expert Verification', summary: 'Mandatory human-in-the-loop review gates, evidence provenance stubs, and RBAC claim sign-off.', status: 'active' },
  { phase: 4, title: 'Domain Node Integration', summary: '3 Specialized Master Design Teams and 17 Universal Domain Nodes wired across all 5 Major Departments.', status: 'active' },
  { phase: 5, title: 'Distributed Computing & Open Agent Marketplace', summary: 'Worker lease pools, GPU/CPU job scheduling, and security-reviewed open-source agent & tool catalog.', status: 'active' },
  { phase: 6, title: 'Global Collaborative Intelligence Ecosystem', summary: 'Federated UICP discovery, PostgreSQL + pgvector cluster readiness, Neo4j knowledge graph, and universal accessibility.', status: 'active' },
];

export const PROPOSED_TECH_STACK = [
  { layer: 'Orchestration & API', stack: ['TypeScript / Node.js 22 Runtime', 'FastAPI / Python Interop SDK', 'LangGraph DAG Workflows'] },
  { layer: 'Model Inference', stack: ['Gemini Live Engine', 'Ollama (Llama 3.2 / Mistral / Phi-3)', 'vLLM OpenAI-Compatible Nodes'] },
  { layer: 'Data, Vector & Graph', stack: ['SQLite WAL (Embedded Primary)', 'PostgreSQL 16 + pgvector', 'Neo4j Knowledge Graph & Redis Queue'] },
  { layer: 'Protocol & Delivery', stack: ['UICP/0.1–0.2 HMAC Envelopes', 'Docker & Compose Cluster', 'DOCX / PDF Deliverable Exporters'] },
];

export const FOUNDATIONAL_DECISIONS = [
  { decision: 'Vision', scope: 'All domains of human knowledge and intelligence' },
  { decision: 'Ownership', scope: 'Open-source and community-driven' },
  { decision: 'Starting Approach', scope: 'Architecture-first development' },
  { decision: 'Platform', scope: 'Cloud-first distributed infrastructure' },
  { decision: 'Governance', scope: 'Transparent and accountable' },
  { decision: 'Intelligence', scope: 'Collaborative and multi-model' },
  { decision: 'Verification', scope: 'Evidence-based and human-assisted' },
  { decision: 'Expansion', scope: 'Globally extensible domain and node ecosystem' },
];

export const CORE_OBJECTIVES = [
  'Multiple AI model collaboration',
  'Intelligent task decomposition',
  'Specialized AI agent coordination',
  'Distributed research execution',
  'Human expert verification',
  'Cross-model result comparison',
  'Shared knowledge infrastructure',
  'Open-source agent marketplace',
  'Collaborative problem-solving',
  'Transparent decision and evidence tracking',
  'Universal node connectivity',
  'Reproducible research and execution',
  'Secure distributed computing',
  'Global intelligence collaboration',
];

export const UNIVERSAL_DOMAIN_NODE_TEMPLATE = [
  'Domain Research Engine',
  'Domain Concept Engine',
  'Domain Technical Engineering Engine',
  'Domain Testing and Validation Engine',
  'Domain Production Engine',
  'Domain Knowledge Repository',
  'Domain Agent Registry',
  'Domain Capability Registry',
  'Domain API Interface',
  'Domain Output and Documentation System',
];

export const MODEL_COLLABORATION_MODULES = [
  'Model Registry',
  'Model Connection Manager',
  'Model Capability Analyzer',
  'Task Decomposition Engine',
  'Intelligent Model Router',
  'Parallel Execution Manager',
  'Response Collection Engine',
  'Cross-Model Comparison Engine',
  'Conflict Detection Engine',
  'Evidence Verification Engine',
  'Consensus Analysis Engine',
  'Final Report Generator',
  'Failure Recovery Manager',
  'Model Performance Evaluator',
];

export const AGENT_CATEGORIES = [
  { category: 'Research Agents', agents: ['Researcher Agent', 'Literature Review Agent', 'Evidence Collection Agent'] },
  { category: 'Analysis Agents', agents: ['Logical Analysis Agent', 'Mathematical Analysis Agent', 'Evaluation Agent'] },
  { category: 'Engineering Agents', agents: ['Software Engineering Agent', 'Hardware Engineering Agent', 'Mechanical Engineering Agent', 'Electrical Engineering Agent'] },
  { category: 'Design Agents', agents: ['Architecture Agent', 'Interior Design Agent', 'Graphic Design Agent', 'Visualization Agent'] },
  { category: 'Planning Agents', agents: ['Project Planning Agent', 'Task Management Agent', 'Resource Allocation Agent'] },
  { category: 'Verification Agents', agents: ['Fact Checking Agent', 'Code Testing Agent', 'Citation Checking Agent'] },
  { category: 'Security Agents', agents: ['Threat Analysis Agent', 'Privacy Audit Agent', 'Access Review Agent'] },
  { category: 'Knowledge Agents', agents: ['Knowledge Organization Agent', 'Knowledge Graph Agent', 'Memory Management Agent'] },
  { category: 'Communication Agents', agents: ['Model Coordination Agent', 'Human Coordination Agent', 'Node Messaging Agent'] },
  { category: 'Production Agents', agents: ['Documentation Agent', 'Deployment Agent', 'Reporting Agent'] },
];

export const ENGINEERING_ROADMAP_PHASES = [
  {
    phase: 0,
    title: 'Engineering Foundation',
    deliverables: ['Master technical specifications', 'Repository architecture', 'Database migrations', 'API contract baseline', 'Testing & CI readiness', 'Environment config'],
    exit_criteria: 'All foundational architectural specs, database schemas, and development workflows are documented and executable.',
    status: 'active',
  },
  {
    phase: 1,
    title: 'Core Prototype',
    deliverables: ['Three independent model adapters', 'Orchestration engine', 'Parallel execution', 'Cross-model comparison', 'Report generator', 'Audit & reproducibility logs'],
    exit_criteria: 'Three independent AI models collaborate on a task and produce a structured verified comparison report.',
    status: 'active',
  },
  {
    phase: 2,
    title: 'Universal Node Foundation',
    deliverables: ['Node registry & identity', 'Capability declaration', 'Node health checks', 'TypeScript & Python SDKs', 'UICP messaging', 'Auth & node permissions'],
    exit_criteria: 'At least three independent node implementations can register and exchange tasks using UICP.',
    status: 'active',
  },
  {
    phase: 3,
    title: 'Agent & Orchestration Ecosystem',
    deliverables: ['10-category agent registry', 'Task decomposition', 'Capability routing', 'Workflow DAG dependencies', 'Parallel/sequential execution', 'Retry & monitoring'],
    exit_criteria: 'A complex task can be divided into subtasks and executed by multiple specialized agents.',
    status: 'active',
  },
  {
    phase: 4,
    title: 'Knowledge & Verification',
    deliverables: ['Knowledge ingestion', 'Source tracking', 'Claim extraction', 'Evidence records', 'Conflict detection', 'Human review gate', 'Audit trail'],
    exit_criteria: 'A research report can trace its important claims to evidence and clearly identify unresolved findings.',
    status: 'active',
  },
  {
    phase: 5,
    title: 'Domain Intelligence Integration',
    deliverables: ['Interior Design Node', 'Cafe Design Node', 'Logic Design Node', '17 Universal Domain Nodes', 'Cross-domain routing', 'Domain knowledge'],
    exit_criteria: 'Multiple domain nodes successfully collaborate on a shared engineering or design task.',
    status: 'active',
  },
  {
    phase: 6,
    title: 'Distributed Computing',
    deliverables: ['Remote worker registration', 'Compute worker pools', 'GPU scheduling', 'Secure remote communication', 'Resource accounting', 'Execution recovery'],
    exit_criteria: 'Independent infrastructure operators can contribute authorized resources to IUIN.',
    status: 'active',
  },
  {
    phase: 7,
    title: 'Open Global Ecosystem',
    deliverables: ['Public developer SDKs', 'Agent marketplace', 'Node marketplace', 'Community governance', 'Public OpenAPI docs', 'PostgreSQL/pgvector migration'],
    exit_criteria: 'External developers can create, publish, register, and operate interoperable IUIN nodes.',
    status: 'active',
  },
];

export const ENGINEERING_COMPLETION_MATRIX = [
  { area: 'System architecture', spec_status: 'Initial baseline prepared', runtime_status: 'implemented_core' },
  { area: 'Organization architecture', spec_status: 'Initial baseline prepared', runtime_status: 'implemented_core' },
  { area: 'Universal nodes', spec_status: 'Initial baseline prepared', runtime_status: 'implemented_full_mesh' },
  { area: 'UICP protocol', spec_status: 'Experimental draft (0.1–0.2)', runtime_status: 'implemented_hmac_replay' },
  { area: 'Database design', spec_status: 'Initial schema prepared', runtime_status: 'sqlite_wal_plus_pgvector_async' },
  { area: 'API architecture', spec_status: 'Initial contract prepared', runtime_status: 'implemented_v1_v2_apiv1_auth' },
  { area: 'Security', spec_status: 'Initial baseline prepared', runtime_status: 'oidc_jwt_rbac_wasm_ssrf_implemented' },
  { area: 'Evidence verification', spec_status: 'Initial workflow prepared', runtime_status: 'implemented_nli_citation_human_gate' },
  { area: 'Cloud architecture', spec_status: 'Proposed', runtime_status: 'helm_otel_prom_redis_s3_ready' },
  { area: 'SDK', spec_status: 'Design stage', runtime_status: 'ts_and_python_sdks_included' },
  { area: 'Agent marketplace', spec_status: 'Design stage', runtime_status: 'implemented_wasm_sandbox_gated' },
  { area: 'Production deployment & security audit', spec_status: 'Requires external production hardening', runtime_status: 'helm_ci_chaos_ready_external_audit_pending' },
];

export const CENTRAL_INTELLIGENCE_OFFICE_ROLES = [
  'Global Intelligence Director',
  'Chief Strategy Officer',
  'Chief Research Officer',
  'Chief Design Architect',
  'Chief Technology Officer',
  'Chief Engineering Officer',
  'Chief Quality and Verification Officer',
  'Chief Security and Risk Officer',
  'Chief Innovation Officer',
  'Chief Operations Officer',
];

export const UAMIE_EXECUTION_STAGES = [
  { stage: 1, name: 'Receive User Task' },
  { stage: 2, name: 'Understand Objective & Constraints' },
  { stage: 3, name: 'Discover Required Professions' },
  { stage: 4, name: 'Build Dynamic Organization' },
  { stage: 5, name: 'Assign Professional Responsibilities' },
  { stage: 6, name: 'Create Project Knowledge Structure' },
  { stage: 7, name: 'Decompose Task into Subtasks' },
  { stage: 8, name: 'Identify Parallel Workflows' },
  { stage: 9, name: 'Conduct Research' },
  { stage: 10, name: 'Develop Concepts' },
  { stage: 11, name: 'Perform Technical Engineering' },
  { stage: 12, name: 'Develop Visualizations' },
  { stage: 13, name: 'Run Innovation & Simulation Reviews' },
  { stage: 14, name: 'Integrate Professional Outputs' },
  { stage: 15, name: 'Conduct Independent Audits' },
  { stage: 16, name: 'Run Meta-Intelligence Review' },
  { stage: 17, name: 'Implement Justified Improvements' },
  { stage: 18, name: 'Verify Final Deliverables' },
  { stage: 19, name: 'Generate Project Documentation' },
  { stage: 20, name: 'Deliver Final Output' },
];

export const DEPARTMENT_ID_BY_NAME: Record<string, string> = Object.fromEntries(
  FIVE_DEPARTMENTS.map((d) => [d.name, d.department_id])
);

function computeAuditHash(prevHash: string, evt: AuditEvent, tenantId: string): string {
  const canonical = [
    prevHash,
    evt.event_id,
    evt.actor_node_id,
    evt.action,
    evt.target_id,
    evt.detail,
    evt.classification,
    evt.timestamp,
    tenantId,
  ].join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export class AuditLog {
  record(
    actorNodeId: string,
    action: string,
    targetId: string,
    detail: string,
    classification: string = 'public',
    tenantId: string = 'default'
  ): AuditEvent {
    const db = getDb();
    const lastRow = db
      .prepare('SELECT event_hash FROM audit_events WHERE event_hash IS NOT NULL ORDER BY id DESC LIMIT 1')
      .get() as { event_hash?: string } | undefined;
    const prevHash = lastRow?.event_hash || 'GENESIS';

    const evt: AuditEvent = {
      event_id: secureId('audit'),
      actor_node_id: actorNodeId,
      action,
      target_id: targetId,
      detail,
      classification,
      timestamp: new Date().toISOString(),
      prev_hash: prevHash,
    };
    evt.event_hash = computeAuditHash(prevHash, evt, tenantId);

    db.prepare(
      'INSERT INTO audit_events (event_id, data_json, timestamp, tenant_id, prev_hash, event_hash) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(evt.event_id, JSON.stringify(evt), evt.timestamp, tenantId, evt.prev_hash, evt.event_hash);
    if (isPostgresActive()) {
      getPostgresAdapter().insertAuditEvent(evt, tenantId).catch(() => {});
    }
    getEventBus().publish(`audit.${action.toLowerCase()}`, actorNodeId, targetId, detail);
    return evt;
  }

  verifyChain(tenantId?: string): {
    valid: boolean;
    checked_count: number;
    head_hash: string | null;
    broken_at_event_id?: string | null;
    reason?: string;
  } {
    const db = getDb();
    const rows = db
      .prepare(
        'SELECT id, event_id, data_json, tenant_id, prev_hash, event_hash FROM audit_events ORDER BY id ASC'
      )
      .all() as Array<{
      id: number;
      event_id: string;
      data_json: string;
      tenant_id: string;
      prev_hash: string | null;
      event_hash: string | null;
    }>;

    let expectedPrev = 'GENESIS';
    let checked = 0;
    let headHash: string | null = null;

    for (const r of rows) {
      if (!r.event_hash) continue;
      let parsed: AuditEvent;
      try {
        parsed = JSON.parse(r.data_json) as AuditEvent;
      } catch {
        return {
          valid: false,
          checked_count: checked,
          head_hash: headHash,
          broken_at_event_id: r.event_id,
          reason: 'Malformed JSON payload in audit row',
        };
      }

      if ((r.prev_hash || 'GENESIS') !== expectedPrev) {
        return {
          valid: false,
          checked_count: checked,
          head_hash: headHash,
          broken_at_event_id: r.event_id,
          reason: `Chain discontinuity: expected prev_hash=${expectedPrev}, got ${r.prev_hash}`,
        };
      }

      const recomputed = computeAuditHash(r.prev_hash || 'GENESIS', parsed, r.tenant_id || 'default');
      if (recomputed !== r.event_hash) {
        return {
          valid: false,
          checked_count: checked,
          head_hash: headHash,
          broken_at_event_id: r.event_id,
          reason: 'Payload digest mismatch: audit event tampered',
        };
      }

      expectedPrev = r.event_hash;
      if (!tenantId || r.tenant_id === tenantId || r.tenant_id === 'default') {
        checked += 1;
        headHash = r.event_hash;
      }
    }

    return {
      valid: true,
      checked_count: checked,
      head_hash: headHash,
    };
  }

  list(limit: number = 100, tenantId?: string): AuditEvent[] {
    const db = getDb();
    const rows = tenantId
      ? (db
          .prepare("SELECT data_json FROM audit_events WHERE tenant_id = ? OR tenant_id = 'default' ORDER BY id DESC LIMIT ?")
          .all(tenantId, limit) as Array<{ data_json: string }>)
      : (db
          .prepare('SELECT data_json FROM audit_events ORDER BY id DESC LIMIT ?')
          .all(limit) as Array<{ data_json: string }>);
    return rows.map((r) => JSON.parse(r.data_json));
  }

  async listAsync(limit: number = 100, tenantId?: string): Promise<AuditEvent[]> {
    return auditRepository.listAsync(limit, tenantId);
  }
}

let auditLogInstance: AuditLog | null = null;
export function getAuditLog(): AuditLog {
  if (!auditLogInstance) {
    auditLogInstance = new AuditLog();
  }
  return auditLogInstance;
}

export class NodeRegistry {
  constructor() {
    this.ensureSeeded();
  }

  private ensureSeeded() {
    const db = getDb();
    const existingCount = (db.prepare('SELECT COUNT(*) as c FROM nodes').get() as { c: number }).c;
    if (existingCount === 0) {
      this.seedDefaultNodes();
      this.seedDefaultConnections();
    } else {
      this.ensureCoreHubNodes();
    }
  }

  private saveNode(node: NodeRecord, tenantId?: string) {
    const resolvedTenant = tenantId || (node.metadata?.tenant_id as string) || 'default';
    getDb()
      .prepare('INSERT OR REPLACE INTO nodes (node_id, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?)')
      .run(node.node_id, JSON.stringify(node), node.updated_at, resolvedTenant);
    if (isPostgresActive()) {
      getPostgresAdapter().upsertNode(node, resolvedTenant).catch(() => {});
    }
  }

  private saveConnection(conn: NodeConnection, tenantId: string = 'default') {
    getDb()
      .prepare('INSERT OR REPLACE INTO connections (connection_id, data_json, created_at, tenant_id) VALUES (?, ?, ?, ?)')
      .run(conn.connection_id, JSON.stringify(conn), conn.created_at, tenantId);
    if (isPostgresActive()) {
      getPostgresAdapter().upsertConnection(conn, tenantId).catch(() => {});
    }
  }

  private seedDefaultNodes() {
    const now = new Date().toISOString();
    const defaults: NodeRecord[] = [
      {
        node_id: 'model-a',
        name: 'Research Model Node A (Llama 3.2)',
        node_type: NodeType.AI_MODEL,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Primary open-source research intelligence node (llama family)',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['scientific_research', 'logical_analysis', 'summarization'],
        endpoints: { health: '/health', tasks: '/v1/tasks' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'model-b',
        name: 'Research Model Node B (Mistral)',
        node_type: NodeType.AI_MODEL,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Secondary open-source research intelligence node (mistral family)',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['scientific_research', 'logical_analysis', 'summarization'],
        endpoints: { health: '/health', tasks: '/v1/tasks' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'model-c',
        name: 'Research Model Node C (Phi-3)',
        node_type: NodeType.AI_MODEL,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Tertiary open-source research intelligence node (phi family)',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['scientific_research', 'logical_analysis', 'summarization'],
        endpoints: { health: '/health', tasks: '/v1/tasks' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'agent-planning-001',
        name: 'Planning & Decomposition Agent',
        node_type: NodeType.AI_AGENT,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Task decomposition, dependency graph & workflow routing agent',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['planning_agent', 'logical_analysis'],
        endpoints: { plan: '/v1/agents/plan' },
        metadata: { department: 'Production & Project Management Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'agent-research-001',
        name: 'Specialized Research Agent',
        node_type: NodeType.AI_AGENT,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Structured research synthesis and risk extraction agent',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['research_agent', 'scientific_research'],
        endpoints: { research: '/v1/agents/research' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'human-expert-001',
        name: 'Lead Systems Verification Expert',
        node_type: NodeType.HUMAN,
        version: '1.0.0',
        owner_id: 'human-council',
        description: 'Human-in-the-loop safety, claim sign-off, and architectural reviewer',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['human_review', 'verification', 'safety_audit'],
        endpoints: { review: '/v1/knowledge' },
        metadata: { department: 'Testing, Safety & Quality Department', role: 'Principal Reviewer' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'human-architect-001',
        name: 'Master Design & Engineering Reviewer',
        node_type: NodeType.HUMAN,
        version: '1.0.0',
        owner_id: 'human-council',
        description: 'Human domain expert overseeing Interior, Cafe, and Logic Design teams',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['human_review', 'interior_design', 'cafe_design', 'logic_design'],
        endpoints: { review: '/v1/domains' },
        metadata: { department: 'Concept & Creative Design Department', role: 'Domain Lead' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'research-node-001',
        name: 'Cross-Model Comparison Engine',
        node_type: NodeType.RESEARCH,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Identifies agreements, unique insights, and contradictions across model nodes',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['cross_model_comparison', 'scientific_research'],
        endpoints: {},
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'tool-uicp-001',
        name: 'UICP Protocol & Audit Tool',
        node_type: NodeType.TOOL,
        version: '0.2.0',
        owner_id: 'system',
        description: 'Envelope validator, HMAC signer, replay guard, and reproducibility hash generator',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['uicp_validation', 'reproducibility_logging'],
        endpoints: { validate: '/v1/uicp/validate' },
        metadata: { department: 'Technical Engineering Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'compute-pool-001',
        name: 'Distributed Compute Scheduler',
        node_type: NodeType.COMPUTE,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Allocates CPU/GPU workers with queue leases, retries & failure recovery',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['distributed_scheduling', 'gpu_compute'],
        endpoints: { workers: '/v1/workers' },
        metadata: { department: 'Production & Project Management Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'knowledge-001',
        name: 'Shared Knowledge & Evidence Graph',
        node_type: NodeType.KNOWLEDGE,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Persistent SQLite + vector-indexed institutional memory with evidence provenance',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['knowledge_ingest', 'evidence_tracking'],
        endpoints: { knowledge: '/v1/knowledge' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'verification-001',
        name: 'Evidence & Claim Verification Engine',
        node_type: NodeType.VERIFICATION,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Semantic alignment, contradiction detection, confidence calibration & human gate',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['verification', 'evidence_tracking'],
        endpoints: { verify: '/v1/knowledge' },
        metadata: { department: 'Testing, Safety & Quality Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'agent-innovation-001',
        name: 'UAMIE Innovation Lab Node',
        node_type: NodeType.AI_AGENT,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Generates unconventional architectures, emerging tech synthesis, and proven vs experimental proposals',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['innovation_lab', 'scientific_research'],
        endpoints: { tasks: '/v1/tasks' },
        metadata: { department: 'Research & Innovation Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'tool-simulation-001',
        name: 'What-If Simulation & Scenario Lab',
        node_type: NodeType.TOOL,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Evaluates normal, high-load, failure, and A-D architectural scenarios with explicit assumptions',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['simulation_lab', 'logical_analysis'],
        endpoints: { tasks: '/v1/tasks' },
        metadata: { department: 'Technical Engineering Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'verification-audit-001',
        name: 'Independent Audit Intelligence Engine',
        node_type: NodeType.VERIFICATION,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Challenges team assumptions across safety, security, cost, feasibility, and standards compliance',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['audit_intelligence', 'verification'],
        endpoints: { tasks: '/v1/tasks' },
        metadata: { department: 'Testing, Safety & Quality Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'agent-meta-001',
        name: 'Meta-Intelligence Supervisory Node',
        node_type: NodeType.AI_AGENT,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Discovers missing professions, optimizes parallel workflows, and checks cross-department compatibility',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['meta_intelligence', 'planning_agent'],
        endpoints: { tasks: '/v1/tasks' },
        metadata: { department: 'Production & Project Management Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'knowledge-graph-001',
        name: 'Semantic Knowledge Graph Engine',
        node_type: NodeType.KNOWLEDGE,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Links professions, departments, technologies, tasks, claims, evidence, and architectural decisions',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['knowledge_graph', 'knowledge_ingest'],
        endpoints: { knowledge: '/v1/knowledge/graph' },
        metadata: { department: 'Research & Innovation Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'tool-docgen-001',
        name: 'Document Generation Engine (DOCX + PDF)',
        node_type: NodeType.TOOL,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Compiles structured multi-department reports into downloadable DOCX and PDF deliverables',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['document_export', 'summarization'],
        endpoints: { export_docx: '/v1/tasks/{task_id}/export/docx', export_pdf: '/v1/tasks/{task_id}/export/pdf' },
        metadata: { department: 'Production & Project Management Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      ...this.buildCoreHubNodes(now),
    ];

    for (const node of defaults) {
      this.saveNode(node);
    }
  }

  private buildCoreHubNodes(now: string): NodeRecord[] {
    const deptNodeTypes: Record<string, NodeType> = {
      'dept-research-innovation': NodeType.RESEARCH,
      'dept-concept-design': NodeType.DOMAIN,
      'dept-technical-engineering': NodeType.TOOL,
      'dept-testing-safety-quality': NodeType.VERIFICATION,
      'dept-production-pm': NodeType.AI_AGENT,
    };

    const deptNodes: NodeRecord[] = FIVE_DEPARTMENTS.map((dept) => ({
      node_id: dept.department_id,
      name: dept.name,
      node_type: deptNodeTypes[dept.department_id] || NodeType.DOMAIN,
      version: '1.0.0',
      owner_id: 'iuin-governance',
      description: `${dept.focus} (Leadership: ${dept.leadership || 'Department Chief'})`,
      status: NodeStatus.ACTIVE,
      protocol_versions: ['0.1', '0.2'],
      capabilities: ['department_governance', ...(dept.responsibilities || []).slice(0, 2).map((r) => r.toLowerCase().replace(/[^a-z0-9]+/g, '_'))],
      endpoints: { blueprint: '/v1/blueprint', departments: '/v1/departments' },
      metadata: { org_role: 'department', department: dept.name, leadership: dept.leadership },
      last_heartbeat: now,
      created_at: now,
      updated_at: now,
    }));

    return [
      ...deptNodes,
      {
        node_id: 'marketplace-hub-001',
        name: 'Open Agent & Node Marketplace Hub',
        node_type: NodeType.TOOL,
        version: '2.0.0',
        owner_id: 'system',
        description: 'Security-reviewed catalog of open-source agents, domain teams, compute nodes, and tools',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['marketplace_registry', 'agent_discovery', 'security_gate'],
        endpoints: { marketplace: '/v1/marketplace' },
        metadata: { department: 'Production & Project Management Department', org_role: 'marketplace_hub' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      {
        node_id: 'final-outcome-001',
        name: 'Final Verified Outcome & Synthesis Hub',
        node_type: NodeType.KNOWLEDGE,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Converges 3-model consensus, domain teams, verification gates, and human sign-off into the final desired deliverable',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1', '0.2'],
        capabilities: ['final_synthesis', 'deliverable_verification', 'reproducibility_logging'],
        endpoints: { tasks: '/v1/tasks' },
        metadata: { department: 'Testing, Safety & Quality Department', org_role: 'final_deliverable' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
    ];
  }

  private ensureCoreHubNodes() {
    const now = new Date().toISOString();
    const hubs = this.buildCoreHubNodes(now);
    let added = false;
    for (const h of hubs) {
      if (!this.get(h.node_id)) {
        this.saveNode(h);
        added = true;
      }
    }
    if (added) {
      this.ensureHubConnections();
    }
  }

  private getCoreConnectionPairs(): Array<[string, string, string]> {
    return [
      ['agent-planning-001', 'agent-research-001', 'task_decomposition'],
      ['agent-planning-001', 'compute-pool-001', 'schedule_execution'],
      ['agent-planning-001', 'agent-meta-001', 'missing_profession_discovery'],
      ['agent-meta-001', 'agent-planning-001', 'workflow_optimization'],
      ['compute-pool-001', 'model-a', 'dispatch_model'],
      ['compute-pool-001', 'model-b', 'dispatch_model'],
      ['compute-pool-001', 'model-c', 'dispatch_model'],
      ['model-a', 'research-node-001', 'submit_findings'],
      ['model-b', 'research-node-001', 'submit_findings'],
      ['model-c', 'research-node-001', 'submit_findings'],
      ['agent-research-001', 'research-node-001', 'synthesize_research'],
      ['agent-research-001', 'agent-innovation-001', 'explore_innovations'],
      ['agent-innovation-001', 'tool-simulation-001', 'validate_what_if_scenarios'],
      ['tool-simulation-001', 'verification-audit-001', 'stress_test_audit'],
      ['research-node-001', 'verification-001', 'verify_claims'],
      ['verification-audit-001', 'verification-001', 'audit_gate'],
      ['verification-001', 'human-expert-001', 'human_review_gate'],
      ['verification-001', 'knowledge-001', 'ingest_verified_knowledge'],
      ['knowledge-001', 'knowledge-graph-001', 'index_semantic_triples'],
      ['knowledge-graph-001', 'tool-docgen-001', 'compile_deliverables'],
      ['verification-001', 'tool-docgen-001', 'attach_verification_status'],
      ['tool-uicp-001', 'agent-planning-001', 'enforce_uicp_envelope'],
      ['tool-uicp-001', 'knowledge-001', 'reproducibility_record'],
      ['human-architect-001', 'human-expert-001', 'domain_signoff'],
      // 5 Major Departments <-> Core Nodes & UICP Governance
      ['tool-uicp-001', 'dept-research-innovation', 'uicp_governs_department'],
      ['tool-uicp-001', 'dept-concept-design', 'uicp_governs_department'],
      ['tool-uicp-001', 'dept-technical-engineering', 'uicp_governs_department'],
      ['tool-uicp-001', 'dept-testing-safety-quality', 'uicp_governs_department'],
      ['tool-uicp-001', 'dept-production-pm', 'uicp_governs_department'],
      ['agent-planning-001', 'dept-research-innovation', 'routes_to_department'],
      ['agent-planning-001', 'dept-concept-design', 'routes_to_department'],
      ['agent-planning-001', 'dept-technical-engineering', 'routes_to_department'],
      ['agent-planning-001', 'dept-testing-safety-quality', 'routes_to_department'],
      ['agent-planning-001', 'dept-production-pm', 'routes_to_department'],
      ['dept-research-innovation', 'model-a', 'governs_model'],
      ['dept-research-innovation', 'model-b', 'governs_model'],
      ['dept-research-innovation', 'model-c', 'governs_model'],
      ['dept-research-innovation', 'research-node-001', 'governs_research'],
      ['dept-research-innovation', 'knowledge-001', 'governs_knowledge'],
      ['dept-concept-design', 'human-architect-001', 'governs_design_review'],
      ['dept-technical-engineering', 'tool-uicp-001', 'governs_protocol'],
      ['dept-technical-engineering', 'tool-simulation-001', 'governs_simulation'],
      ['dept-testing-safety-quality', 'verification-001', 'governs_verification'],
      ['dept-testing-safety-quality', 'verification-audit-001', 'governs_audit'],
      ['dept-testing-safety-quality', 'human-expert-001', 'governs_human_gate'],
      ['dept-production-pm', 'compute-pool-001', 'governs_compute'],
      ['dept-production-pm', 'marketplace-hub-001', 'governs_marketplace'],
      ['dept-production-pm', 'tool-docgen-001', 'governs_delivery'],
      ['marketplace-hub-001', 'agent-planning-001', 'supplies_certified_agents'],
      // Convergence into Final Verified Outcome Hub
      ['verification-001', 'final-outcome-001', 'verified_synthesis'],
      ['human-expert-001', 'final-outcome-001', 'human_expert_signoff'],
      ['knowledge-graph-001', 'final-outcome-001', 'knowledge_grounding'],
      ['tool-docgen-001', 'final-outcome-001', 'final_deliverable_output'],
    ];
  }

  private ensureHubConnections() {
    this.connectMany(
      this.getCoreConnectionPairs().map(([source, target, relation]) => ({
        sourceNodeId: source,
        targetNodeId: target,
        relationType: relation,
      }))
    );
  }

  private seedDefaultConnections() {
    this.ensureHubConnections();
  }

  ensureFullMeshConnections(): { total_nodes: number; total_connections: number; newly_created: number } {
    const before = this.listConnections().length;
    this.ensureCoreHubNodes();
    this.ensureHubConnections();
    const after = this.listConnections().length;
    return {
      total_nodes: this.list().length,
      total_connections: after,
      newly_created: Math.max(0, after - before),
    };
  }

  connectMany(
    edges: Array<{
      sourceNodeId: string;
      targetNodeId: string;
      relationType?: string;
      permissions?: string[];
    }>
  ): number {
    const existingNodes = new Set(this.list().map((n) => n.node_id));
    const existingConns = this.listConnections();
    const existingKeys = new Set(
      existingConns.map((c) => `${c.source_node_id}|${c.target_node_id}|${c.relation_type}`)
    );

    let created = 0;
    const now = new Date().toISOString();
    for (const edge of edges) {
      const rel = edge.relationType || 'collaborates_with';
      if (!existingNodes.has(edge.sourceNodeId) || !existingNodes.has(edge.targetNodeId)) continue;
      const key = `${edge.sourceNodeId}|${edge.targetNodeId}|${rel}`;
      if (existingKeys.has(key)) continue;

      const conn: NodeConnection = {
        connection_id: secureId('conn'),
        source_node_id: edge.sourceNodeId,
        target_node_id: edge.targetNodeId,
        relation_type: rel,
        protocol: 'UICP/0.2',
        permissions: edge.permissions || ['execute', 'submit_result', 'read_evidence'],
        active: true,
        created_at: now,
      };
      this.saveConnection(conn);
      existingKeys.add(key);
      created += 1;
    }
    return created;
  }

  connect(
    sourceNodeId: string,
    targetNodeId: string,
    relationType: string = 'collaborates_with',
    permissions: string[] = ['execute', 'submit_result', 'read_evidence']
  ): NodeConnection | null {
    if (!this.get(sourceNodeId) || !this.get(targetNodeId)) {
      return null;
    }

    for (const c of this.listConnections()) {
      if (
        c.source_node_id === sourceNodeId &&
        c.target_node_id === targetNodeId &&
        c.relation_type === relationType
      ) {
        c.active = true;
        this.saveConnection(c);
        return c;
      }
    }

    const conn: NodeConnection = {
      connection_id: secureId('conn'),
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      relation_type: relationType,
      protocol: 'UICP/0.2',
      permissions,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.saveConnection(conn);
    getAuditLog().record(sourceNodeId, 'NODE_CONNECTED', targetNodeId, `Linked via ${relationType} (${conn.protocol})`);
    return conn;
  }

  disconnect(connectionId: string): boolean {
    const db = getDb();
    const row = db
      .prepare('SELECT data_json FROM connections WHERE connection_id = ?')
      .get(connectionId) as { data_json: string } | undefined;
    if (!row) return false;
    const existing = JSON.parse(row.data_json) as NodeConnection;
    const res = db.prepare('DELETE FROM connections WHERE connection_id = ?').run(connectionId);
    if (res.changes > 0) {
      getAuditLog().record(existing.source_node_id, 'NODE_DISCONNECTED', existing.target_node_id, `Removed link ${connectionId}`);
      return true;
    }
    return false;
  }

  listConnections(nodeId?: string): NodeConnection[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM connections')
      .all() as Array<{ data_json: string }>;
    const all = rows.map((r) => JSON.parse(r.data_json) as NodeConnection);
    if (nodeId) {
      return all.filter((c) => c.source_node_id === nodeId || c.target_node_id === nodeId);
    }
    return all;
  }

  ensureNode(data: Partial<NodeRecord> & { node_id: string; name: string; node_type: NodeType }): NodeRecord {
    const existing = this.get(data.node_id);
    if (existing) {
      return existing;
    }
    const now = new Date().toISOString();
    const record: NodeRecord = {
      node_id: data.node_id,
      name: data.name,
      node_type: data.node_type,
      version: data.version || '1.0.0',
      owner_id: data.owner_id || 'system',
      description: data.description || '',
      status: data.status || NodeStatus.ACTIVE,
      protocol_versions: data.protocol_versions || ['0.1', '0.2'],
      capabilities: data.capabilities || [],
      endpoints: data.endpoints || {},
      metadata: {
        trust_record: {
          identity_verified: true,
          security_reviewed: true,
          note: 'Operational trust signal only; never treated as proof of correctness',
        },
        ...(data.metadata || {}),
      },
      last_heartbeat: now,
      created_at: now,
      updated_at: now,
    };
    this.saveNode(record);
    return record;
  }

  register(data: Partial<NodeRecord> & { name: string; node_type: NodeType }, tenantId: string = 'default'): NodeRecord {
    const now = new Date().toISOString();
    const nodeId = data.node_id || secureId('iuin-node');
    const record: NodeRecord = {
      node_id: nodeId,
      name: data.name,
      node_type: data.node_type,
      version: data.version || '1.0.0',
      owner_id: data.owner_id || 'system',
      description: data.description || '',
      status: NodeStatus.ACTIVE,
      protocol_versions: data.protocol_versions || ['0.1', '0.2'],
      capabilities: data.capabilities || [],
      endpoints: data.endpoints || {},
      metadata: {
        trust_record: {
          identity_verified: true,
          security_reviewed: true,
          note: 'Operational trust signal only; never treated as proof of correctness',
        },
        tenant_id: tenantId,
        ...(data.metadata || {}),
      },
      last_heartbeat: now,
      created_at: now,
      updated_at: now,
    };
    this.saveNode(record, tenantId);
    getAuditLog().record(record.owner_id, 'NODE_REGISTERED', nodeId, `Registered ${record.node_type} node '${record.name}'`, 'public', tenantId);

    if (record.node_type === NodeType.DOMAIN) {
      this.connect('agent-planning-001', record.node_id, 'domain_handoff');
      this.connect(record.node_id, 'human-architect-001', 'domain_review');
    }

    return record;
  }

  get(nodeId: string, tenantId?: string): NodeRecord | undefined {
    const row = tenantId
      ? (getDb()
          .prepare("SELECT data_json FROM nodes WHERE node_id = ? AND (tenant_id = ? OR tenant_id = 'default')")
          .get(nodeId, tenantId) as { data_json: string } | undefined)
      : (getDb()
          .prepare('SELECT data_json FROM nodes WHERE node_id = ?')
          .get(nodeId) as { data_json: string } | undefined);
    return row ? (JSON.parse(row.data_json) as NodeRecord) : undefined;
  }

  async getAsync(nodeId: string, tenantId?: string): Promise<NodeRecord | undefined> {
    return nodeRepository.getAsync(nodeId, tenantId);
  }

  list(filters?: {
    node_type?: NodeType;
    status?: NodeStatus;
    capability?: string;
    domain?: string;
    protocol_version?: string;
    tenant_id?: string;
  }): NodeRecord[] {
    const rows = filters?.tenant_id
      ? (getDb()
          .prepare("SELECT data_json FROM nodes WHERE tenant_id = ? OR tenant_id = 'default'")
          .all(filters.tenant_id) as Array<{ data_json: string }>)
      : (getDb().prepare('SELECT data_json FROM nodes').all() as Array<{ data_json: string }>);
    let result = rows.map((r) => JSON.parse(r.data_json) as NodeRecord);
    if (filters?.node_type) {
      result = result.filter((n) => n.node_type === filters.node_type);
    }
    if (filters?.status) {
      result = result.filter((n) => n.status === filters.status);
    }
    if (filters?.capability) {
      result = result.filter((n) => n.capabilities.includes(filters.capability!));
    }
    if (filters?.domain) {
      const domLower = filters.domain.toLowerCase();
      result = result.filter(
        (n) =>
          String(n.metadata?.key || '').toLowerCase() === domLower ||
          String(n.metadata?.department || '').toLowerCase().includes(domLower) ||
          n.capabilities.some((c) => c.toLowerCase().includes(domLower))
      );
    }
    if (filters?.protocol_version) {
      result = result.filter((n) => (n.protocol_versions || []).includes(filters.protocol_version!));
    }
    return result;
  }

  async listAsync(filters?: {
    node_type?: NodeType;
    status?: NodeStatus;
    capability?: string;
    domain?: string;
    protocol_version?: string;
    tenant_id?: string;
  }): Promise<NodeRecord[]> {
    return nodeRepository.listAsync(filters);
  }

  heartbeat(nodeId: string, tenantId?: string): NodeRecord | null {
    const node = this.get(nodeId, tenantId);
    if (!node) return null;
    const now = new Date().toISOString();
    node.last_heartbeat = now;
    node.updated_at = now;
    if (node.status === NodeStatus.OFFLINE || node.status === NodeStatus.DEGRADED) {
      node.status = NodeStatus.ACTIVE;
    }
    this.saveNode(node, (node.metadata?.tenant_id as string) || tenantId || 'default');
    return node;
  }

  updateStatus(nodeId: string, status: NodeStatus, actorId: string = 'system', tenantId?: string): NodeRecord | null {
    const node = this.get(nodeId, tenantId);
    if (!node) return null;
    const nodeTenant = (node.metadata?.tenant_id as string) || 'default';
    if (tenantId && nodeTenant !== 'default' && nodeTenant !== tenantId) return null;
    const prev = node.status;
    node.status = status;
    node.updated_at = new Date().toISOString();
    this.saveNode(node, nodeTenant);
    getAuditLog().record(actorId, 'NODE_STATUS_UPDATED', nodeId, `Status changed from ${prev} to ${status}`, 'public', nodeTenant);
    return node;
  }

  remove(nodeId: string, actorId: string = 'system', tenantId?: string): boolean {
    const node = this.get(nodeId, tenantId);
    if (!node) return false;
    const nodeTenant = (node.metadata?.tenant_id as string) || 'default';
    if (tenantId && nodeTenant !== 'default' && nodeTenant !== tenantId) return false;
    const db = getDb();
    for (const c of this.listConnections(nodeId)) {
      db.prepare('DELETE FROM connections WHERE connection_id = ?').run(c.connection_id);
      if (isPostgresActive()) {
        getPostgresAdapter().deleteConnection(c.connection_id).catch(() => {});
      }
    }
    db.prepare('DELETE FROM nodes WHERE node_id = ?').run(nodeId);
    if (isPostgresActive()) {
      getPostgresAdapter().deleteNode(nodeId).catch(() => {});
    }
    getAuditLog().record(actorId, 'NODE_REMOVED', nodeId, `Removed node '${node.name}'`, 'public', nodeTenant);
    return true;
  }

  findByCapability(capability: string, onlyActive: boolean = true): NodeRecord[] {
    const nodes = this.list({ capability });
    if (onlyActive) {
      return nodes.filter((n) => n.status === NodeStatus.ACTIVE);
    }
    return nodes;
  }

  getGraphSnapshot(tenantId?: string) {
    return {
      nodes: this.list(tenantId ? { tenant_id: tenantId } : undefined),
      connections: this.listConnections(),
      departments: FIVE_DEPARTMENTS,
    };
  }
}

export interface ExtendedCapability extends Capability {
  input_schema?: Record<string, any>;
  output_schema?: Record<string, any>;
  security_permissions?: string[];
  health_status?: 'healthy' | 'degraded';
}

export class CapabilityRegistry {
  private capabilities = new Map<string, ExtendedCapability>();

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults() {
    const seeds: ExtendedCapability[] = [
      {
        capability_id: 'cap-research-001',
        name: 'scientific_research',
        version: '1.1',
        description: 'Scientific literature analysis and research synthesis',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['literature_review', 'source_analysis', 'evidence_extraction'],
        resource_requirements: { memory: '1GB' },
        security_permissions: ['read_knowledge', 'submit_claim'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-analysis-001',
        name: 'logical_analysis',
        version: '1.1',
        description: 'Logical and structured analysis of problems',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['decompose', 'compare', 'evaluate'],
        resource_requirements: { cpu: '1 core' },
        security_permissions: ['execute'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-summarization-001',
        name: 'summarization',
        version: '1.0',
        description: 'Concise summarization of complex material',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown', 'docx', 'pdf'],
        supported_operations: ['summarize', 'extract_key_points'],
        resource_requirements: {},
        security_permissions: ['read_result'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-verification-001',
        name: 'verification',
        version: '1.1',
        description: 'Semantic claim alignment, contradiction detection, and evidence verification',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['claim_extraction', 'contradiction_check', 'source_check', 'human_signoff'],
        resource_requirements: {},
        security_permissions: ['verify_claim', 'read_evidence'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-human-review-001',
        name: 'human_review',
        version: '1.0',
        description: 'Human expert verification, governance, and safety approval',
        input_formats: ['json', 'markdown'],
        output_formats: ['json'],
        supported_operations: ['approve_claim', 'contradict_claim', 'attach_evidence', 'approve_workflow_gate'],
        resource_requirements: {},
        security_permissions: ['reviewer', 'admin'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-agent-research-001',
        name: 'research_agent',
        version: '1.1',
        description: 'Specialized research agent behaviour',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['research', 'collect_evidence', 'rag_query'],
        resource_requirements: {},
        security_permissions: ['execute', 'read_knowledge'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-agent-planning-001',
        name: 'planning_agent',
        version: '1.1',
        description: 'Task decomposition and DAG workflow planning agent',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['decompose_task', 'plan_workflow', 'delegate_agent'],
        resource_requirements: {},
        security_permissions: ['execute', 'delegate'],
        health_status: 'healthy',
      },
      {
        capability_id: 'cap-knowledge-001',
        name: 'knowledge_ingest',
        version: '1.1',
        description: 'Ingest, chunk, vector-index, and retrieve knowledge records',
        input_formats: ['text', 'json', 'url'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['ingest', 'vector_index', 'semantic_retrieve'],
        resource_requirements: { storage: 'sqlite-wal' },
        security_permissions: ['write_knowledge', 'read_knowledge'],
        health_status: 'healthy',
      },
    ];

    for (const c of seeds) {
      this.capabilities.set(c.capability_id, c);
      this.capabilities.set(c.name, c);
    }
  }

  list(): ExtendedCapability[] {
    const seen = new Set<string>();
    const result: ExtendedCapability[] = [];
    for (const c of this.capabilities.values()) {
      if (!seen.has(c.capability_id)) {
        seen.add(c.capability_id);
        result.push(c);
      }
    }
    return result;
  }

  get(key: string): ExtendedCapability | undefined {
    return this.capabilities.get(key);
  }

  register(cap: Partial<ExtendedCapability> & { name: string }): ExtendedCapability {
    const cid = cap.capability_id || secureId('cap');
    const record: ExtendedCapability = {
      capability_id: cid,
      name: cap.name,
      version: cap.version || '1.0',
      description: cap.description || '',
      input_formats: cap.input_formats || ['text', 'json'],
      output_formats: cap.output_formats || ['json', 'markdown'],
      supported_operations: cap.supported_operations || [],
      resource_requirements: cap.resource_requirements || {},
      input_schema: cap.input_schema,
      output_schema: cap.output_schema,
      security_permissions: cap.security_permissions || ['execute'],
      health_status: cap.health_status || 'healthy',
    };
    this.capabilities.set(cid, record);
    this.capabilities.set(cap.name, record);
    return record;
  }
}

let nodeRegistryInstance: NodeRegistry | null = null;
let capabilityRegistryInstance: CapabilityRegistry | null = null;

export function getNodeRegistry(): NodeRegistry {
  if (!nodeRegistryInstance) {
    nodeRegistryInstance = new NodeRegistry();
  }
  return nodeRegistryInstance;
}

export function getCapabilityRegistry(): CapabilityRegistry {
  if (!capabilityRegistryInstance) {
    capabilityRegistryInstance = new CapabilityRegistry();
  }
  return capabilityRegistryInstance;
}

export function resetRegistriesForTests(): void {
  nodeRegistryInstance = null;
  capabilityRegistryInstance = null;
  auditLogInstance = null;
}
