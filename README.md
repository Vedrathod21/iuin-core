# IUIN Core v0.3

**Infinity Universal Intelligence Network**  
**Cloud Dynasty** branded · **Phases 1–7 active**

> Beyond Boundaries. Beyond Time.

## Phase Status

| Phase | Scope | Status |
|-------|--------|--------|
| 1 | Multi-model collaborative research | ✅ |
| 2 | Node registry, UICP 0.1, capabilities, auth | ✅ |
| 3 | Planning & research agents, decomposition | ✅ |
| 4 | Knowledge store + evidence stubs | ✅ |
| 5 | Domain nodes (Interior, Cafe, Logic) + cross-domain | ✅ |
| 6 | Worker pool, scheduler, resource accounting, recovery | ✅ (simulated) |
| 7 | Marketplace catalog + Python SDK stub | ✅ (baseline) |

## Quick Start

```bash
pip install -r requirements.txt
PYTHONPATH=. python demo.py
uvicorn app.main:app --reload   # http://localhost:8000/docs
pytest -v                       # 39 tests
```

## Notable Endpoints

- `POST /v1/tasks` — full pipeline (models + agents + domains + distributed + knowledge)
- `GET /v1/domains` · `POST /v1/domains/{key}/run`
- `GET /v1/workers` · `GET /v1/workers/summary`
- `GET /v1/marketplace`
- SDK sketch: `sdk/iuin_sdk.py`

## Limitations

- Domain outputs are conceptual prototypes (not certified designs)
- Workers are in-process simulations (not real remote GPU cluster)
- Marketplace is local catalog (not public network)
- All claims remain **UNVERIFIED**

## Brand

Cloud Dynasty · IUIN  
Built on Vision. United by Purpose. Defined by Infinity.


## Phase 8.1 — Infrastructure Foundation (implemented)

This increment hardens the existing prototype without replacing Phases 1–7:

- Environment-driven API-key configuration; no hardcoded development secret.
- Optional local-development authentication and fail-closed API-key enforcement when `REQUIRE_API_KEY=true`.
- Configurable CORS origins (set `CORS_ORIGINS` as a JSON array).
- `/ready` process-readiness endpoint (does not yet claim database or queue readiness).
- Non-root Docker runtime, read-only container filesystem, dropped Linux capabilities, and a container healthcheck.
- `.dockerignore` and updated `.env.example`.

### Local configuration

Copy `.env.example` to `.env` for local configuration. For a shared deployment, set a strong unique `API_KEY`, set `REQUIRE_API_KEY=true`, and restrict `CORS_ORIGINS` to trusted frontend origins. Never commit `.env`.

### Phase 8.1 scope boundary

PostgreSQL persistence, Redis/message broker, migrations, remote worker agents, TLS/ingress, and production identity/RBAC are not implemented in this increment. They require dedicated follow-on milestones and integration tests. Worker pool and knowledge store remain in-process prototype implementations.
