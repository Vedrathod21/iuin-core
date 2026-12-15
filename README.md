# IUIN Core — Cloud Dynasty

**Infinity Universal Intelligence Network**  
**Cloud Dynasty** · **Phases 1–22 + UAMIE v1.0 + Stages E1–E5 + v1.0–v1.3 Active**

> Beyond Boundaries. Beyond Time.

## Overview

IUIN Core is a modular TypeScript / Node.js 22 collaborative intelligence platform connecting independent AI models, specialized agents, domain teams, autonomous cross-critique loops, scholarly NLI verification gates, isolated sandboxed tools, and hybrid FTS5/vector knowledge storage under the **UICP 0.1 / 0.2** protocol.

## Quick Start

```bash
npm install
npm run dev              # http://localhost:3000 (15-View Control Center + API)
npm test                 # Run Vitest + Supertest integration & security suites
npm run lint             # TypeScript type-check (tsc --noEmit)
npm run build            # Compile TypeScript to dist/
npm start                # Production Node server (node dist/server.js)
npm run test:e2e         # Playwright E2E across all 15 Control Center views
npm run verify:cluster   # Validate Postgres/pgvector, Redis, Neo4j & MinIO S3 cluster ops
```

## Implemented Capabilities (Phases 1–22, Stages E1–E5, v1.0–v1.3)

- **Phases 1–22 + UAMIE v1.0**: 3-model parallel collaboration (`gemini`, `external`, `mock`), 9-type UICP Node Mesh, 20 Domain nodes across 5 Departments, UAMIE v1.0 synthesis, DOCX/PDF export, Model Hub (`src/modelHub.ts`), 10-agent router (`src/agents.ts`), DAG Workflow Engine (`src/workflows.ts`), Vector RAG (`src/knowledge.ts`), Remote Worker HTTP leases (`src/distributed.ts`), Tool Registry (`src/tools.ts`), Marketplace 2.0 (`src/marketplace.ts`), Scoped Memory (`src/memory.ts`), TypeScript/Python SDKs (`sdk/`), RBAC API keys, and Prometheus metrics.
- **Stages E1–E5**: Authoritative PostgreSQL dual-repo reads (`src/repositories.ts`), async `202` task mode + SSE progress streaming (`src/events.ts`), SHA-256 hash-chained audit trail (`/v1/audit/verify`), persistent `model_telemetry`, per-node Ed25519 UICP 0.2 key rotation (`src/uicpKeys.ts`), Multi-Source NLI + citation quality (`src/nli.ts`), TTL retention & GDPR tenant purge (`src/retention.ts`), 15-View Control Center UI (`src/ui.ts`, `src/uiSections.ts`, `src/uiClientScript.ts`), and Helm/Prometheus/Grafana cluster manifests (`ops/`).
- **v1.0-A to v1.0-D**: Domain route decomposition (`src/routes/*`), strict iframe-safe Helmet CSP with externalized `/ui-app.js` & `/docs-app.js`, Redis shared rate limiting (`src/rateLimitStore.ts`), `docker-compose.cluster.yml` MinIO S3 artifacts (`src/s3.ts`), Ed25519 Marketplace publisher keys & SemVer checks, `POST /v1/uicp/send`, Python UICP 0.2 worker (`sdk/python_uicp_worker.py`), live Crossref/arXiv scholarly grounding (`src/scholarly.ts`), and Playwright 15-view E2E (`e2e/control-center.spec.ts`).
- **v1.1–v1.3**: Scoped/expiring API keys, strict CORS, 5-attempt/15m login lockout, DB-backed OIDC anti-replay, S3 path containment, dual-mode cursor pagination (`src/pagination.ts`), Hybrid SQLite FTS5 / PostgreSQL `tsvector` + Cosine RRF RAG (`/v1/knowledge/hybrid`), Autonomous Multi-Agent Cross-Critique Loops (`src/critique.ts`), and isolated `sandbox-runner/` WASM/JS microservice with circuit breaker and strict `/ready` health checks.

## Scope & Honest Boundaries

- **Persistence**: Runs embedded SQLite WAL (`data/iuin.sqlite`, schema v10) out of the box; configure PostgreSQL 16 + `pgvector`, Redis, Neo4j, and MinIO S3 via environment variables or `docker-compose.cluster.yml` for horizontal multi-host scaling.
- **Execution & Sandboxing**: Local workers run in-process by default while remote workers lease via `/v1/workers/:id/lease`; isolated JS/WASM plugins execute in `node:vm` / `worker_threads` or delegate to `sandbox-runner/` when `SANDBOX_RUNNER_URL` is configured.
- **Verification**: All AI claims start `UNVERIFIED` until verified via Multi-Source NLI, scholarly Crossref/arXiv grounding, or human expert sign-off.

## Master Engineering Specifications

See [`documentation/README.md`](./documentation/README.md) for the complete 5-part IUIN v1.0 specification suite (SAS, UNS, UICP, Database & API, and Security/Verification/Governance).
