# Changelog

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
