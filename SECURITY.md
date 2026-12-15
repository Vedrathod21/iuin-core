# IUIN Security Policy & Architecture

## Core Safeguards
- **Server-Side Secrets**: `GEMINI_API_KEY`, `API_KEY`, `JWT_SECRET`, and `UICP_SIGNING_SECRET` remain strictly in server environment variables and are never exposed to client bundles.
- **Identity, RBAC & Multi-Tenant Isolation**: Scoped API keys (`readonly`, `node`, `reviewer`, `operator`, `admin` hashed with `crypto.scryptSync`), HS256 JWT sessions with refresh rotation/revocation, and RS256 OIDC JWKS authentication enforce strict per-tenant isolation. Set `REQUIRE_API_KEY=true`, `JWT_SECRET=<strong-secret>`, and `API_KEY=<strong-secret>` for shared/production deployments.
- **UICP 0.1/0.2 Cryptographic Integrity & Replay Defense**: UICP envelopes support HMAC-SHA256 signing, per-node **Ed25519** asymmetric signing + key rotation/grace windows, and persistent bounded FIFO replay protection (`uicp_seen`).
- **Tamper-Evident Audit Chain**: `audit_events` are SHA-256 hash-chained (`GET /v1/audit/verify`).
- **SSRF & Input Defense**: External URL ingestion, OIDC provider discovery, and custom model/citation endpoints validate schemes and resolve DNS before blocking private/loopback/link-local metadata IPs (`169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`). All inputs pass Zod validation and prompt-injection screening.
- **Marketplace & Sandbox Isolation**: Unreviewed/rejected listings are blocked from installation. Untrusted JS plugins pass static AST/pattern checks and run inside `worker_threads` + `node:vm` null-prototype contexts (`codeGeneration: { strings: false, wasm: false }`); when `ENVIRONMENT=production` (or `STRICT_WASM_SANDBOX=true`), arbitrary JS execution is blocked by default and only WebAssembly (`wasm`) modules are permitted.
- **Zero Code Eval**: Tool arithmetic (`calculator_eval`) uses a recursive-descent parser with zero `eval()` or dynamic code execution.
