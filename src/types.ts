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

export interface CombinedReport {
  task_id: string;
  title: string;
  status: TaskStatus;
  created_at: string;
  completed_at: string;
  model_results: ModelResult[];
  comparison: ComparisonSummary | null;
  verification_notes: VerificationNote[];
  executive_summary: string;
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
}

export interface TaskRequest {
  title: string;
  question: string;
  context?: string;
  constraints?: string[];
  output_format?: string;
  use_agents?: boolean;
  ingest_knowledge?: boolean;
  use_domains?: boolean;
  use_distributed?: boolean;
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
}

