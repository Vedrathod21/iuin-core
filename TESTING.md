# IUIN Master Testing & Quality Assurance Guide

**Blueprint Alignment:** Master Engineering Specification v1.0–v1.3  
**Unit/Integration Runner:** Vitest (`npm test`) + Supertest (isolated in-memory SQLite via `IUIN_DB_PATH=:memory:`)  
**Browser E2E Runner:** Playwright (`npm run test:e2e`) across all 15 Control Center UI views

## Running Tests & Verification

```bash
npm test                  # Run all 13 active Vitest unit/integration/security suites
npm run lint              # Run TypeScript type-checking (tsc --noEmit)
npm run test:e2e          # Run Playwright 15-view Control Center E2E suite
npm run test:chaos        # Run load & chaos stress harness
npm run test:failover     # Run multi-region failover verification script
npm run verify:cluster    # Verify live Postgres/pgvector, Redis, Neo4j & MinIO cluster ops
```

Live multi-backend cluster integration tests (`tests/cluster_integration.live.test.ts`) are gated by `RUN_CLUSTER_INTEGRATION=true` and skipped cleanly during default offline `npm test` runs.

## Coverage Matrix

| Test Category | Scope & Specification Requirements | Automated Suite |
| :--- | :--- | :--- |
| **Core Phases 8–22** | SQLite WAL migrations, Model Hub routing, 10 agents, DAG workflows, Vector RAG, tools, worker leases, Marketplace 2.0, memory, backup | `tests/phases8_22.test.ts` |
| **Acceptance & Reproducibility** | 3-model execution, failure isolation, comparison diffs, evidence retention, SHA-256 hashes, Zod validation errors | `tests/acceptance.test.ts` |
| **Security & Isolation** | Fail-closed RBAC, API key scopes, SSRF IP blocking, prompt-injection defense, HMAC tampering, UICP replay rejection | `tests/security.test.ts` |
| **Tracks 1–4 & Full Mesh** | 9-node mesh auto-wiring, UAMIE convergence, dual-repo parity, and multi-track platform workflows | `tests/track1_track2.test.ts`, `tests/track3_track4.test.ts`, `tests/full_mesh_convergence.test.ts` |
| **Evolution Stages E1–E5** | Async `202` tasks, SSE `?task_id=` & `Last-Event-ID`, SHA-256 audit chain, model telemetry, Ed25519 UICP 0.2 keys, multi-source NLI, retention/GDPR purge | `tests/evolution_e1_e3.test.ts`, `tests/evolution_e4_e5.test.ts`, `tests/cluster_events.test.ts` |
| **v1.0 Supply Chain & Scholarly** | Remote sandbox routing, Marketplace Ed25519 publisher signatures, UICP `send`, Crossref DOI & arXiv Atom scholarly grounding | `tests/v1_evolution.test.ts`, `tests/v1_d_scholarly.test.ts` |
| **v1.1–v1.3 Hardening, RAG, Critique & Sidecar** | Expiring/scoped API keys, strict CORS, login lockout, OIDC anti-replay, S3 path containment, cursor pagination, FTS5 + Cosine RRF hybrid RAG, Proposer–Critic–Refiner consensus & human gate, `sandbox-runner/` circuit breaker & strict `/ready` | `tests/v1_1_to_v1_3.test.ts`, `tests/load_chaos.test.ts` |
| **15-View Control Center E2E** | End-to-end Chromium verification of Views 01–15, SSE stream, visual DAG builder, Knowledge Graph, Scholarly UI, Cross-Critique, Sandbox JS/WASM, and zero console/5xx errors | `e2e/control-center.spec.ts` |
| **Live Cluster Ops** | Real PostgreSQL + `pgvector`, Redis pub/sub & queues, Neo4j sync, and MinIO S3 artifact round-trips (requires `RUN_CLUSTER_INTEGRATION=true`) | `tests/cluster_integration.live.test.ts` |

## Honesty Rule in QA

All default Vitest suites isolate state cleanly per test using `IUIN_DB_PATH=:memory:` and singleton reset helpers, and never report simulated outputs as verified external facts.
