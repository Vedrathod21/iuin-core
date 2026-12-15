# IUIN Developer Guide

**Runtime Baseline:** Node.js `v22+` (with built-in `node:sqlite`), TypeScript `5.7`, Express `4`, Vitest `5`  

## Local Setup

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000` for the Control Center UI or `http://localhost:3000/docs` for interactive Swagger documentation.

## Execution Modes

1. **Deterministic Prototype (`MOCK_MODE=true`):** Default local mode when no external model credentials are supplied; enables full 3-model + UAMIE v1.0 + UICP workflow verification offline.
2. **Gemini Live:** Set `GEMINI_API_KEY` in `.env` or runtime secrets; auto-falls back safely to prototype mode if `execution_mode` is omitted and live inference is unavailable.
3. **External OpenAI-Compatible / Ollama / vLLM Endpoints:** Configure `MODEL_A_*`, `MODEL_B_*`, and `MODEL_C_*` in `.env` and set `MOCK_MODE=false`.

## Core Directory Layout

- `server.ts` — Express HTTP listener (`0.0.0.0:3000`)
- `src/` — Modular backend engines (`app.ts`, `orchestrator.ts`, `uamie.ts`, `adapters.ts`, `modelHub.ts`, `agents.ts`, `workflows.ts`, `domains.ts`, `knowledge.ts`, `verification.ts`, `distributed.ts`, `tools.ts`, `marketplace.ts`, `memory.ts`, `uicp.ts`, `registry.ts`, `security.ts`, `storage.ts`, `observability.ts`, `exporter.ts`, `ui.ts`)
- `sdk/` — TypeScript (`sdk/iuin-client.ts`) and zero-dependency Python (`sdk/iuin_sdk.py`) clients
- `tests/` — Vitest + Supertest integration, security, and acceptance tests
- `documentation/` — Five Master Engineering Specifications (`01`–`05`) + Architecture Decision Records (`adr/`)

## Verification Commands

```bash
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Compile production bundle to dist/
npm test         # Run full Vitest + Supertest suite
```
