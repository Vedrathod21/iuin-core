# IUIN Core API Documentation

Interactive Swagger documentation is available at `/docs` and machine-readable OpenAPI 3.0.2 JSON at `/openapi.json`. All `/v1/*` endpoints are also accessible under `/v2/*`.

## Authentication & RBAC
Pass credentials via `x-api-key: <key>` or `Authorization: Bearer <key>`.
Roles: `readonly < node < reviewer < operator < admin`.

## Endpoint Groups
- **System, Cluster & Live Events**: `GET /health`, `GET /ready`, `GET /v1/metrics`, `GET /v1/storage/status`, `GET /v1/cluster/status`, `GET /v1/cluster/schema`, `GET /v1/events/recent`, `GET /v1/events/stream` (SSE), `GET /v1/admin/backup`
- **Tasks & Deliverables**: `GET/POST /v1/tasks`, `GET /v1/tasks/:id`, `POST /v1/tasks/:id/cancel`, `GET /v1/tasks/:id/export/docx`, `GET /v1/tasks/:id/export/pdf`
- **Model Hub**: `GET/POST /v1/models`, `POST /v1/models/select`, `POST /v1/models/:id/benchmark`
- **Agents**: `GET/POST /v1/agents`, `POST /v1/agents/:id/run`, `POST /v1/agents/delegate`, `POST /v1/agents/plan`, `POST /v1/agents/research`
- **Workflows**: `GET/POST /v1/workflows`, `GET /v1/workflows/:id`, `POST /v1/workflows/:id/approve`, `POST /v1/workflows/:id/resume`
- **Knowledge & RAG**: `GET/POST /v1/knowledge`, `GET /v1/knowledge/semantic?q=...`, `GET /v1/knowledge/graph`, `POST /v1/knowledge/ingest-document`, `POST /v1/knowledge/ingest-url`, `POST /v1/knowledge/:id/verify`, `POST /v1/evidence/:id/review`
- **Tools**: `GET /v1/tools`, `POST /v1/tools/:tool_id/execute`
- **Domains**: `GET/POST /v1/domains`, `POST /v1/domains/:key/run`
- **Workers & Leases**: `GET /v1/workers`, `GET /v1/workers/summary`, `POST /v1/workers/register`, `POST /v1/workers/:id/heartbeat`, `GET/POST /v1/workers/jobs`, `POST /v1/workers/:id/lease`, `POST /v1/workers/:id/complete`
- **Marketplace 2.0**: `GET/POST /v1/marketplace`, `POST /v1/marketplace/:id/review`, `POST/DELETE /v1/marketplace/:id/install`, `GET/POST /v1/marketplace/:id/reviews`
- **Memory**: `GET/POST /v1/memory`, `DELETE /v1/memory/:id`
- **Security & UICP**: `GET/POST /v1/security/keys`, `DELETE /v1/security/keys/:id`, `POST /v1/security/scan-prompt`, `POST /v1/uicp/validate`, `POST /v1/uicp/sign`
