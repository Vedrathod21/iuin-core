# Changelog

## 1.6.0 — v1.3 Isolated Sandbox Sidecar, Circuit Breaker & Strict Cluster Readiness
- **Sandbox Runner Microservice (`sandbox-runner/`)**: Added standalone containerized JS/WASM execution sidecar (`sandbox-runner/server.ts`, `sandbox-runner/Dockerfile`) authenticated via `X-Sandbox-Token` with `SANDBOX_RUNNER_URL` integration and `SANDBOX_SIDECAR_FALLBACK` control.
- **Circuit Breaker & Static Scanner Hardening**: Added 3-failure circuit breaker (`GET /v1/sandbox/runner/status`), `POST /v1/sandbox/js`, and static validation blocking `Reflect`, `Proxy`, and `globalThis` bracket escapes (`src/sandbox.ts`).
- **Kubernetes / Helm & Readiness Hardening**: Added Helm `NetworkPolicy`, `deployment-sandbox.yaml`, startup dependency retries (`STARTUP_DEPENDENCY_RETRIES`), strict `/ready` (`CLUSTER_STRICT_READINESS=true` HTTP `503` on degraded Postgres/Redis/sidecar), and graceful `SIGTERM` shutdown.

## 1.5.0 — v1.2 Autonomous Multi-Agent Cross-Critique Loops
- **Proposer → Multi-Critic → Refiner Consensus (`src/critique.ts`)**: Added `/v1/agents/critique` (`GET`, `POST`), `/v1/agents/critique/:session_id`, and `/v1/agents/critique/:session_id/approve` orchestrating Security & Guardrails, Epistemic & NLI Verification, and Adversarial Skeptic critics with automatic human-gate escalation (`awaiting_human_gate`).
- **Orchestrator & Control Center Integration**: Added `enable_critique_loop`, `critique_max_rounds`, and `critique_consensus_threshold` options to `POST /v1/tasks` plus interactive Cross-Critique UI in View 01 and View 10.

## 1.4.0 — v1.1 Security Hardening, Cursor Pagination & Hybrid FTS5 + Vector RAG
- **v1.1-A Security & Tenant Isolation**: Added scoped/expiring API keys (`last_used_at`, `expires_at`, `scopes`), strict CORS origin checks, malformed JSON `400` handling, 5-attempt/15m login lockout (`429`), DB-backed OIDC state + nonce anti-replay, S3 local path-traversal containment + sanitized `Content-Disposition` headers, and per-tenant isolation across backups, knowledge, and workers (`database/migrations/009_v1_1_rag_hardening.sql`).
- **v1.1-B Cursor Pagination & Hybrid RAG**: Added dual-mode keyset cursor pagination (`?paginated=true&cursor=...&limit=...` with `X-Total-Count`, `X-Has-More`, `X-Next-Cursor` headers) across 9 list endpoints (`src/pagination.ts`), plus SQLite FTS5 / PostgreSQL `tsvector` + Cosine Reciprocal Rank Fusion (RRF) search (`/v1/knowledge/hybrid` and `/v1/knowledge/search?mode=hybrid`).

## 1.3.1 — v1.0-D Live Scholarly Grounding & 15-View Playwright E2E
- **Scholarly & DOI Grounding Connectors (`src/scholarly.ts`)**: Integrated live Crossref DOI (`api.crossref.org`) and arXiv Atom (`export.arxiv.org`) resolution, literature search, and NLI claim grounding (`GET /v1/verification/scholarly/search`, `POST /v1/verification/scholarly/resolve`, `POST /v1/verification/nli/ground`, `database/migrations/008_v1_scholarly_grounding.sql`).
- **Playwright 15-View E2E (`e2e/control-center.spec.ts`)**: Added full end-to-end Chromium suite verifying Views 01–15, Scholarly UI, Visual DAG Builder, Knowledge Graph, SSE stream, and zero console/5xx errors.

## 1.3.0 — v1.0-A, v1.0-B & v1.0-C Hardening, Cluster CI & Supply Chain Security
- **v1.0-A (Modularity, Async Dual-Repo Parity & CSP Hardening)**: Decomposed `src/app.ts` into domain route modules (`src/routes/*`) and `src/openapi.ts`, extracted Control Center client JS to `src/uiClientScript.ts` (`/ui-app.js` + `/docs-app.js`), enforced strict iframe-safe Helmet CSP (`scriptSrc` without `'unsafe-inline'`), added Redis-backed shared `express-rate-limit` store (`src/rateLimitStore.ts`), and added PostgreSQL dual-repo async reads (`marketplace`, `memory`, `domains`) via `database/migrations/007_v1_hardening.sql`.
- **v1.0-B (Real Cluster Integration Verification)**: Added MinIO S3 service + bucket bootstrapper to `docker-compose.cluster.yml`, created `scripts/verify-cluster-ops.ts` (`npm run verify:cluster`), added live multi-backend integration tests (`tests/cluster_integration.live.test.ts` gated by `RUN_CLUSTER_INTEGRATION=true`), and wired a live Postgres/pgvector, Redis, Neo4j, and MinIO CI service job in `.github/workflows/ci.yml`.
- **v1.0-C (Zero-Trust Execution & Cryptographic Supply Chain)**: Added SSRF-safe remote container WASM runner support (`SANDBOX_RUNNER_URL`), added Ed25519 publisher signing keys, detached manifest verification, `REQUIRE_SIGNED_PLUGINS=true` policy, and SemVer dependency checks to Marketplace 2.0 (`/v1/marketplace/publishers/keys`), implemented `POST /v1/uicp/send`, and shipped the UICP 0.2 Python worker & LangGraph bridge (`sdk/python_uicp_worker.py`).

## 1.2.0 — Stages E4 & E5 Federated Security, 15-Section Control Center & Hardening
- **Stage E4 (Federated UICP 0.2 Security, NLI & Retention)**: Added per-node Ed25519 signing keys, rotation grace windows, and revocation (`src/uicpKeys.ts`, `/v1/uicp/keys/*`), multi-source NLI entailment + citation quality scoring (`src/nli.ts`, `/v1/verification/nli/multi`), and automated TTL retention sweeps + GDPR tenant purge (`src/retention.ts`, `/v1/admin/retention/*`).
- **Stage E5 (15-Section Control Center, SDK Streaming Parity & Failover)**: Expanded UI to 15 views (`src/ui.ts`, `src/uiSections.ts`) with visual DAG Workflow Builder and interactive Knowledge Graph & Node Mesh, added SSE streaming parity to TypeScript & Python SDKs (`sdk/`), and added Helm/Prometheus/Grafana + multi-region failover verification (`scripts/load-failover-verify.ts`).
- **Production Hardening**: Added `Last-Event-ID` SSE resume + `retry: 3000` framing (`/v1/events/stream`), defaulted `STRICT_WASM_SANDBOX=true` when `ENVIRONMENT=production` (`src/sandbox.ts`), updated Gemini orchestration to `@google/genai` Interactions API (`ai.interactions.create`), and expanded `/openapi.json` to full `/v1` & `/api/v1` parity.

## 1.1.0 — Stages E1, E2 & E3 Evolution
- **Stage E1 (Persistence, Async Tasks & Tamper-Evident Audit)**: Made PostgreSQL authoritative for async repository reads when active (`src/repositories.ts`), added asynchronous `POST /v1/tasks` (`async: true` -> `202 Accepted`) with live `task.progress` SSE streaming (`?task_id=` filter on `/v1/events/stream`), and implemented SHA-256 hash-chained `audit_events` with integrity verification (`GET /v1/audit/verify`).
- **Stage E2 (Model Telemetry & Strategy Routing)**: Added persistent `model_telemetry` ledger (`database/migrations/005_evolution_e1_e2_e3.sql`), token/cost estimation (`src/adapters.ts`, `src/modelHub.ts`), `GET /v1/models/telemetry` + `GET /v1/models/:model_id/telemetry` (p50/p95 latency, tokens, USD spend), and `selection_strategy` (`balanced`, `quality`, `latency`, `cost`) + fallback routing on collaborative tasks.
- **Stage E3 (Agent Tool Loops & Hardened VM Sandbox)**: Added permission-enforced `executeWithTools` (`POST /v1/agents/:agent_id/execute-with-tools`) and human-gated multi-agent `delegateChain` (`POST /v1/agents/workflow`), plus `node:vm` null-prototype context isolation (`codeGeneration: { strings: false, wasm: false }`) and `STRICT_WASM_SANDBOX` enforcement in `src/sandbox.ts`.

## 1.0.0 — Phases 8–22 Autonomous Evolution & UAMIE v1.0
- **Phase 8**: Added SQLite WAL persistence (`src/storage.ts`), schema migrations, Helmet security headers, rate limiting, Zod payload validation, Node 22 multi-stage `Dockerfile` + `docker-compose.yml`, and Vitest/Supertest suite.
- **Phase 9**: Added Universal AI Model Hub (`src/modelHub.ts`) with health tracking, latency/cost/quality selection, and `/v1/models/:id/benchmark`.
- **Phase 10**: Expanded `src/agents.ts` to 10 specialized agents with delegation and tool permission boundaries.
- **Phase 11**: Added Autonomous DAG Workflow Engine (`src/workflows.ts`) with checkpoints and mandatory human approval gates.
- **Phase 12**: Added persistent Vector RAG (`src/knowledge.ts`) with 128-dim TF-IDF cosine search, document chunking, versioning, and SSRF-safe URL ingestion.
- **Phase 13**: Upgraded `src/verification.ts` with semantic clustering, contradiction heuristics, and RAG matching.
- **Phase 14**: Added remote worker job queue, lease expiry reaper, and completion endpoints (`/v1/workers/jobs`, `/v1/workers/:id/lease`).
- **Phase 15**: Added schema-validated plugin tools (`src/tools.ts`) including safe arithmetic parser and static security scanner.
- **Phase 16**: Added runtime custom domain registration and high-impact oversight flags in `src/domains.ts`.
- **Phase 17**: Upgraded `src/marketplace.ts` with SHA-256 manifests, security review gates, install lifecycle, and ratings.
- **Phase 18**: Added Scoped Memory Intelligence (`src/memory.ts`) with TTL eviction.
- **Phase 19**: Added TypeScript (`sdk/iuin-client.ts`) and Python (`sdk/iuin_sdk.py`) SDKs with cluster & event helpers, `/openapi.json`, and `/v2` API alias.
- **Phase 20–22**: Expanded Control Center UI (`src/ui.ts`) to 10 views including **Developer, Cluster & Live Events**, added RBAC API key management, UICP HMAC signing, `/v1/metrics`, `x-trace-id`, `/v1/admin/backup`, live SSE stream (`/v1/events/stream`, `src/events.ts`), and PostgreSQL 16 + `pgvector` DDL + Docker Compose cluster scaffolding (`src/clusterAdapter.ts`, `database/migrations/001_postgres_pgvector.sql`, `docker-compose.cluster.yml`).

## 0.3.1 — Phase 8.1 Infrastructure Foundation
- Added environment-driven API key and CORS configuration.
- Removed the hardcoded prototype API key.
- Added `/ready` endpoint and preserved Phases 1–7 endpoints.
