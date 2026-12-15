-- IUIN Production Cluster Migration 002: Runtime State, Atomic Worker Leases, RBAC & Knowledge JSONB
-- Complements 001_postgres_pgvector.sql

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE knowledge_embeddings
    ADD COLUMN IF NOT EXISTS data_json JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_knowledge_embeddings_content_hash
    ON knowledge_embeddings (content_hash);

CREATE INDEX IF NOT EXISTS idx_knowledge_embeddings_domain
    ON knowledge_embeddings (domain);

CREATE TABLE IF NOT EXISTS node_connections (
    connection_id TEXT PRIMARY KEY,
    source_node_id TEXT NOT NULL,
    target_node_id TEXT NOT NULL,
    relation_type TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workers (
    worker_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    has_gpu BOOLEAN NOT NULL DEFAULT FALSE,
    data_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS worker_jobs (
    job_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    status TEXT NOT NULL,
    require_gpu BOOLEAN NOT NULL DEFAULT FALSE,
    assigned_worker_id TEXT,
    lease_expires_at TIMESTAMPTZ,
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_worker_jobs_queue
    ON worker_jobs (status, require_gpu, updated_at ASC);

CREATE TABLE IF NOT EXISTS worker_executions (
    execution_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    worker_id TEXT,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
    key_id TEXT PRIMARY KEY,
    key_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    label TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS uicp_seen (
    seq BIGSERIAL PRIMARY KEY,
    message_id TEXT UNIQUE NOT NULL,
    seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS models (
    model_id TEXT PRIMARY KEY,
    data_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS domains (
    domain_key TEXT PRIMARY KEY,
    data_json JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_listings (
    listing_id TEXT PRIMARY KEY,
    data_json JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_installs (
    listing_id TEXT PRIMARY KEY,
    data_json JSONB NOT NULL,
    installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS marketplace_reviews (
    review_id TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memory_entries (
    memory_id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    key_name TEXT NOT NULL,
    data_json JSONB NOT NULL,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reproducibility_records (
    task_id TEXT PRIMARY KEY,
    data_json JSONB NOT NULL
);
