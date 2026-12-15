# ADR-002: Embedded SQLite WAL Persistence with Versioned Migrations

- **Decision ID:** ADR-002
- **Date:** 2026-12-15
- **Review Status:** Accepted (Active Baseline)

## Problem
Eliminate volatile in-memory state loss across tasks, nodes, knowledge records, workflows, audit events, and RBAC keys without requiring external database servers for single-node deployments.

## Context
Node.js `v22` ships with built-in `node:sqlite` (`DatabaseSync`), removing fragile C++ native addon compilation while supporting Write-Ahead Logging (WAL) and `:memory:` test isolation.

## Options Considered
1. Require external PostgreSQL + Redis + Neo4j for every local run and test.
2. Use built-in `node:sqlite` WAL (`src/storage.ts`) with explicit `schema_migrations` versioning (`v1`, `v2`), while preserving clean adapter boundaries for future PostgreSQL/`pgvector`/Neo4j scale-out.

## Selected Approach
Option 2: Embedded SQLite WAL as default durable storage (`IUIN_DB_PATH` configurable), plus explicit JSON backup export (`/v1/admin/backup`).

## Consequences
- Every task, UICP replay guard entry, workflow checkpoint, and RBAC key survives process restarts immediately.
- Multi-host horizontal write scaling later requires swapping `src/storage.ts` to PostgreSQL + Redis.
