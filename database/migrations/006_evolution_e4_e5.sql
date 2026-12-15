-- IUIN Evolution Stage E4 Migration 006:
-- Federated UICP 0.2 Ed25519 Node Keys, Multi-Source NLI Verifications, Retention & Tenant Purge

CREATE TABLE IF NOT EXISTS node_signing_keys (
    key_id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    algorithm TEXT NOT NULL DEFAULT 'Ed25519',
    public_key_pem TEXT NOT NULL,
    private_key_wrapped TEXT,
    fingerprint_sha256 TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    version INTEGER NOT NULL DEFAULT 1,
    expires_at TIMESTAMPTZ,
    rotated_from_key_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_node_signing_keys_node ON node_signing_keys (node_id, tenant_id, status);

CREATE TABLE IF NOT EXISTS nli_multi_verifications (
    multi_id TEXT PRIMARY KEY,
    claim_id TEXT,
    record_id TEXT,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    claim_text TEXT NOT NULL,
    consensus_label TEXT NOT NULL,
    aggregate_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    average_citation_quality DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    has_conflict BOOLEAN NOT NULL DEFAULT FALSE,
    recommended_status TEXT NOT NULL,
    sources_count INTEGER NOT NULL DEFAULT 0,
    sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nli_multi_tenant_created ON nli_multi_verifications (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS retention_policies (
    policy_id TEXT PRIMARY KEY,
    tenant_id TEXT UNIQUE NOT NULL,
    tasks_ttl_days INTEGER NOT NULL DEFAULT 90,
    audit_ttl_days INTEGER NOT NULL DEFAULT 365,
    nli_ttl_days INTEGER NOT NULL DEFAULT 180,
    memory_ttl_days INTEGER NOT NULL DEFAULT 30,
    artifacts_ttl_days INTEGER NOT NULL DEFAULT 90,
    sandbox_ttl_days INTEGER NOT NULL DEFAULT 30,
    auto_purge_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS retention_runs (
    run_id TEXT PRIMARY KEY,
    tenant_id TEXT,
    actor_id TEXT NOT NULL,
    dry_run BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_counts_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
