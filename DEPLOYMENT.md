# IUIN Deployment Guide

## Environment Variables
Configure via environment or `.env` (never commit `.env`):
- `DEFAULT_APP_PORT=3000`
- `ENVIRONMENT=production`
- `REQUIRE_API_KEY=true`
- `API_KEY=<strong-random-admin-key>`
- `UICP_SIGNING_SECRET=<strong-random-hmac-secret>`
- `GEMINI_API_KEY=<optional-server-side-gemini-key>`
- `CORS_ORIGINS=["https://your-trusted-origin.example"]`
- `IUIN_DB_PATH=/app/data/iuin.sqlite`
- `REQUIRE_SIGNED_PLUGINS=true` (optional strict Ed25519 Marketplace supply-chain policy)
- `SANDBOX_RUNNER_URL=http://sandbox-runner:8080/exec` (optional remote container WASM runner)

## Docker & Full Cluster Deployment
```bash
# Single-node container
docker compose up --build -d
curl http://localhost:3000/ready

# Full cluster (Postgres/pgvector, Redis, Neo4j, MinIO S3)
docker compose -f docker-compose.cluster.yml up --build -d
npm run verify:cluster
```

## Backups
Export a consistent JSON snapshot of tasks, nodes, knowledge, workflows, and models via:
`GET /v1/admin/backup` (requires `admin` role).
