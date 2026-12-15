-- IUIN Production Cluster Migration 003:
-- Track 1 (Phase 8.2-8.5 & 21.2): Full PostgreSQL Nodes/Tasks/Workflows/Audit, OIDC/JWT Auth, Multi-Tenant Isolation
-- Track 2 (Phase 14.2 & 15.2): Worker Dead-Letter Queue (DLQ) & Sandboxed Plugin Executions

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS org_id TEXT UNIQUE,
    ADD COLUMN IF NOT EXISTS slug TEXT UNIQUE,
    ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'community';

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS user_id TEXT UNIQUE,
    ADD COLUMN IF NOT EXISTS org_id TEXT,
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS password_hash TEXT,
    ADD COLUMN IF NOT EXISTS oidc_subject TEXT,
    ADD COLUMN IF NOT EXISTS oidc_provider TEXT;

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users (tenant_id);
CREATE INDEX IF NOT EXISTS idx_users_oidc ON users (oidc_provider, oidc_subject);

ALTER TABLE nodes
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS data_json JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_nodes_tenant ON nodes (tenant_id);

ALTER TABLE node_connections
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';

ALTER TABLE tasks
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS report_json JSONB;

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_created ON tasks (tenant_id, created_at DESC);

ALTER TABLE workflow_checkpoints
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';

CREATE INDEX IF NOT EXISTS idx_workflows_tenant ON workflow_checkpoints (tenant_id, updated_at DESC);

ALTER TABLE audit_events
    ADD COLUMN IF NOT EXISTS event_id TEXT,
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS data_json JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_event_id ON audit_events (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_events (tenant_id, created_at DESC);

ALTER TABLE worker_jobs
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 3;

CREATE INDEX IF NOT EXISTS idx_worker_jobs_tenant ON worker_jobs (tenant_id, status);

ALTER TABLE api_keys
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';

CREATE TABLE IF NOT EXISTS oidc_providers (
    provider_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    issuer_url TEXT NOT NULL,
    client_id TEXT NOT NULL,
    authorization_endpoint TEXT,
    token_endpoint TEXT,
    jwks_uri TEXT,
    public_jwks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    default_role TEXT NOT NULL DEFAULT 'operator',
    org_id TEXT NOT NULL DEFAULT 'org-default',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS worker_dlq (
    dlq_id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    reason TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_worker_dlq_tenant_failed ON worker_dlq (tenant_id, failed_at DESC);

CREATE TABLE IF NOT EXISTS plugin_executions (
    exec_id TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    actor_id TEXT NOT NULL,
    sandbox_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    result_json JSONB,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plugin_exec_tenant ON plugin_executions (tenant_id, created_at DESC);
