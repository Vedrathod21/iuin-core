# 🧑‍🔬 Frequently Asked Questions (FAQ) — IUIN Core (Cloud Dynasty)

---

## General Questions

### What is IUIN Core — Cloud Dynasty?
**IUIN Core — Cloud Dynasty** (`Infinity Universal Intelligence Network`) is a modular TypeScript and Node.js collaborative intelligence platform. It enables multi-model reasoning, multi-agent cross-critique consensus, scholarly NLI claim verification, DAG workflows, sandboxed tool execution, and hybrid RAG knowledge management under the UICP 0.1 / 0.2 protocol.

### Why was this project created?
Most AI workflows rely on isolated single-model prompts without verification, structured disagreement tracking, cryptographic auditability, or modular orchestration. IUIN Core was created to unify independent models, specialized domain teams, epistemic safety gates, and human oversight into one transparent, production-oriented system.

### Who can use this project?
Developers, AI engineers, researchers, students, and organizations building or studying multi-agent orchestration, Retrieval-Augmented Generation (RAG), automated verification pipelines, or human-in-the-loop AI systems can use, modify, and deploy IUIN Core.

---

## Installation Questions

### How do I install this project?
1. Clone the repository:
   ```bash
   git clone https://github.com/Vedrathod21/iuin-core.git
   cd iuin-core
   ```
2. Install npm packages:
   ```bash
   npm install
   ```
3. (Optional) Copy environment variables:
   ```bash
   cp .env.example .env
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
   The Control Center and API will be available at `http://localhost:3000`.

### What are the requirements?
- **Node.js `>= 22.0.0`** (required for built-in `node:sqlite` support)
- **npm** (included with Node.js)
- **Optional external services** (only needed for distributed cluster mode; not required for local development):
  - `GEMINI_API_KEY` or OpenAI-compatible endpoints (when disabling `MOCK_MODE`)
  - PostgreSQL 16 + `pgvector`, Redis, Neo4j, and MinIO / AWS S3 (`docker-compose.cluster.yml`)
  - Docker & Playwright (for containerized runs and E2E browser testing)

---

## Technical Questions

### Which technologies are used?
- **Backend & Core**: Node.js 22, TypeScript 5.7, Express, Zod, Helmet, CORS, Server-Sent Events (SSE)
- **AI & Retrieval**: `@google/genai`, Multi-Source NLI, Crossref/arXiv scholarly APIs, hybrid SQLite FTS5 / PostgreSQL `tsvector` + vector cosine RRF
- **Storage & Infrastructure**: SQLite WAL (default), PostgreSQL + `pgvector`, Redis (`ioredis`), Neo4j, S3/MinIO, Docker, Helm, Prometheus, Grafana
- **Frontend & Documents**: Server-rendered UI with Tailwind CSS (Cloud Dynasty design system), `docx`, `pdfkit`
- **Quality & Testing**: Vitest, Supertest, Playwright E2E

### Can I modify the source code?
Yes. IUIN Core — Cloud Dynasty is licensed under the **Apache License 2.0**, which grants broad rights to study, modify, extend, and redistribute the source code for personal, academic, or commercial use in accordance with the license terms.

### Does it support APIs?
Yes. IUIN Core exposes a comprehensive REST and Server-Sent Events (SSE) API (`/v1/*`, `/api/v1/*`, `/health`, `/ready`, `/metrics`), complete with:
- Interactive API documentation at `/docs`
- Machine-readable OpenAPI schema at `/openapi.json`
- Official TypeScript (`sdk/iuin-client.ts`) and Python (`sdk/iuin_sdk.py`, `sdk/python_uicp_worker.py`) SDKs

---

## Contribution Questions

### How can I contribute?
You can contribute code, tests, bug fixes, domain modules, or documentation by following the workflow in [`CONTRIBUTING.md`](./CONTRIBUTING.md): fork the repository, create a feature branch, run `npm run lint`, `npm test`, and `npm run build`, and open a Pull Request.

### How can I report bugs?
Open a GitHub Issue using the [Bug Report template](./.github/ISSUE_TEMPLATE/bug_report.md). Include clear reproduction steps, expected vs. actual behavior, OS/Node version, and any relevant screenshots or logs. For security-sensitive issues, follow [`SECURITY.md`](./SECURITY.md).

### Support
- Review the [`README.md`](./README.md) and [`documentation/README.md`](./documentation/README.md) specifications.
- Check existing GitHub Issues or open a new discussion/issue for help.
- Connect with the author via [`AUTHOR/ABOUT.md`](./AUTHOR/ABOUT.md).
