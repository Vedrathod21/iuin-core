import {
  NodeRecord,
  NodeStatus,
  NodeType,
  Capability,
  NodeConnection,
  DepartmentInfo,
  AuditEvent,
} from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 10)}`;
}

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

export class AuditLog {
  private events: AuditEvent[] = [];

  record(
    actorNodeId: string,
    action: string,
    targetId: string,
    detail: string,
    classification: string = 'public'
  ): AuditEvent {
    const evt: AuditEvent = {
      event_id: generateId('audit'),
      actor_node_id: actorNodeId,
      action,
      target_id: targetId,
      detail,
      classification,
      timestamp: new Date().toISOString(),
    };
    this.events.push(evt);
    if (this.events.length > 500) {
      this.events.shift();
    }
    return evt;
  }

  list(limit: number = 100): AuditEvent[] {
    return this.events.slice(-limit).reverse();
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
  private nodes = new Map<string, NodeRecord>();
  private connections = new Map<string, NodeConnection>();

  constructor() {
    this.seedDefaultNodes();
    this.seedDefaultConnections();
  }

  private seedDefaultNodes() {
    const now = new Date().toISOString();
    const defaults: NodeRecord[] = [
      // 1. AI Model Nodes (3 independent open-source model families)
      {
        node_id: 'model-a',
        name: 'Research Model Node A (Llama 3.2)',
        node_type: NodeType.AI_MODEL,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Primary open-source research intelligence node (llama family)',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
        capabilities: ['scientific_research', 'logical_analysis', 'summarization'],
        endpoints: { health: '/health', tasks: '/v1/tasks' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 2. AI Agent Nodes
      {
        node_id: 'agent-planning-001',
        name: 'Planning & Decomposition Agent',
        node_type: NodeType.AI_AGENT,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Task decomposition, dependency graph & workflow routing agent',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
        capabilities: ['research_agent', 'scientific_research'],
        endpoints: { research: '/v1/agents/research' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 3. Human Expert Nodes
      {
        node_id: 'human-expert-001',
        name: 'Lead Systems Verification Expert',
        node_type: NodeType.HUMAN,
        version: '1.0.0',
        owner_id: 'human-council',
        description: 'Human-in-the-loop safety, claim sign-off, and architectural reviewer',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
        capabilities: ['human_review', 'interior_design', 'cafe_design', 'logic_design'],
        endpoints: { review: '/v1/domains' },
        metadata: { department: 'Concept & Creative Design Department', role: 'Domain Lead' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 4. Research Node
      {
        node_id: 'research-node-001',
        name: 'Cross-Model Comparison Engine',
        node_type: NodeType.RESEARCH,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Identifies agreements, unique insights, and contradictions across model nodes',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
        capabilities: ['cross_model_comparison', 'scientific_research'],
        endpoints: {},
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 5. Tool Node
      {
        node_id: 'tool-uicp-001',
        name: 'UICP Protocol & Audit Tool',
        node_type: NodeType.TOOL,
        version: '0.1.0',
        owner_id: 'system',
        description: 'Envelope validator, task handoff formatter, and reproducibility hash generator',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
        capabilities: ['uicp_validation', 'reproducibility_logging'],
        endpoints: { validate: '/v1/uicp/validate' },
        metadata: { department: 'Technical Engineering Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 6. Computing Node
      {
        node_id: 'compute-pool-001',
        name: 'Distributed Compute Scheduler',
        node_type: NodeType.COMPUTE,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Allocates CPU/GPU workers with automatic retry & failure recovery',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
        capabilities: ['distributed_scheduling', 'gpu_compute'],
        endpoints: { workers: '/v1/workers' },
        metadata: { department: 'Production & Project Management Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 7. Knowledge Node
      {
        node_id: 'knowledge-001',
        name: 'Shared Knowledge & Evidence Graph',
        node_type: NodeType.KNOWLEDGE,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Shared institutional memory storing claims, citations, and provenance',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
        capabilities: ['knowledge_ingest', 'evidence_tracking'],
        endpoints: { knowledge: '/v1/knowledge' },
        metadata: { department: 'Research & Innovation Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 8. Verification Node
      {
        node_id: 'verification-001',
        name: 'Evidence & Claim Verification Engine',
        node_type: NodeType.VERIFICATION,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Tracks verification status and coordinates human expert sign-off',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
        capabilities: ['verification', 'evidence_tracking'],
        endpoints: { verify: '/v1/knowledge' },
        metadata: { department: 'Testing, Safety & Quality Department' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
      // 9. UAMIE v1.0 Engine Nodes (Innovation, Simulation, Audit, Meta-Intelligence, Knowledge Graph, DocGen)
      {
        node_id: 'agent-innovation-001',
        name: 'UAMIE Innovation Lab Node',
        node_type: NodeType.AI_AGENT,
        version: '1.0.0',
        owner_id: 'system',
        description: 'Generates unconventional architectures, emerging tech synthesis, and proven vs experimental proposals',
        status: NodeStatus.ACTIVE,
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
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
        protocol_versions: ['0.1'],
        capabilities: ['knowledge_graph', 'knowledge_ingest'],
        endpoints: { knowledge: '/v1/knowledge' },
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
        protocol_versions: ['0.1'],
        capabilities: ['document_export', 'summarization'],
        endpoints: { export_docx: '/v1/tasks/{task_id}/export/docx', export_pdf: '/v1/tasks/{task_id}/export/pdf' },
        metadata: { department: 'Production & Project Management Department', engine: 'IUIN UAMIE v1.0' },
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      },
    ];

    for (const node of defaults) {
      this.nodes.set(node.node_id, node);
    }
  }

  private seedDefaultConnections() {
    const pairs: Array<[string, string, string]> = [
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
    ];

    for (const [src, tgt, rel] of pairs) {
      this.connect(src, tgt, rel);
    }
  }

  connect(
    sourceNodeId: string,
    targetNodeId: string,
    relationType: string = 'collaborates_with',
    permissions: string[] = ['execute', 'submit_result', 'read_evidence']
  ): NodeConnection | null {
    if (!this.nodes.has(sourceNodeId) || !this.nodes.has(targetNodeId)) {
      return null;
    }
    // Check if connection already exists
    for (const c of this.connections.values()) {
      if (
        c.source_node_id === sourceNodeId &&
        c.target_node_id === targetNodeId &&
        c.relation_type === relationType
      ) {
        c.active = true;
        return c;
      }
    }

    const conn: NodeConnection = {
      connection_id: generateId('conn'),
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      relation_type: relationType,
      protocol: 'UICP/0.1',
      permissions,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.connections.set(conn.connection_id, conn);
    getAuditLog().record(sourceNodeId, 'NODE_CONNECTED', targetNodeId, `Linked via ${relationType} (${conn.protocol})`);
    return conn;
  }

  disconnect(connectionId: string): boolean {
    const existing = this.connections.get(connectionId);
    const removed = this.connections.delete(connectionId);
    if (removed && existing) {
      getAuditLog().record(existing.source_node_id, 'NODE_DISCONNECTED', existing.target_node_id, `Removed link ${connectionId}`);
    }
    return removed;
  }

  listConnections(nodeId?: string): NodeConnection[] {
    const all = Array.from(this.connections.values());
    if (nodeId) {
      return all.filter((c) => c.source_node_id === nodeId || c.target_node_id === nodeId);
    }
    return all;
  }

  register(data: Partial<NodeRecord> & { name: string; node_type: NodeType }): NodeRecord {
    const now = new Date().toISOString();
    const nodeId = data.node_id || generateId('iuin-node');
    const record: NodeRecord = {
      node_id: nodeId,
      name: data.name,
      node_type: data.node_type,
      version: data.version || '1.0.0',
      owner_id: data.owner_id || 'system',
      description: data.description || '',
      status: NodeStatus.ACTIVE,
      protocol_versions: data.protocol_versions || ['0.1'],
      capabilities: data.capabilities || [],
      endpoints: data.endpoints || {},
      metadata: data.metadata || {},
      last_heartbeat: now,
      created_at: now,
      updated_at: now,
    };
    this.nodes.set(nodeId, record);
    getAuditLog().record(record.owner_id, 'NODE_REGISTERED', nodeId, `Registered ${record.node_type} node '${record.name}'`);

    // Auto-connect domain nodes to human-architect-001 & research-node-001
    if (record.node_type === NodeType.DOMAIN) {
      this.connect('agent-planning-001', record.node_id, 'domain_handoff');
      this.connect(record.node_id, 'human-architect-001', 'domain_review');
    }

    return record;
  }

  get(nodeId: string): NodeRecord | undefined {
    return this.nodes.get(nodeId);
  }

  list(filters?: {
    node_type?: NodeType;
    status?: NodeStatus;
    capability?: string;
  }): NodeRecord[] {
    let result = Array.from(this.nodes.values());
    if (filters?.node_type) {
      result = result.filter((n) => n.node_type === filters.node_type);
    }
    if (filters?.status) {
      result = result.filter((n) => n.status === filters.status);
    }
    if (filters?.capability) {
      result = result.filter((n) => n.capabilities.includes(filters.capability!));
    }
    return result;
  }

  heartbeat(nodeId: string): NodeRecord | null {
    const node = this.nodes.get(nodeId);
    if (!node) return null;
    const now = new Date().toISOString();
    node.last_heartbeat = now;
    node.updated_at = now;
    if (node.status === NodeStatus.OFFLINE || node.status === NodeStatus.DEGRADED) {
      node.status = NodeStatus.ACTIVE;
    }
    return node;
  }

  updateStatus(nodeId: string, status: NodeStatus, actorId: string = 'system'): NodeRecord | null {
    const node = this.nodes.get(nodeId);
    if (!node) return null;
    const prev = node.status;
    node.status = status;
    node.updated_at = new Date().toISOString();
    getAuditLog().record(actorId, 'NODE_STATUS_UPDATED', nodeId, `Status changed from ${prev} to ${status}`);
    return node;
  }

  remove(nodeId: string, actorId: string = 'system'): boolean {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    node.status = NodeStatus.DELETED;
    node.updated_at = new Date().toISOString();
    for (const [cid, conn] of this.connections.entries()) {
      if (conn.source_node_id === nodeId || conn.target_node_id === nodeId) {
        this.connections.delete(cid);
      }
    }
    this.nodes.delete(nodeId);
    getAuditLog().record(actorId, 'NODE_REMOVED', nodeId, `Removed node '${node.name}'`);
    return true;
  }

  findByCapability(capability: string, onlyActive: boolean = true): NodeRecord[] {
    const nodes = this.list({ capability });
    if (onlyActive) {
      return nodes.filter((n) => n.status === NodeStatus.ACTIVE);
    }
    return nodes;
  }

  getGraphSnapshot() {
    return {
      nodes: this.list(),
      connections: this.listConnections(),
      departments: FIVE_DEPARTMENTS,
    };
  }
}

export class CapabilityRegistry {
  private capabilities = new Map<string, Capability>();

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults() {
    const seeds: Capability[] = [
      {
        capability_id: 'cap-research-001',
        name: 'scientific_research',
        version: '1.0',
        description: 'Scientific literature analysis and research synthesis',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['literature_review', 'source_analysis', 'evidence_extraction'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-analysis-001',
        name: 'logical_analysis',
        version: '1.0',
        description: 'Logical and structured analysis of problems',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['decompose', 'compare', 'evaluate'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-summarization-001',
        name: 'summarization',
        version: '1.0',
        description: 'Concise summarization of complex material',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['summarize', 'extract_key_points'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-verification-001',
        name: 'verification',
        version: '1.0',
        description: 'Claim and evidence verification support',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['claim_extraction', 'source_check', 'human_signoff'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-human-review-001',
        name: 'human_review',
        version: '1.0',
        description: 'Human expert verification, governance, and safety approval',
        input_formats: ['json', 'markdown'],
        output_formats: ['json'],
        supported_operations: ['approve_claim', 'contradict_claim', 'attach_evidence'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-agent-research-001',
        name: 'research_agent',
        version: '1.0',
        description: 'Specialized research agent behaviour',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['research', 'collect_evidence'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-agent-planning-001',
        name: 'planning_agent',
        version: '1.0',
        description: 'Task decomposition and planning agent',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['decompose_task', 'plan_workflow'],
        resource_requirements: {},
      },
      {
        capability_id: 'cap-knowledge-001',
        name: 'knowledge_ingest',
        version: '1.0',
        description: 'Ingest and index knowledge records with evidence tracking',
        input_formats: ['text', 'json'],
        output_formats: ['json', 'markdown'],
        supported_operations: ['ingest', 'index', 'retrieve'],
        resource_requirements: {},
      },
    ];

    for (const c of seeds) {
      this.capabilities.set(c.capability_id, c);
      this.capabilities.set(c.name, c);
    }
  }

  list(): Capability[] {
    const seen = new Set<string>();
    const result: Capability[] = [];
    for (const c of this.capabilities.values()) {
      if (!seen.has(c.capability_id)) {
        seen.add(c.capability_id);
        result.push(c);
      }
    }
    return result;
  }

  get(key: string): Capability | undefined {
    return this.capabilities.get(key);
  }

  register(cap: Partial<Capability> & { name: string }): Capability {
    const cid = cap.capability_id || generateId('cap');
    const record: Capability = {
      capability_id: cid,
      name: cap.name,
      version: cap.version || '1.0',
      description: cap.description || '',
      input_formats: cap.input_formats || ['text', 'json'],
      output_formats: cap.output_formats || ['json', 'markdown'],
      supported_operations: cap.supported_operations || [],
      resource_requirements: cap.resource_requirements || {},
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
