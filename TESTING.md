# IUIN Master Testing & Quality Assurance Guide

**Blueprint Alignment:** Master Engineering Specification v1.0 (Section 7 — Master Testing & QA Plan)  
**Test Runner:** Vitest (`npm test`) + Supertest (isolated in-memory SQLite via `IUIN_DB_PATH=:memory:`)  

## Running the Test Suite

```bash
npm test
```

## Coverage Matrix (Aligned with Section 7.1–7.7)

| Test Category | Specification Requirement | Automated Suite / Verification |
| :--- | :--- | :--- |
| **Unit & Subsystem** | Storage migrations, Model Hub routing, safe arithmetic parser, 128-dim TF-IDF vectors, UICP schema | `tests/phases8_22.test.ts`, `tests/acceptance.test.ts` |
| **Integration** | Express API + SQLite WAL persistence + Orchestrator + Workers + Knowledge RAG + Marketplace | `tests/phases8_22.test.ts` |
| **End-to-End** | Task submission → 3 models → comparison → evidence stubs → UAMIE → DOCX/PDF export → backup | `tests/phases8_22.test.ts`, `tests/acceptance.test.ts` |
| **Security (Section 7.4)** | Fail-closed RBAC (`REQUIRE_API_KEY=true`), key scopes, SSRF IP blocking, prompt-injection detection, HMAC tampering & UICP replay rejection | `tests/security.test.ts` |
| **Acceptance (Section 7.7)** | 3-model response, model timeout/failure recording, unique task ID, comparison diffs, evidence retention, audit trace, validation errors | `tests/acceptance.test.ts` |
| **Reproducibility (Section 7.6)** | Input/output SHA-256 hashes, timestamps, model versions & UICP correlation IDs recorded per task | Verified in `tests/acceptance.test.ts` (`reproducibility` & `audit` checks) |

## Honesty Rule in QA

All test runs isolate state cleanly using `IUIN_DB_PATH=:memory:` and never report simulated outputs as verified external facts.
