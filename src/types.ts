export enum TaskStatus {
  PENDING = "pending",
  RUNNING = "running",
  COMPLETED = "completed",
  FAILED = "failed",
  PARTIAL = "partial",
  CANCELLED = "cancelled",
}

export enum NodeStatus {
  CREATED = "created",
  PENDING = "pending",
  VERIFIED = "verified",
  ACTIVE = "active",
  BUSY = "busy",
  DEGRADED = "degraded",
  SUSPENDED = "suspended",
  OFFLINE = "offline",
  REVOKED = "revoked",
  DELETED = "deleted",
}

export enum NodeType {
  AI_MODEL = "ai_model",
  AI_AGENT = "ai_agent",
  HUMAN = "human",
  RESEARCH = "research",
  TOOL = "tool",
  COMPUTE = "compute",
  DOMAIN = "domain",
  KNOWLEDGE = "knowledge",
  VERIFICATION = "verification",
}

export enum MessageType {
  NODE_REGISTER = "NODE_REGISTER",
  NODE_UPDATE = "NODE_UPDATE",
  NODE_HEARTBEAT = "NODE_HEARTBEAT",
  CAPABILITY_ADVERTISEMENT = "CAPABILITY_ADVERTISEMENT",
  TASK_REQUEST = "TASK_REQUEST",
  TASK_ACCEPTED = "TASK_ACCEPTED",
  TASK_REJECTED = "TASK_REJECTED",
  TASK_STARTED = "TASK_STARTED",
  TASK_PROGRESS = "TASK_PROGRESS",
  TASK_COMPLETED = "TASK_COMPLETED",
  TASK_FAILED = "TASK_FAILED",
  TASK_CANCELLED = "TASK_CANCELLED",
  RESULT_SUBMITTED = "RESULT_SUBMITTED",
  EVIDENCE_SUBMITTED = "EVIDENCE_SUBMITTED",
  VERIFICATION_REQUEST = "VERIFICATION_REQUEST",
  VERIFICATION_RESULT = "VERIFICATION_RESULT",
  HUMAN_REVIEW_REQUEST = "HUMAN_REVIEW_REQUEST",
  HUMAN_REVIEW_RESULT = "HUMAN_REVIEW_RESULT",
  NODE_DISCONNECTED = "NODE_DISCONNECTED",
}

export enum VerificationStatus {
  UNVERIFIED = "UNVERIFIED",
  PENDING = "PENDING",
  SUPPORTED = "SUPPORTED",
  PARTIALLY_SUPPORTED = "PARTIALLY_SUPPORTED",
  CONTRADICTED = "CONTRADICTED",
  INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE",
  HUMAN_REVIEWED = "HUMAN_REVIEWED",
}

export enum WorkerStatus {
  IDLE = "idle",
  BUSY = "busy",
  OFFLINE = "offline",
  DRAINING = "draining",
}

export enum ListingType {
  AGENT = "agent",
  NODE = "node",
  DOMAIN = "domain",
  TOOL = "tool",
}

export enum ListingStatus {
  DRAFT = "draft",
  PUBLISHED = "published",
  SUSPENDED = "suspended",
  ARCHIVED = "archived",
}

export interface NodeConnection {
  connection_id: string;
  source_node_id: string;
  target_node_id: string;
  relation_type: string;
  protocol: string;
  permissions: string[];
  active: boolean;
  created_at: string;
}

export interface DepartmentInfo {
  department_id: string;
  name: string;
  leadership?: string;
  focus: string;
  responsibilities?: string[];
  lead_node_types: NodeType[];
}

export interface ModelResult {
  node_id: string;
  model_name: string;
  status: string;
  findings: string[];
  risks: string[];
  recommendations: string[];
  limitations: string[];
  raw_text?: string | null;
  latency_ms?: number | null;
  prompt_tokens?: number;
  completion_tokens?: number;
  estimated_cost_usd?: number;
  error?: string | null;
}

export interface ComparisonSummary {
  common_findings: string[];
  unique_findings: Record<string, string[]>;
  conflicts: string[];
  agreement_score: number;
  notes: string[];
}

export interface VerificationNote {
  claim: string;
  status: string;
  method: string;
  note: string;
}

export interface SubtaskInfo {
  subtask_id: string;
  title: string;
  description: string;
  required_capability: string;
  depends_on: string[];
  priority: string;
}

export interface AgentPlanSummary {
  plan_id: string;
  strategy: string;
  subtask_count: number;
  subtasks: SubtaskInfo[];
  notes: string[];
}

export interface KnowledgeIngestSummary {
  record_id: string;
  claims_count: number;
  evidence_stubs: number;
  verification_status: string;
}

export interface DecisionLogEntry {
  step: number;
  actor_node_id: string;
  action: string;
  detail: string;
  timestamp: string;
}

export interface ReproducibilityRecord {
  record_id: string;
  task_id: string;
  input_hash: string;
  participating_nodes: string[];
  connections_traversed: string[];
  model_versions: Record<string, string>;
  mock_mode: boolean;
  created_at: string;
}

export interface DomainResult {
  domain_id: string;
  domain_name: string;
  status: string;
  output: Record<string, any>;
  recommendations: string[];
  cross_domain_requests: Array<{ target_domain: string; reason: string }>;
  notes: string[];
  error?: string | null;
}

export interface CentralOfficeAssignment {
  office_role: string;
  assigned_to: string;
  coordination_scope: string;
}

export interface ProfessionProfile {
  profession: string;
  node_id: string;
  department: string;
  primary_specialization: string;
  secondary_capabilities: string[];
  technical_responsibilities: string[];
  tools_and_technologies: string[];
  collaboration_connections: string[];
  deliverables: string[];
  quality_criteria: string[];
}

export interface MissingProfessionItem {
  role: string;
  priority: 'Essential' | 'Important' | 'Optional' | 'Future Enhancement';
  department: string;
  reason: string;
  handling: 'Simulated perspective only — requires human professional review';
}

export interface WBSWorkPackage {
  task_id: string;
  task_name: string;
  assigned_profession: string;
  department: string;
  parallel_track: string;
  objective: string;
  required_inputs: string[];
  dependencies: string[];
  execution_method: string;
  expected_output: string;
  verification_method: string;
  completion_criteria: string;
}

export interface ParallelTrack {
  track_id: string;
  name: string;
  professions: string[];
  subtask_ids: string[];
  can_run_in_parallel: boolean;
}

export interface InnovationProposal {
  innovation_name: string;
  problem_addressed: string;
  concept: string;
  working_principle: string;
  required_technologies: string[];
  implementation_method: string;
  expected_benefits: string[];
  limitations: string[];
  feasibility: 'Proven' | 'Experimental';
  validation_requirements: string;
}

export interface SimulationScenario {
  scenario_id: string;
  condition_type: string;
  conditions: string;
  assumptions: string[];
  expected_behavior: string;
  potential_failure: string;
  impact: 'High' | 'Medium' | 'Low';
  mitigation: string;
  validation_method: string;
  simulation_basis: string;
}

export interface ScenarioOption {
  tier: 'A - Basic' | 'B - Optimized' | 'C - Advanced' | 'D - Future-Ready';
  title: string;
  summary: string;
  feasibility_score: number;
  performance_score: number;
  cost_efficiency_score: number;
  energy_efficiency_score: number;
  complexity: 'Low' | 'Medium' | 'High' | 'Very High';
  risks: string[];
  scalability: string;
}

export interface KnowledgeGraphTriple {
  source: string;
  source_type: string;
  relation: string;
  target: string;
  target_type: string;
}

export interface AuditFinding {
  perspective: string;
  finding: string;
  severity: 'High' | 'Medium' | 'Low';
  evidence: string;
  technical_implications: string;
  recommended_correction: string;
  verification_status: string;
}

export interface MetaReviewSummary {
  workflow_efficiency: string;
  missing_capabilities_detected: string[];
  parallelization_opportunities: string[];
  output_compatibility: string;
  justified_improvements: string[];
}

export interface DecisionEvidenceItem {
  decision_id: string;
  description: string;
  alternatives_considered: string[];
  selected_option: string;
  selection_criteria: string;
  evidence_classification:
    | 'Established Fact'
    | 'Source-Supported'
    | 'Engineering Calculation'
    | 'Estimate'
    | 'Assumption'
    | 'Hypothesis'
    | 'Unverified Suggestion';
  supporting_evidence: string;
  assumptions: string[];
  risks: string[];
  responsible_role: string;
  review_status: string;
}

export interface DeliverableGateItem {
  deliverable: string;
  status: 'COMPLETED' | 'PARTIALLY COMPLETED' | 'PROPOSED' | 'REQUIRES VALIDATION' | 'BLOCKED';
  owner_role: string;
  notes: string;
}

export interface UAMIEAnalysis {
  engine_version: string;
  ai_powered: boolean;
  execution_label: string;
  methodologies_selected: Array<{ name: string; rationale: string }>;
  central_intelligence_office: CentralOfficeAssignment[];
  professional_team: ProfessionProfile[];
  missing_professions: MissingProfessionItem[];
  parallel_tracks: ParallelTrack[];
  wbs_tasks: WBSWorkPackage[];
  tech_and_energy_intelligence: {
    technology_integrations: string[];
    energy_and_efficiency: string[];
    sustainability_opportunities: string[];
  };
  innovation_lab: InnovationProposal[];
  simulation_lab: SimulationScenario[];
  scenarios: ScenarioOption[];
  knowledge_graph: KnowledgeGraphTriple[];
  audit_report: AuditFinding[];
  meta_review: MetaReviewSummary;
  decision_evidence_matrix: DecisionEvidenceItem[];
  quality_control_gate: DeliverableGateItem[];
  feature_intelligence?: {
    existing_features: string[];
    missing_features: string[];
    weak_or_redundant_features: string[];
    advanced_opportunities: string[];
  };
  response_summary?: {
    departments_activated: string[];
    key_developments: string[];
    visualization_summary: string[];
    next_development_opportunity: string;
  };
}

export interface FinalOutcomeStage {
  stage: string;
  nodes: string[];
  status: string;
}

export interface FinalOutcomeSummary {
  deliverable_title: string;
  status: string;
  synthesized_solution: string;
  connected_pipeline_stages: FinalOutcomeStage[];
  action_checklist: string[];
}

export interface CritiqueCriticFeedback {
  critic_id: string;
  role: string;
  severity: 'low' | 'medium' | 'high';
  score: number;
  concerns: string[];
  recommendations: string[];
  nli_checks?: Array<{ claim: string; label: string; confidence: number }>;
}

export interface CritiqueRoundEntry {
  round: number;
  proposer_id: string;
  proposal_summary: string;
  proposal_claims: string[];
  critiques: CritiqueCriticFeedback[];
  refined_summary: string;
  consensus_score: number;
  delta_from_previous: number;
  blocking_issues: string[];
  timestamp: string;
}

export interface CritiqueSessionRecord {
  session_id: string;
  task_id?: string | null;
  tenant_id: string;
  title: string;
  question: string;
  status: 'running' | 'converged' | 'awaiting_human_gate' | 'approved' | 'rejected';
  max_rounds: number;
  current_round: number;
  consensus_threshold: number;
  final_consensus_score: number;
  require_human_gate: boolean;
  proposer_agent_id: string;
  critic_agent_ids: string[];
  prior_knowledge_matches: Array<{ record_id: string; title: string; hybrid_score: number }>;
  rounds: CritiqueRoundEntry[];
  final_proposal: string;
  approved_by?: string | null;
  review_notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CritiqueSummary {
  session_id: string;
  status: string;
  rounds_executed: number;
  final_consensus_score: number;
  consensus_threshold: number;
  blocking_issues_count: number;
}

export interface CombinedReport {
  task_id: string;
  title: string;
  question?: string;
  professions?: string[];
  target_domains?: string[];
  additional_requirements?: string;
  available_resources?: string;
  execution_mode?: string;
  status: TaskStatus;
  created_at: string;
  completed_at: string;
  model_results: ModelResult[];
  comparison: ComparisonSummary | null;
  verification_notes: VerificationNote[];
  executive_summary: string;
  final_outcome?: FinalOutcomeSummary | null;
  limitations: string[];
  brand: string;
  agent_plan?: AgentPlanSummary | null;
  agent_research?: Record<string, any> | null;
  knowledge?: KnowledgeIngestSummary | null;
  domain_results: Array<Record<string, any>>;
  distributed_execution?: Record<string, any> | null;
  marketplace_hints: string[];
  uicp_trace?: UICPMessage[];
  decision_log?: DecisionLogEntry[];
  reproducibility?: ReproducibilityRecord | null;
  human_review_status?: string;
  uamie?: UAMIEAnalysis | null;
  critique_session_id?: string | null;
  critique_summary?: CritiqueSummary | null;
}

export interface TaskRequest {
  title: string;
  question: string;
  context?: string;
  constraints?: string[];
  professions?: string[];
  target_domains?: string[];
  target_departments?: string[];
  additional_requirements?: string;
  available_resources?: string;
  execution_mode?: 'gemini' | 'mock' | 'external';
  enable_uamie?: boolean;
  output_format?: string;
  use_agents?: boolean;
  ingest_knowledge?: boolean;
  use_domains?: boolean;
  use_distributed?: boolean;
  selection_strategy?: 'balanced' | 'quality' | 'latency' | 'cost';
  async?: boolean;
  preset_task_id?: string;
  enable_critique_loop?: boolean;
  critique_max_rounds?: number;
  critique_consensus_threshold?: number;
}

export interface TaskResponse {
  task_id: string;
  status: TaskStatus;
  message: string;
  report?: CombinedReport | null;
}

export interface NodeRecord {
  node_id: string;
  name: string;
  node_type: NodeType;
  version: string;
  owner_id: string;
  description: string;
  status: NodeStatus;
  protocol_versions: string[];
  capabilities: string[];
  endpoints: Record<string, string>;
  metadata: Record<string, any>;
  last_heartbeat: string | null;
  created_at: string;
  updated_at: string;
}

export interface Capability {
  capability_id: string;
  name: string;
  version: string;
  description: string;
  input_formats: string[];
  output_formats: string[];
  supported_operations: string[];
  resource_requirements: Record<string, string>;
}

export interface SecurityContext {
  classification: string;
  permissions: string[];
}

export interface UICPMessage {
  protocol: string;
  protocol_version: string;
  message_id: string;
  message_type: MessageType;
  timestamp: string;
  correlation_id?: string | null;
  source_node_id: string;
  target_node_id?: string | null;
  payload: Record<string, any>;
  security_context: SecurityContext;
}

export interface EvidenceRecord {
  evidence_id: string;
  claim_id: string;
  source_uri?: string | null;
  source_title?: string | null;
  publisher?: string | null;
  retrieved_at?: string | null;
  source_type: string;
  verification_status: VerificationStatus;
  method: string;
  note: string;
  reviewed_by?: string | null;
  data: Record<string, any>;
}

export interface KnowledgeRecord {
  record_id: string;
  task_id?: string | null;
  title: string;
  content: string;
  domain: string;
  claims: string[];
  evidence_ids: string[];
  verification_status: VerificationStatus;
  source_node_id?: string | null;
  reviewed_by?: string | null;
  review_notes?: string | null;
  created_at: string;
  metadata: Record<string, any>;
}

export type KnowledgeLineageRelation = 'SUPPORTS' | 'CONTRADICTS' | 'SUPERSEDES';

export interface KnowledgeLineageEdge {
  edge_id: string;
  tenant_id: string;
  source_record_id: string;
  source_claim_id?: string | null;
  source_claim_text: string;
  target_record_id?: string | null;
  target_claim_id?: string | null;
  target_uri?: string | null;
  target_claim_text: string;
  relation_type: KnowledgeLineageRelation;
  confidence: number;
  rationale: string;
  verification_id?: string | null;
  version: number;
  created_by: string;
  created_at: string;
}

export interface WorkerRecord {
  worker_id: string;
  name: string;
  region: string;
  cpu_cores: number;
  memory_gb: number;
  has_gpu: boolean;
  gpu_memory_gb: number;
  status: WorkerStatus;
  current_task_id: string | null;
  tasks_completed: number;
  tasks_failed: number;
  last_heartbeat: string;
}

export interface ExecutionRecord {
  execution_id: string;
  task_id: string;
  worker_id: string | null;
  status: string;
  attempts: number;
  max_attempts: number;
  started_at: string | null;
  completed_at: string | null;
  error?: string | null;
  result?: any;
}

export interface MarketplaceListing {
  listing_id: string;
  listing_type: ListingType;
  name: string;
  version: string;
  description: string;
  capabilities: string[];
  license: string;
  publisher: string;
  security_review: string;
  resource_requirements: Record<string, string>;
  documentation_url?: string | null;
  status: ListingStatus;
  downloads: number;
  rating: number;
  created_at: string;
  metadata: Record<string, any>;
}

export interface HealthResponse {
  status: string;
  version: string;
  brand: string;
  project: string;
  mock_mode: boolean;
  phases_active: string[];
  timestamp: string;
}

export interface AuditEvent {
  event_id: string;
  actor_node_id: string;
  action: string;
  target_id: string;
  detail: string;
  classification: string;
  timestamp: string;
  prev_hash?: string;
  event_hash?: string;
}


