# DOCUMENT 01: IUIN SYSTEM ARCHITECTURE SPECIFICATION (SAS)

**Project:** Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty  
**Document Version:** 1.0  
**Blueprint Alignment:** Master Technical Blueprint v1.0 (Section 18, Document 01)  
**Runtime Baseline:** TypeScript / Node.js 22 / Express (`iuin-core` v0.3.0, Phases 1–22 + UAMIE v1.0)  

---

## 1. Architectural Purpose & Reality Baseline

IUIN is a hybrid decentralized, cloud-first collaborative intelligence infrastructure where independent AI models, specialized AI agents, human experts, domain engines, verification systems, sandboxed tools, and distributed compute nodes collaborate on complex problems.

### Implementation Status Honesty Matrix

| Architectural Layer | Active Implementation (`iuin-core`) | Target Cloud-Scale Target (Blueprint Section 11) |
| :--- | :--- | :--- |
| **API & UI Gateway** | Express (`src/app.ts`) + Control Center (`src/ui.ts`) on Port `3000`, Helmet, Rate Limiting, `/docs` Swagger UI, `/openapi.json`, `/v1/*` + `/v2/*` | Edge CDN + Load Balancer + Next.js Frontend + FastAPI/Node Microservices |
| **Orchestration** | `src/orchestrator.ts` + `src/workflows.ts` (DAG engine with SQLite checkpoints & human gates) | Distributed LangGraph / event-driven orchestrator cluster |
| **Intelligence** | 3-model parallel adapters (`gemini-flash-latest` / Gemini Live, OpenAI-compatible external endpoints, Deterministic Prototype fallback) + `src/modelHub.ts` | Multi-region vLLM, Ollama, and frontier API inference pools |
| **Database & Knowledge** | Embedded SQLite WAL (`node:sqlite` via `src/storage.ts`, 19 tables) + 128-dim TF-IDF vectors + Triple Graph Snapshot | PostgreSQL + `pgvector` + Neo4j + S3-compatible Object Storage |
| **Queue & Compute** | In-process worker pool + authenticated HTTP Remote Worker Lease queue (`src/distributed.ts`) | Redis / NATS / RabbitMQ + Kubernetes GPU worker autoscaling |

---

## 2. Organizational Governance & 12-Layer Technical Stack

IUIN maps organizational accountability directly onto technical subsystems:

1. **Five Major Departments (`src/registry.ts` -> `FIVE_DEPARTMENTS`)**:
   - **Research & Innovation Department** (*Chief Research Officer*): AI Model Nodes, Research Nodes, Knowledge Nodes.
   - **Concept & Creative Design Department** (*Chief Design Architect*): Interior Design & Cafe Design Domain Nodes, Human Design Nodes.
   - **Technical Engineering Department** (*Chief Technology Officer*): Logic Design & Engineering Domain Nodes, Tool Nodes, Compute Nodes.
   - **Testing, Safety & Quality Department** (*Chief Quality & Security Officer*): Verification Nodes, Human Expert Reviewers.
   - **Production & Project Management Department** (*Chief Operations Officer*): Planning/Orchestration Agents, Compute Pools, Marketplace Ops.
2. **Seven Central Governance Offices (`GOVERNANCE_OFFICES`)**: Architecture Review Board, Open-Source Governance Office, AI Ethics & Responsible Intelligence Office, Security & Privacy Office, Global Research Coordination Office, Human Expert Advisory Council, Standards & Interoperability Office.
3. **Twelve Technical Layers (`TWELVE_TECHNICAL_LAYERS`)**: User Interface (L1) → API Gateway (L2) → Orchestration (L3) → Intelligence (L4) → Agent (L5) → Domain (L6) → Human Collaboration (L7) → Distributed Compute (L8) → Knowledge (L9) → Verification (L10) → Security & Governance (L11) → Output (L12).

---

## 3. Module Specifications & Service Boundaries

| Module Path | Responsibility | Boundary / Contract |
| :--- | :--- | :--- |
| `server.ts` | Process bootstrap & HTTP listener (`0.0.0.0:3000`) | Zero business logic; imports `createApp()` |
| `src/app.ts` | API Gateway, CORS, Helmet, Rate Limiter, Zod validation, RBAC wiring | Validates all ingress before calling domain engines |
| `src/orchestrator.ts` | 3-model collaborative task coordinator, Idempotency-Key deduplication, UAMIE coordination | Coordinates nodes via signed UICP envelopes; persists `CombinedReport` |
| `src/uamie.ts` | UAMIE v1.0 virtual multi-department engine, WBS generator, A–D scenario scorer | Registers discovered profession nodes in `NodeRegistry` |
| `src/adapters.ts` & `src/gemini.ts` | Provider-independent model execution (`gemini`, `external`, `mock`) | Enforces SSRF check on `external` URLs; sanitizes prompt inputs |
| `src/modelHub.ts` | Model registry, EMA latency/error tracking, routing (`balanced`, `quality`, `latency`, `cost`), `/benchmark` | Tracks observed runtime telemetry only |
| `src/agents.ts` | 10 specialized agents (`Planning`, `Research`, `MasterOrchestrator`, `Reasoning`, `Coding`, `DataAnalysis`, `Verification`, `Security`, `Memory`, `Creative`) | Capability discovery, permission boundaries, delegation |
| `src/workflows.ts` | Persistent DAG workflow engine with topological parallel wave execution | Enforces mandatory `awaiting_approval` pause at human gates |
| `src/domains.ts` | 3 Master Design Teams + 17 Universal Domains + runtime custom registration | Enforces `requires_human_oversight` flag on medical/safety/structural domains |
| `src/knowledge.ts` | Persistent records, evidence records, reproducibility digests, 128-dim TF-IDF RAG | Prevents `UNVERIFIED` claims from silently becoming `SUPPORTED` |
| `src/verification.ts` | Cross-model semantic clustering, numeric/polarity contradiction detection, RAG alignment | Never equates multi-model agreement with factual truth |
| `src/distributed.ts` | Worker pool + persistent HTTP lease queue with expiry reaper | Separates `in_process_pool`, `simulated_profile`, and `remote_http_lease` |
| `src/tools.ts` | Schema-validated tool execution with timeout & audit logging | Zero `eval()`; recursive-descent math parser; SSRF-checked fetch |
| `src/marketplace.ts` | Marketplace 2.0 listings, SHA-256 digests, installs, ratings | Blocks install unless `security_review` is `passed` or `approved` |
| `src/memory.ts` | Scoped memory (`task`, `session`, `agent`, `project`, `organizational`, `long_term`) | Automatic TTL expiration and owner scoping |
| `src/uicp.ts` & `src/registry.ts` | UICP envelope validator/signer, bounded replay cache, 9-category Node Registry, Audit Log | Persistent replay protection (5,000-ID FIFO window) |
| `src/storage.ts` | SQLite WAL manager, versioned migrations, storage telemetry, backup export | Single-writer WAL mode; `:memory:` isolation for Vitest |
| `src/security.ts` & `src/observability.ts` | `scrypt` RBAC keys, HMAC-SHA256, SSRF IP/DNS guard, prompt defense, metrics/trace IDs | Fail-closed auth when `REQUIRE_API_KEY=true` |
| `src/exporter.ts` | Executive DOCX (`docx`) & PDF (`pdfkit`) report generators | Deterministic binary buffer streaming |

---

## 4. End-to-End Collaborative Data Flow

```text
[Client / SDK / Control Center UI]
        |  (HTTPS / REST / Idempotency-Key / x-api-key)
        v
[L2: Express API Gateway + Helmet + Rate Limit + RBAC + Zod + Prompt Injection Screen]
        |
        v
[L3: Orchestrator (src/orchestrator.ts)]
   |--> Signed UICP TASK_REQUEST --> Replay Cache & Audit Log
   |--> L5: Planning & Research Agents (src/agents.ts)
   |--> L6: Domain Router (src/domains.ts -> matched Master/Universal Domains)
   |
   +--> Parallel Execution Wave:
   |      |-- L8 Compute Pool / Worker Lease Queue (src/distributed.ts)
   |      |      |-- AI Model Node A (Gemini / External / Prototype)
   |      |      |-- AI Model Node B
   |      |      +-- AI Model Node C
   |      +-- UAMIE v1.0 Multi-Department Engine (5 Departments, WBS, A-D Scenarios)
   |
   v
[L10: Semantic Comparison & Contradiction Verification (src/verification.ts)]
   |--> L9: Knowledge Store Ingestion (UNVERIFIED status + Evidence stubs + RAG index)
   |--> L9: Task-Scoped Memory Write (src/memory.ts)
   |--> L11: Reproducibility Record (SHA-256 input/output digest + UICP trace)
   v
[L7/L12: Human Review Gate -> CombinedReport JSON / DOCX / PDF Deliverables]
```

---

## 5. Failure Handling & Resilience Policies

1. **Idempotent Submission:** Clients supplying `Idempotency-Key` receive cached reports without duplicating task execution.
2. **Automatic Gemini-to-Prototype Fallback:** When `execution_mode` is omitted and live Gemini inference fails (invalid key, quota, or network fault) while `MOCK_MODE !== 'false'`, the orchestrator logs a `gemini_auto_fallback` decision and completes execution transparently in `mock` mode. Explicit `execution_mode: 'gemini'` surfaces the live upstream error.
3. **Worker Retry & Lease Expiry:** Distributed executions retry up to `max_attempts` (`2`). Remote HTTP worker leases automatically revert to `queued` when `lease_expires_at` passes without completion.
4. **Tool Timeouts & Workflow Checkpoints:** Every tool executes inside an enforced `timeout_ms` race. Every DAG workflow step checkpoints outputs to SQLite so interrupted or human-paused workflows can resume cleanly via `/v1/workflows/:id/resume`.

---

## 6. Deployment Topology Stages

- **Stage 1 (Current Active Container):** Single Node.js 22 container (`Dockerfile` + `docker-compose.yml`) with persistent `/app/data` SQLite WAL volume, optional `GEMINI_API_KEY` or local Ollama models.
- **Stage 2 (Split Workers):** External GPU workers running Ollama/vLLM connect via `/v1/workers/register`, `/v1/workers/:id/lease`, and `/v1/workers/:id/complete`.
- **Stage 3–5 (Multi-Host Cloud Scale):** Swap `storage.ts` adapter to PostgreSQL + `pgvector`, Neo4j for cross-node graph traversal, Redis/NATS for cross-replica queues, OIDC identity provider, and Kubernetes horizontal pod autoscaling behind TLS termination.
