# IUIN Core — Cloud Dynasty

**Infinity Universal Intelligence Network**  
**Cloud Dynasty** · **Phases 1–22 + UAMIE v1.0 Active**

> Beyond Boundaries. Beyond Time.

## Overview

IUIN Core is a TypeScript / Node.js collaborative intelligence platform connecting independent AI models, specialized agents, domain teams, human verification gates, sandboxed tools, and persistent knowledge storage under the **UICP 0.1 / 0.2** protocol.

## Quick Start

```bash
npm install
npm run dev        # http://localhost:3000 (Dashboard + API)
npm test           # Run Vitest + Supertest integration & security suites
npm run build      # Compile TypeScript to dist/
npm start          # Production Node server
```

## Implemented Phases (1–22)

- **Phases 1–7**: 3-model parallel collaboration, UICP node registry, Planning/Research agents, Knowledge/Evidence verification, 20 Domain nodes, Worker pool, Marketplace, plus **UAMIE v1.0** & **DOCX/PDF export**.
- **Phase 8**: SQLite WAL persistence (`src/storage.ts`) with migrations, security headers (`helmet`), rate limiting, Zod validation, Node 22 Dockerfiles, and Vitest test suite.
- **Phase 9**: Universal AI Model Hub (`src/modelHub.ts`) with provider registry, health probing, and latency/cost/quality routing.
- **Phase 10**: 10-agent modular ecosystem (`src/agents.ts`) with capability matching, delegation, and tool permissions.
- **Phase 11**: Autonomous DAG Workflow Engine (`src/workflows.ts`) with checkpoints and mandatory human approval gates.
- **Phase 12**: Persistent Knowledge Graph & Vector RAG (`src/knowledge.ts`) using 128-dim TF-IDF embeddings, chunking, versioning, and SSRF-safe URL ingestion.
- **Phase 13**: Semantic Cross-Model Verification (`src/verification.ts`) with contradiction detection and RAG claim alignment.
- **Phase 14**: Distributed Worker Queue & HTTP Lease Protocol (`src/distributed.ts`) alongside local in-process pool.
- **Phase 15**: Universal Tool System (`src/tools.ts`) with safe math parser, RAG search, SSRF-guarded fetch, and static code analyzer.
- **Phase 16**: Extensible Domain Intelligence (`src/domains.ts`) supporting runtime registration and mandatory oversight flags.
- **Phase 17**: Marketplace 2.0 (`src/marketplace.ts`) with SHA-256 manifest digests, security review gates, installs, and ratings.
- **Phase 18**: Scoped Memory Intelligence (`src/memory.ts`) across `task`, `session`, `agent`, `project`, `organizational`, and `long_term` scopes with TTL retention.
- **Phase 19**: TypeScript (`sdk/iuin-client.ts`) & Python (`sdk/iuin_sdk.py`) SDKs + `/openapi.json` + `/v2/*` alias.
- **Phase 20–22**: Control Center dashboard tabs, RBAC API keys, HMAC-SHA256 UICP signing, prompt-injection defense, live metrics (`/v1/metrics`), and JSON backup export (`/v1/admin/backup`).

## Scope & Honest Boundaries

- **Persistence**: Uses embedded SQLite WAL (`data/iuin.sqlite`) out of the box; configure external PostgreSQL/Redis clusters when scaling horizontally across multiple server hosts.
- **Simulated vs. Remote Workers**: Default local workers run in-process; remote workers connect via the authenticated `/v1/workers/:id/lease` HTTP queue protocol.
- **Verification**: All AI claims start `UNVERIFIED` until human expert review or verified evidence attachment.

## Master Engineering Specifications

See [`documentation/README.md`](./documentation/README.md) for the complete 5-part IUIN v1.0 specification suite (SAS, UNS, UICP, Database & API, and Security/Verification/Governance).

