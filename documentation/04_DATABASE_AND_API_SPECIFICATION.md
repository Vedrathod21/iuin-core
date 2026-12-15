# DOCUMENT 04: IUIN DATABASE AND API SPECIFICATION

**Project:** Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty  
**Document Version:** 1.0  
**Blueprint Alignment:** Master Technical Blueprint v1.0 (Section 13 & Section 18, Document 04)  
**Codebase Reference:** `src/storage.ts`, `src/app.ts`, `sdk/iuin-client.ts`, `sdk/iuin_sdk.py`  

---

## 1. Persistence Architecture & Schema Migrations

The active runtime persists all state inside a single-file **SQLite WAL** database (`data/iuin.sqlite`, overridable via `IUIN_DB_PATH` including `:memory:` for test isolation) managed by `src/storage.ts`. Migration tracking uses `schema_migrations(version, name, applied_at)`.

### 1.1 Implemented Tables (Migrations v1 & v2 — 19 Tables)

| Migration | Table Name | Primary Key / Unique Indexes | Stored Payload / Purpose |
| :--- | :--- | :--- | :--- |
| Meta | `schema_migrations` | `version` | Applied migration versions & timestamps |
| v1 | `tasks` | `task_id`, `idempotency_key UNIQUE` | `CombinedReport`, status, title, timestamps |
| v1 | `nodes` | `node_id` | `NodeRecord` JSON & `updated_at` |
| v1 | `connections` | `connection_id` | `NodeConnection` graph edges |
| v1 | `knowledge_records` | `record_id` | `KnowledgeRecord`, 128-dim vector, content hash, epistemic class, versions |
| v1 | `evidence_records` | `evidence_id` | `EvidenceRecord` JSON & review status |
| v1 | `reproducibility_records` | `task_id` | SHA-256 input/output hashes, model versions, UICP trace refs |
| v1 | `audit_events` | `id AUTOINCREMENT`, `event_id` | Append-only `AuditEvent` records |
| v1 | `uicp_seen` | `seq AUTOINCREMENT`, `message_id UNIQUE` | Bounded 5,000-entry replay protection window |
| v2 | `models` | `model_id` | Model Hub definitions, EMA latency & error counters |
| v2 | `workflows` | `workflow_id` | DAG steps, step statuses, checkpoints, approval flags |
| v2 | `domains` | `domain_key` | 20 seeded + custom registered `DomainConfig` definitions |
| v2 | `marketplace_listings` | `listing_id` | Marketplace 2.0 items + SHA-256 manifest digest |
| v2 | `marketplace_installs` | `listing_id` | Installed listing records & dependency metadata |
| v2 | `marketplace_reviews` | `review_id` | User star ratings & comments |
| v2 | `memory_entries` | `memory_id` | Scoped memory (`task`, `session`, `agent`, `project`, `organizational`, `long_term`) + `expires_at` |
| v2 | `workers` | `worker_id` | Worker specs, execution mode, hashed worker tokens |
| v2 | `worker_jobs` | `job_id` | Queued/leased/completed jobs & `lease_expires_at` |
| v2 | `api_keys` | `key_id` | `scrypt`-hashed RBAC keys (`readonly`, `node`, `reviewer`, `operator`, `admin`) |

### 1.2 Target Cloud-Scale Mapping (Blueprint Section 9 & 13)

| Logical Entity | Active SQLite Table | Target Cloud-Scale Backend |
| :--- | :--- | :--- |
| Tasks, Workflows, Nodes, RBAC, Audit | `tasks`, `workflows`, `nodes`, `api_keys`, `audit_events` | **PostgreSQL** normalized relational schema |
| Semantic RAG Vectors | `knowledge_records` JSON embeddings | **PostgreSQL + `pgvector`** (`vector(1536)` / IVFFlat or HNSW) |
| Node & Claim Relationships | `connections`, `knowledge_graph` triples | **Neo4j** property graph |
| Worker Queues & Ephemeral Memory | `worker_jobs`, `memory_entries` | **Redis** Streams / TTL keys |
| DOCX / PDF / Artifact Blobs | Generated on demand via `src/exporter.ts` | **S3-compatible Object Storage** |

### 1.3 Core Data Rules

1. Every task receives a unique CSPRNG `task-*` ID (`secureId('task')`) and optional `idempotency_key`.
2. Every execution links back to `task_id` and `actor_node_id`.
3. Every knowledge record links to `record_id`, `task_id`, `evidence_ids[]`, `verification_status`, and version history.
4. Every human review and sensitive state change writes an `audit_events` row.

---

## 2. REST API Specification (`/v1/*` and `/v2/*`)

Interactive Swagger UI is served at `GET /docs`, and OpenAPI 3.0.2 JSON at `GET /openapi.json`. All `/v1/*` routes are mirrored under `/v2/*`.

### 2.1 Authentication & RBAC Contract

- **Headers:** `x-api-key: <token>` or `Authorization: Bearer <token>`
- **Fail-Closed Toggle:** When `REQUIRE_API_KEY=true`, unauthenticated requests to protected routes return `401 Unauthorized`; insufficient roles return `403 Forbidden`.
- **Role Hierarchy:** `readonly` (1) < `node` (2) < `reviewer` (3) < `operator` (4) < `admin` (5).

### 2.2 Endpoint Catalog

| Group | Method & Path | Min Role | Purpose / Contract |
| :--- | :--- | :--- | :--- |
| **Ops** | `GET /health`, `GET /ready` | Public | Liveness, active phases, Gemini config state, SQLite readiness |
| **Ops** | `GET /v1/metrics`, `GET /v1/storage/status` | `readonly` | Request/error/latency histograms (`observability.ts`), DB counts |
| **Admin** | `GET /v1/admin/backup` | `admin` | Full JSON backup snapshot (`exportDatabaseBackupSnapshot()`) |
| **Tasks** | `GET /v1/tasks`, `GET /v1/tasks/:task_id` | `readonly` | List or inspect collaborative task `CombinedReport` |
| **Tasks** | `POST /v1/tasks` | `operator` | Zod-validated 3-model + UAMIE execution; honors `Idempotency-Key` header |
| **Tasks** | `POST /v1/tasks/:task_id/cancel` | `operator` | Cancels task & logs audit event |
| **Export** | `GET /v1/tasks/:id/export/docx`, `.../pdf` | `readonly` | Streams binary `.docx` (`PK`) or `.pdf` (`%PDF`) executive report |
| **Models** | `GET /v1/models`, `POST /v1/models`, `POST /v1/models/select`, `POST /v1/models/:id/benchmark` | `readonly`/`operator` | Provider registration, latency/cost/quality selection, health probe |
| **Agents** | `GET /v1/agents`, `POST /v1/agents`, `POST /v1/agents/:id/run`, `POST /v1/agents/delegate` | `readonly`/`operator` | List/register/execute/delegate across 10 specialized agents |
| **Workflows** | `GET/POST /v1/workflows`, `GET /v1/workflows/:id`, `POST /v1/workflows/:id/approve`, `.../resume` | `readonly`/`operator`/`reviewer` | Create DAG workflows, pause at human gates, approve & resume |
| **Knowledge** | `GET/POST /v1/knowledge`, `GET /v1/knowledge/semantic?q=...`, `GET /v1/knowledge/graph`, `POST /v1/knowledge/ingest-document`, `.../ingest-url`, `POST /v1/knowledge/:id/verify` | `readonly`/`operator`/`reviewer` | Chunked RAG ingestion, SSRF-guarded URL ingestion, cosine search, human verification |
| **Evidence** | `POST /v1/evidence/:evidence_id/review` | `reviewer` | Expert sign-off (`SUPPORTED`, `CONTRADICTED`, etc.) |
| **Tools** | `GET /v1/tools`, `POST /v1/tools/:tool_id/execute` | `readonly`/`operator` | List and run Zod-validated sandboxed tools |
| **Domains** | `GET/POST /v1/domains`, `POST /v1/domains/:key/run` | `readonly`/`operator` | List/register domains and run multi-team domain analysis |
| **Nodes** | `GET/POST /v1/nodes`, `POST /v1/nodes/connect`, `GET /v1/nodes/graph`, `POST /v1/nodes/:id/heartbeat`, `.../suspend` | `readonly`/`operator`/`node`/`admin` | Node registration, capability routing, UICP edges, lifecycle control |
| **Workers** | `GET /v1/workers`, `POST /v1/workers/register`, `GET/POST /v1/workers/jobs`, `POST /v1/workers/:id/lease`, `.../complete` | `readonly`/`node`/`operator` | In-process stats & remote HTTP lease worker queue |
| **Market** | `GET/POST /v1/marketplace`, `POST /v1/marketplace/:id/review`, `POST/DELETE /v1/marketplace/:id/install`, `GET/POST /v1/marketplace/:id/reviews` | `readonly`/`operator`/`reviewer` | Listing catalog, security review gate, installs, ratings |
| **Memory** | `GET/POST /v1/memory`, `DELETE /v1/memory/:memory_id` | `readonly`/`operator` | Scoped memory CRUD with automatic TTL expiration |
| **Security** | `GET/POST/DELETE /v1/security/keys`, `POST /v1/security/scan-prompt`, `POST /v1/uicp/sign`, `POST /v1/uicp/validate` | `admin`/`readonly`/`node` | Scoped RBAC key governance, prompt scanning, UICP signing/validation |

---

## 3. Event Specifications & SDK Integration Standards

### 3.1 Traceability & Events
- **HTTP Correlation:** Every request attaches `x-trace-id` (`observabilityMiddleware`).
- **Audit Events (`AuditEvent`):** `(event_id, actor_node_id, action, target_id, detail, classification, timestamp)` persisted on every mutation.
- **Task Decision Log (`DecisionLogEntry`):** Step-by-step ordered trace of UICP ingress, agent planning, domain routing, model inference, verification, and any Gemini-to-prototype fallback.

### 3.2 Client SDKs
- **TypeScript/JavaScript (`sdk/iuin-client.ts`):** Typed `IUINClient` wrapping tasks, Model Hub, agents, workflows, RAG search, tools, memory, and backup.
- **Python (`sdk/iuin_sdk.py`):** Zero-dependency `urllib`-based client supporting `x-api-key` and `Idempotency-Key` headers.
