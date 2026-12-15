# IUIN Core API Documentation

Interactive Swagger documentation is available at `/docs` and machine-readable OpenAPI 3.0.2 JSON at `/openapi.json`. All `/v1/*` endpoints are also accessible under `/api/v1/*` and `/v2/*`.

## Authentication & RBAC
Pass credentials via `x-api-key: <key>` or `Authorization: Bearer <token-or-key>`.
- **RBAC API Keys**: Roles `readonly < node < reviewer < operator < admin`.
- **Users, Organizations & OIDC**: `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `GET/POST /auth/org/members`, `GET/POST /auth/oidc/providers`, `GET /auth/oidc/login`, `POST /auth/oidc/callback`.

## Endpoint Groups
- **System, Cluster & Live Events**: `GET /health`, `GET /ready`, `GET /metrics`, `GET /v1/metrics`, `GET /v1/otel/spans`, `GET /v1/storage/status`, `GET /v1/cluster/status`, `GET /v1/cluster/schema`, `GET /v1/events/recent`, `GET /v1/events/stream` (SSE with `?task_id=`, `?replay=true`, and `Last-Event-ID` resume), `GET /v1/audit/verify`, `GET /v1/admin/backup`
- **Tasks & Deliverables**: `GET/POST /v1/tasks` (`async: true` returns `202 Accepted`), `GET /v1/tasks/:id`, `GET /v1/tasks/:id/results`, `POST /v1/tasks/:id/cancel`, `GET /v1/tasks/:id/export/docx`, `GET /v1/tasks/:id/export/pdf`, `POST /v1/uamie/plan`
- **Model Hub & Telemetry**: `GET/POST /v1/models`, `POST /v1/models/select`, `GET /v1/models/telemetry`, `GET /v1/models/:id/telemetry`, `POST /v1/models/:id/benchmark`
- **Agents**: `GET/POST /v1/agents`, `POST /v1/agents/:id/run`, `POST /v1/agents/:id/execute-with-tools`, `POST /v1/agents/workflow`, `POST /v1/agents/delegate`, `POST /v1/agents/plan`, `POST /v1/agents/research`
- **Workflows**: `GET/POST /v1/workflows`, `GET /v1/workflows/:id`, `POST /v1/workflows/:id/approve`, `POST /v1/workflows/:id/resume`
- **Knowledge, RAG & Graph**: `GET/POST /v1/knowledge`, `POST /v1/knowledge/documents`, `GET /v1/knowledge/search`, `GET /v1/knowledge/semantic?q=...`, `GET /v1/knowledge/graph`, `POST /v1/embeddings`, `POST /v1/knowledge/ingest-document`, `POST /v1/knowledge/ingest-url`, `POST /v1/knowledge/neo4j/sync`, `POST /v1/knowledge/:id/verify`, `POST /v1/evidence/:id/review`
- **Verification & Multi-Source NLI**: `POST /v1/verification/requests`, `GET /v1/verification/:id`, `POST /v1/verification/:id/review`, `GET/POST /v1/verification/nli`, `GET/POST /v1/verification/nli/multi`
- **Nodes, Capabilities & Domains**: `GET/POST /v1/nodes`, `GET /v1/nodes/:id/capabilities`, `GET/POST /v1/capabilities`, `GET/POST /v1/domains`, `POST /v1/domains/:key/run`, `POST /v1/domains/:key/evaluate`, `GET /v1/blueprint`
- **Tools & Sandbox**: `GET /v1/tools`, `POST /v1/tools/:tool_id/execute`, `POST /v1/sandbox/wasm`, `GET /v1/sandbox/executions`
- **Workers, Leases & DLQ**: `GET /v1/workers`, `GET /v1/workers/summary`, `POST /v1/workers/register`, `POST /v1/workers/:id/heartbeat`, `GET/POST /v1/workers/jobs`, `POST /v1/workers/:id/lease`, `POST /v1/workers/:id/complete`, `GET /v1/workers/dlq`, `POST /v1/workers/dlq/:id/requeue`
- **Marketplace 2.0 & Supply Chain Keys**: `GET/POST /v1/marketplace`, `GET/POST /v1/marketplace/publishers/keys`, `DELETE /v1/marketplace/publishers/keys/:pub_key_id`, `POST /v1/marketplace/:id/review`, `POST/DELETE /v1/marketplace/:id/install`, `POST /v1/marketplace/:id/execute`, `GET/POST /v1/marketplace/:id/reviews`
- **Memory, Retention & Artifacts**: `GET/POST /v1/memory`, `DELETE /v1/memory/:id`, `GET/PUT /v1/admin/retention/policies`, `POST /v1/admin/retention/sweep`, `GET /v1/admin/retention/runs`, `POST /v1/admin/tenants/:tenant_id/purge`, `GET/POST /v1/artifacts`
- **Security & UICP 0.1/0.2**: `GET/POST /v1/security/keys`, `DELETE /v1/security/keys/:id`, `POST /v1/security/scan-prompt`, `POST /v1/uicp/validate`, `POST /v1/uicp/sign`, `POST /v1/uicp/send`, `GET /v1/uicp/keys`, `POST /v1/uicp/keys/provision`, `POST /v1/uicp/keys/:node_id/rotate`, `DELETE /v1/uicp/keys/:key_id`
