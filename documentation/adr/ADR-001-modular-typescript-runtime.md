# ADR-001: Modular TypeScript / Node.js 22 Core Runtime

- **Decision ID:** ADR-001
- **Date:** 2026-12-15
- **Review Status:** Accepted (Active Baseline)

## Problem
Deliver an extensible, production-hardened IUIN backend supporting Express REST APIs, UAMIE v1.0, DOCX/PDF export, UICP protocol validation, and a multi-view Control Center UI within a single portable runtime.

## Context
While the Blueprint lists Python + FastAPI + Next.js as long-term stack options, the active `iuin-core` codebase was migrated to TypeScript and Express on Node.js 22 with server-rendered Control Center views and binary document exporters.

## Options Considered
1. Rewrite the application back to separate Python FastAPI + Next.js + PostgreSQL + Redis containers.
2. Standardize on a modular TypeScript monolith (`src/*.ts`) separated into clean service boundaries, paired with a zero-dependency Python SDK (`sdk/iuin_sdk.py`) for Python AI/ML ecosystem interoperability.

## Selected Approach
Option 2: Modular TypeScript / Express core with clear subsystem boundaries (`orchestrator`, `modelHub`, `agents`, `workflows`, `knowledge`, `verification`, `distributed`, `tools`, `marketplace`, `memory`, `uicp`, `security`) plus TypeScript and Python SDKs.

## Consequences
- Zero-build-friction single-container startup (`port 3000`) and fast Vitest + Supertest integration testing.
- Independent Python or GPU worker nodes remain seamlessly connectable over REST and `/v1/workers/:id/lease`.
