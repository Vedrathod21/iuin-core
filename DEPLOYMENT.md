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

## Docker Deployment
```bash
docker compose up --build -d
curl http://localhost:3000/ready
```

## Backups
Export a consistent JSON snapshot of tasks, nodes, knowledge, workflows, and models via:
`GET /v1/admin/backup` (requires `admin` role).
