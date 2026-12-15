# 🚀 IUIN Core — Cloud Dynasty

> **Beyond Boundaries. Beyond Time.**  
> **Infinity Universal Intelligence Network (IUIN)** · **Cloud Dynasty** (`v0.3.0`)

---

## 📌 What is this project?

**IUIN Core — Cloud Dynasty** is a modular TypeScript and Node.js 22 collaborative intelligence platform that connects independent AI models, specialized agents, and domain teams under the Universal Intelligence Collaboration Protocol (**UICP 0.1 / 0.2**). It helps developers, researchers, and organizations orchestrate multi-model reasoning, verify claims with scholarly grounding and human oversight, execute sandboxed tools, and manage persistent knowledge from a unified 15-View Control Center and REST/SSE API.

---

## 🎯 Problem Statement

Many users and developers face challenges such as:

- **Isolated single-model outputs** that lack cross-verification, perspective diversity, and structured disagreement tracking.
- **Unverified AI claims and hallucinations** entering downstream reports without citation quality scoring, Natural Language Inference (NLI), or human-in-the-loop sign-off.
- **Fragmented agent and tool orchestration** with no standardized cryptographic handoff protocol, audit trail, or sandbox isolation for untrusted code.
- **Complex infrastructure setup** when moving between local development and horizontally scaled cluster deployments.

---

## ✨ Features

- **3-Model Parallel Collaboration & UAMIE v1.0 Synthesis**: Executes collaborative intelligence tasks across Gemini, external OpenAI-compatible endpoints, and deterministic mock nodes with cross-model agreement scoring.
- **Autonomous Multi-Agent Cross-Critique Loops**: Structured Proposer → Cross-Critic → Refiner consensus rounds with human approval gates (`src/critique.ts`).
- **UICP 0.1 / 0.2 Protocol & Node Mesh**: Federated 9-type node mesh, 20 specialized domain teams across 5 departments, per-node Ed25519 key rotation, and replay-protected envelopes.
- **Epistemic Verification & Scholarly Grounding**: Claims start `UNVERIFIED` until evaluated by Multi-Source NLI (`src/nli.ts`), live Crossref/arXiv checks (`src/scholarly.ts`), claim lineage tracking, or human reviewer sign-off.
- **Hybrid RAG & Knowledge Lineage**: Local SQLite FTS5 / PostgreSQL `tsvector` + cosine RRF retrieval with versioned knowledge graphs (`src/knowledge.ts`, `src/neo4j.ts`).
- **DAG Workflow Engine & Distributed Workers**: Multi-step dependency workflows (`src/workflows.ts`), remote worker leases with dead-letter queues (`src/distributed.ts`), and SSE real-time progress streaming (`src/events.ts`).
- **Sandboxed Plugin Marketplace**: Isolated `node:vm` / `worker_threads` / WASM execution and optional `sandbox-runner/` sidecar with circuit-breaker protection.
- **Cloud Dynasty 15-View Control Center & Export**: Built-in dark/light editorial control UI (`src/ui.ts`), interactive `/docs` OpenAPI viewer, TypeScript & Python SDKs (`sdk/`), and DOCX/PDF report exports.

---

## 🛠️ Tech Stack

- **Runtime & Language**: Node.js `>= 22` (built-in `node:sqlite`), TypeScript `5.7`, ESM
- **Backend & API**: Express `4.21`, Helmet CSP, CORS, `express-rate-limit`, `zod` validation, Server-Sent Events (SSE)
- **AI & Verification**: `@google/genai`, OpenAI-compatible model hub, local/remote embeddings, Multi-Source NLI, Crossref & arXiv APIs
- **Persistence & Cluster Backends**: Embedded SQLite WAL (schema v10) out of the box; optional PostgreSQL 16 + `pgvector`, Redis (`ioredis`), Neo4j, and MinIO / AWS S3
- **Frontend & Export**: Server-rendered HTML + Tailwind CSS (Cloud Dynasty Celestial Sovereignty design system), `docx`, `pdfkit`
- **Testing & Ops**: Vitest, Supertest, Playwright E2E, Docker, Docker Compose, Helm, Prometheus & Grafana (`ops/`)

---

## 📥 Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/Vedrathod21/iuin-core.git
   cd iuin-core
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Configure environment variables (optional for local development)**

   ```bash
   cp .env.example .env
   ```

   > Out of the box, IUIN Core runs locally in `MOCK_MODE` using embedded SQLite WAL (`data/iuin.sqlite`) with zero external services required. Add `GEMINI_API_KEY` or external database URLs in `.env` when needed.

---

## 🚀 How to Use

Start the development server (runs on port `3000` by default):

```bash
npm run dev
```

- **Control Center UI**: Open `http://localhost:3000/` to access the 15-View Cloud Dynasty Control Center.
- **API Documentation**: Open `http://localhost:3000/docs` for the interactive endpoint reference, or `/openapi.json` for the OpenAPI specification.
- **Health Check**: Query `http://localhost:3000/health` or `/ready`.

Common development and verification commands:

```bash
npm run lint             # Type-check with tsc --noEmit
npm test                 # Run Vitest + Supertest integration & security tests
npm run build            # Compile TypeScript to dist/
npm start                # Run compiled production server (node dist/server.js)
npm run test:e2e         # Run Playwright E2E suite across all 15 views
npm run worker           # Start a standalone distributed worker process
```

---

## 🏗️ Project Architecture

The project follows a modular architecture organized into four clear layers:

- **Input Layer**:
  Express routes (`src/routes/auth.ts`, `compute.ts`, `intelligence.ts`, `knowledge.ts`, `nodes.ts`, `system.ts`), OpenAPI schemas (`src/openapi.ts`), Helmet CSP / CORS / rate-limiting middleware (`src/app.ts`, `src/rateLimitStore.ts`), `zod` payload validators, and RBAC / OIDC authentication (`src/auth.ts`).

- **Processing Layer**:
  Multi-model orchestrator (`src/orchestrator.ts`), Gemini & model-hub clients (`src/gemini.ts`, `src/modelHub.ts`), UICP 0.1/0.2 node mesh and Ed25519 key manager (`src/nodeMesh.ts`, `src/uicpKeys.ts`), autonomous cross-critique engine (`src/critique.ts`), DAG workflow runner (`src/workflows.ts`), and distributed worker lease scheduler (`src/distributed.ts`).

- **Logic Layer**:
  Domain specialization registry (`src/domains.ts`), 10-agent router (`src/agents.ts`), hybrid RAG & vector indexing (`src/knowledge.ts`, `src/embeddings.ts`, `src/neo4j.ts`), epistemic verification via Multi-Source NLI (`src/nli.ts`), live scholarly grounding (`src/scholarly.ts`), sandboxed tool execution (`src/tools.ts`, `src/marketplace.ts`), SHA-256 hash-chained audit logs, and dual SQLite/PostgreSQL repositories (`src/repositories.ts`, `src/postgresStorage.ts`).

- **Output Layer**:
  Cloud Dynasty 15-View Control Center (`src/ui.ts`, `src/uiSections.ts`, `src/uiClientScript.ts`), interactive `/docs` portal, real-time SSE event stream (`src/events.ts`), structured JSON & cursor-paginated APIs (`src/pagination.ts`), DOCX/PDF/artifact exporters (`src/exporter.ts`, `src/s3.ts`), Prometheus/OpenTelemetry observability (`src/observability.ts`, `src/otel.ts`), and TypeScript/Python SDKs (`sdk/`).

---

## 💡 Why use this project?

- **Zero-Friction Local Start, Cluster-Ready Scale**: Starts immediately with Node 22 built-in SQLite WAL and scales to PostgreSQL + `pgvector`, Redis, Neo4j, MinIO S3, and Kubernetes/Helm when ready.
- **Verification-First Design**: Enforces epistemic accountability—outputs remain `UNVERIFIED` until backed by NLI consensus, scholarly citations, or human expert approval.
- **Protocol & Security Built In**: Features Ed25519 signed UICP envelopes, SHA-256 hash-chained audit verification, scoped RBAC keys, SSRF defenses, and isolated WASM/VM tool execution.
- **Complete Developer Toolkit**: Includes a 15-view UI, OpenAPI spec, TypeScript/Python SDKs, comprehensive test suites, and architecture ADRs in [`documentation/README.md`](./documentation/README.md).

---

## ❓ Frequently Asked Questions (FAQ)

### What is this project?
**IUIN Core — Cloud Dynasty** is an open-source collaborative AI orchestration and verification platform. It coordinates multiple models, agents, workflows, and verification gates through a unified API, SDKs, and 15-View Control Center.

### Is this project free?
Yes. IUIN Core — Cloud Dynasty is free and open-source under the **Apache License 2.0**. Note that connecting optional external paid LLM APIs (such as Gemini or third-party providers) uses your own API credentials and provider quotas.

### How can I install it?
Clone the repository, run `npm install`, optionally copy `.env.example` to `.env`, and run `npm run dev` to launch the server on port `3000`. See [`FAQ.md`](./FAQ.md) for detailed requirements and troubleshooting.

### Can developers contribute?
Yes! Contributions—from bug fixes and new domain modules to documentation and tests—are warmly welcome. Please review [`CONTRIBUTING.md`](./CONTRIBUTING.md) before opening a Pull Request.

### Is it suitable for beginners?
Yes for exploring the UI and APIs—`MOCK_MODE` lets beginners run the entire 15-view workspace locally without configuring cloud databases or external API keys. Familiarity with TypeScript, Node.js, and REST APIs is helpful if you plan to extend core backend modules.

---

## 🤝 Contributing

Contributions are welcome and appreciated! Please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) for our workflow, coding standards, and pull request checklist.

---

## 🐛 Issues and Feedback

Found a bug, edge case, or have a feature idea? Please open an issue on GitHub using our [Bug Report template](./.github/ISSUE_TEMPLATE/bug_report.md) with clear reproduction steps, environment details, and logs. For security vulnerabilities, please refer to [`SECURITY.md`](./SECURITY.md).

---

## 📄 License

This project is licensed under the **Apache License, Version 2.0**. See [`LICENSE`](./LICENSE) for the full license text.

---

## ⭐ Support

If you find **IUIN Core — Cloud Dynasty** useful or inspiring:

- Star the repository on GitHub to help others discover it.
- Share feedback or ideas through GitHub Issues and Discussions.
- Explore [`AUTHOR/ABOUT.md`](./AUTHOR/ABOUT.md) to learn more about the creator and connect.
