# IUIN Security Policy & Architecture

## Core Safeguards
- **Server-Side Secrets**: `GEMINI_API_KEY`, `API_KEY`, and `UICP_SIGNING_SECRET` remain strictly in server environment variables and are never exposed to client bundles.
- **RBAC API Keys**: Scoped API keys (`readonly`, `node`, `reviewer`, `operator`, `admin`) are hashed with `crypto.scryptSync` before storage in SQLite. Set `REQUIRE_API_KEY=true` and `API_KEY=<strong-secret>` for shared/production deployments.
- **UICP Integrity & Replay Defense**: UICP envelopes support HMAC-SHA256 signing and persistent bounded FIFO replay protection (`uicp_seen` table).
- **SSRF & Input Defense**: External URL ingestion and custom model endpoints validate schemes and block private/loopback/link-local metadata IPs (`169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`). All inputs pass Zod validation and prompt-injection screening.
- **Marketplace Isolation**: Unreviewed or rejected marketplace listings are blocked from installation.
- **Zero Code Eval**: Tool arithmetic (`calculator_eval`) uses a recursive-descent parser with zero `eval()` or dynamic code execution.
