# IUIN Architecture

## Overview

IUIN Core runs as a modular **TypeScript / Node.js 22 / Express** service organized into clean subsystem modules under `src/`:

1. **Ingress, Modular Routes & Security (`src/app.ts`, `src/routes/*`, `src/rateLimitStore.ts`, `src/security.ts`, `src/observability.ts`)**:
   - Strict iframe-safe Helmet CSP (externalized `/ui-app.js` & `/docs-app.js`), Redis-backed shared rate limiting (`240 req/min` per IP), Zod schema validation, RBAC API key & JWT/OIDC enforcement (`admin`, `operator`, `reviewer`, `node`, `readonly`), SSRF IP/host blocking, prompt-injection screening, and `x-trace-id` telemetry.
2. **Protocol & Node Mesh (`src/uicp.ts`, `src/registry.ts`)**:
   - Enforces UICP `0.1` / `0.2` envelopes, HMAC-SHA256 signing, SQLite-backed bounded FIFO replay protection (5,000 IDs), typed 9-category Node Registry, and Audit Log.
3. **Orchestration, Model Hub & Agents (`src/orchestrator.ts`, `src/modelHub.ts`, `src/adapters.ts`, `src/agents.ts`, `src/uamie.ts`)**:
   - Coordinates 3 independent model nodes (`gemini`, `external`, or `mock`), UAMIE v1.0 multi-department synthesis, 10 specialized agents, and SHA-256 reproducibility tracking.
4. **Autonomous Workflows & Tools (`src/workflows.ts`, `src/tools.ts`)**:
   - Executes parallel DAG step waves with SQLite checkpoints, automatic retries, human approval gates, and Zod-validated tools.
5. **Knowledge, Memory & Verification (`src/knowledge.ts`, `src/verification.ts`, `src/memory.ts`)**:
   - Stores records in SQLite WAL, computes 128-dim TF-IDF vectors for semantic RAG search, checks cross-model contradictions, and manages TTL-scoped memory.
6. **Domains, Distributed Compute & Marketplace (`src/domains.ts`, `src/distributed.ts`, `src/marketplace.ts`, `src/exporter.ts`)**:
   - Routes 20+ domains, manages local + remote HTTP lease worker queues, enforces Marketplace 2.0 security gates, and exports DOCX + PDF deliverables.
7. **Live Event Streaming & Cluster Readiness (`src/events.ts`, `src/clusterAdapter.ts`, `database/migrations/001_postgres_pgvector.sql`, `docker-compose.cluster.yml`)**:
   - Streams real audit and workflow lifecycle events via Server-Sent Events (`/v1/events/stream`) and probes optional PostgreSQL 16 + `pgvector`, Redis, and Neo4j cluster backends cleanly with zero credential leakage while running single-node SQLite WAL out of the box.
