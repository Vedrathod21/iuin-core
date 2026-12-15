import {
  NodeRecord,
  NodeStatus,
  NodeType,
  Capability,
  NodeConnection,
  DepartmentInfo,
} from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 10)}`;
}

export const FIVE_DEPARTMENTS: DepartmentInfo[] = [
  {
    department_id: 'dept-research-innovation',
    name: 'Research & Innovation Department',
    focus: 'Multi-model synthesis, scientific literature review, and experimental frontiers',
    lead_node_types: [NodeType.RESEARCH, NodeType.AI_MODEL, NodeType.KNOWLEDGE],
  },
  {
    department_id: 'dept-concept-design',
    name: 'Concept & Creative Design Department',
    focus: 'Spatial aesthetics, Interior Design, Cafe Design, and human-centered concepts',
    lead_node_types: [NodeType.DOMAIN, NodeType.HUMAN],
  },
  {
    department_id: 'dept-technical-engineering',
    name: 'Technical Engineering Department',
    focus: 'Logic Design, hardware/software architecture, UICP protocol, and compute scaling',
    lead_node_types: [NodeType.DOMAIN, NodeType.TOOL, NodeType.COMPUTE],
  },
  {
    department_id: 'dept-testing-safety-quality',
    name: 'Testing, Safety & Quality Department',
    focus: 'Cross-model comparison, evidence verification, human expert sign-off, and reproducibility',
    lead_node_types: [NodeType.VERIFICATION, NodeType.HUMAN],
  },
  {
    department_id: 'dept-production-pm',
    name: 'Production & Project Management Department',
    focus: 'Task decomposition, capability routing, distributed scheduling, and marketplace governance',
    lead_node_types: [NodeType.AI_AGENT, NodeType.COMPUTE],
  },
];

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
    ];

    for (const node of defaults) {
      this.nodes.set(node.node_id, node);
    }
  }

  private seedDefaultConnections() {
    const pairs: Array<[string, string, string]> = [
      ['agent-planning-001', 'agent-research-001', 'task_decomposition'],
      ['agent-planning-001', 'compute-pool-001', 'schedule_execution'],
      ['compute-pool-001', 'model-a', 'dispatch_model'],
      ['compute-pool-001', 'model-b', 'dispatch_model'],
      ['compute-pool-001', 'model-c', 'dispatch_model'],
      ['model-a', 'research-node-001', 'submit_findings'],
      ['model-b', 'research-node-001', 'submit_findings'],
      ['model-c', 'research-node-001', 'submit_findings'],
      ['agent-research-001', 'research-node-001', 'synthesize_research'],
      ['research-node-001', 'verification-001', 'verify_claims'],
      ['verification-001', 'human-expert-001', 'human_review_gate'],
      ['verification-001', 'knowledge-001', 'ingest_verified_knowledge'],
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
    return conn;
  }

  disconnect(connectionId: string): boolean {
    return this.connections.delete(connectionId);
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
