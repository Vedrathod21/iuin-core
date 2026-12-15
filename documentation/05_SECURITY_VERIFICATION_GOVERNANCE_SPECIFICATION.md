# DOCUMENT 05: IUIN SECURITY, VERIFICATION AND GOVERNANCE SPECIFICATION

**Project:** Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty  
**Document Version:** 1.0  
**Blueprint Alignment:** Master Technical Blueprint v1.0 (Section 10, Section 16 & Section 18, Document 05)  
**Codebase Reference:** `src/security.ts`, `src/verification.ts`, `src/knowledge.ts`, `src/workflows.ts`, `src/marketplace.ts`, `src/domains.ts`  

---

## 1. Authentication, Authorization & Secrets Architecture

1. **Zero Client-Side Secrets:** `GEMINI_API_KEY`, `API_KEY`, and `UICP_SIGNING_SECRET` are read strictly from server environment variables and never embedded in client HTML/JS.
2. **RBAC API Key Lifecycle (`src/security.ts`):**
   - Master admin key (`API_KEY` env var) uses timing-safe SHA-256 digest comparison (`timingSafeEqual`).
   - Issued scoped keys (`POST /v1/security/keys`) generate a random `iuin_...` secret, return the raw token **once**, and store only `salt:scryptSync(token, salt, 32)` in SQLite `api_keys`.
   - Roles enforce monotonic least privilege: `readonly < node < reviewer < operator < admin`.
   - Revocation (`DELETE /v1/security/keys/:key_id`) immediately marks `active = 0`.
3. **Gateway Hardening (`src/app.ts`):**
   - `helmet` HTTP security headers (iframe-compatible CSP/frame settings for embedded preview).
   - Rate limiting (`240 req/min` per IP on `/v1` and `/v2`).
   - Safe CORS: never combines `Access-Control-Allow-Credentials: true` with wildcard `*` origin.
   - Strict Zod schema validation on payloads.

---

## 2. Input, Network & Execution Safeguards

| Threat Vector | Control Implemented | Code Location |
| :--- | :--- | :--- |
| **SSRF / Metadata Exfiltration** | `validateSafeHttpUrl()` blocks non-HTTP(S) schemes, `localhost` (unless explicitly enabled for local Ollama), `.internal`/`.local` hostnames, IPv4 private/loopback/link-local (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`), and IPv6 loopback/ULA; additionally verifies `dns.lookup()` resolved IPs | `src/security.ts`, `src/knowledge.ts`, `src/tools.ts`, `src/adapters.ts`, `src/modelHub.ts` |
| **Prompt Injection** | `detectPromptInjection()` scans titles/questions/contexts against override/exfiltration signatures and logs `agent-security-001` audit entries; `sanitizeUntrustedText()` strips control characters | `src/security.ts`, `src/orchestrator.ts`, `src/adapters.ts` |
| **Dynamic Code Execution** | Zero `eval()` or `new Function()`; `calculator_eval` runs a bounded recursive-descent parser for arithmetic expressions | `src/tools.ts` |
| **UICP Spoofing & Replay** | HMAC-SHA256 envelope signing + SQLite-backed bounded 5,000-ID FIFO replay cache | `src/uicp.ts` |
| **Unreviewed Supply Chain** | Marketplace 2.0 computes SHA-256 manifest digests and blocks `/install` unless `security_review` is `passed` or `approved` | `src/marketplace.ts` |

---

## 3. Verification & Epistemic Integrity Architecture

**Core IUIN Epistemic Principle:** *Multi-model consensus is never proof of truth.* Three models can agree on the same hallucination or stale assumption.

### 3.1 Cross-Model Verification Pipeline (`src/verification.ts`)
1. **Semantic Clustering:** Groups findings across Model A, B, and C using both lexical normalization and 128-dim TF-IDF cosine similarity (`>= 0.42`) to identify common vs. model-unique findings.
2. **Contradiction Detection:** Flags explicit opposing polarity pairs (`must/should` vs. `avoid/never`, `increase` vs. `decrease`, `safe` vs. `unsafe`, `always` vs. `never`) and conflicting numeric metrics on shared topics.
3. **RAG Grounding Diagnostics:** Matches claims against `KnowledgeStore.semanticSearch()`. If matched against a **human-verified (`SUPPORTED` / `HUMAN_REVIEWED`)** record, notes corroborating reference; otherwise explicitly marks as **unverified (`UNVERIFIED` / `INSUFFICIENT_EVIDENCE`)**.

### 3.2 Seven-Level Epistemic Classification (`DecisionEvidenceItem`)
Every decision and claim classifies evidence honestly: `Established Fact`, `Source-Supported`, `Engineering Calculation`, `Estimate`, `Assumption`, `Hypothesis`, or `Unverified Suggestion`.

### 3.3 Reproducibility Records
Every task stores input hash, SHA-256 normalized output digest, model versions, constraints, execution timestamps, and UICP trace IDs inside `reproducibility_records`.

---

## 4. Human Oversight Gates

Human approval (`reviewer` or `admin` role) is **structurally enforced** and cannot be bypassed autonomously in three places:
1. **Autonomous Workflows (`src/workflows.ts`):** Any step with `requires_human_approval: true` halts the workflow in `awaiting_approval` until `POST /v1/workflows/:id/approve` executes.
2. **High-Impact Domains (`src/domains.ts`):** Medical Research, Biotechnology, Civil Engineering, Electrical Engineering, Space & Aerospace, and Environmental Science carry `requires_human_oversight: true`, flagging outputs for human sign-off.
3. **Knowledge & Evidence Promotion (`src/knowledge.ts`):** Claims and evidence records enter as `UNVERIFIED` and require explicit reviewer sign-off (`POST /v1/knowledge/:id/verify` or `POST /v1/evidence/:id/review`) before reaching `SUPPORTED` or `HUMAN_REVIEWED`.

---

## 5. Audit, Backup & Incident Response

- **Audit Trail:** Every task, node change, workflow approval, tool call, marketplace install, and key change writes an immutable `AuditEvent`.
- **Backup & Recovery:** `GET /v1/admin/backup` exports all 10 domain JSON collections + audit count under `admin` RBAC; SQLite WAL files can be snapshotted safely from `/app/data/iuin.sqlite`.
- **Incident Response Playbook:**
  1. Immediately revoke compromised API keys (`DELETE /v1/security/keys/:key_id`) or suspend rogue nodes (`POST /v1/nodes/:node_id/suspend`).
  2. Rotate `API_KEY`, `GEMINI_API_KEY`, and `UICP_SIGNING_SECRET` environment variables and restart the service.
  3. Inspect `audit_events` and `tasks` via `/v1/admin/backup` and quarantine unverified knowledge records (`CONTRADICTED` / `INSUFFICIENT_EVIDENCE`).

---

## 6. Open-Source Governance & Licensing Matrix (Blueprint Section 16)

| Component | Target Open-Source License | Governance Body |
| :--- | :--- | :--- |
| Core Backend & Orchestrator (`src/`, `server.ts`) | Apache-2.0 | Architecture Review Board & Open-Source Governance Office |
| Node & Client SDKs (`sdk/`) | Apache-2.0 | Standards & Interoperability Office |
| Control Center Frontend (`src/ui.ts`) | Apache-2.0 | Concept & Creative Design / Open-Source Governance Office |
| UICP Specification (`documentation/03_*`) | CC BY 4.0 or Apache-2.0 | Standards & Interoperability Office |
| Master Documentation (`documentation/`) | CC BY 4.0 | Global Research Coordination Office |
| Marketplace Extensions | Compatible per-package OSI licenses | Security & Privacy Office + Human Expert Advisory Council |

*Note: Final legal licensing distribution requires formal legal review prior to public foundation release.*
