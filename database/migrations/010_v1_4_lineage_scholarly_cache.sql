-- IUIN v1.4 PostgreSQL Migration
-- Adds claim-level knowledge lineage edges (SUPPORTS / CONTRADICTS / SUPERSEDES),
-- persistent scholarly API response cache with TTL, and automated re-verification policies & runs.

CREATE TABLE IF NOT EXISTS knowledge_lineage_edges (
    edge_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    source_record_id TEXT NOT NULL,
    source_claim_id TEXT,
    source_claim_text TEXT NOT NULL DEFAULT '',
    target_record_id TEXT,
    target_claim_id TEXT,
    target_uri TEXT,
    target_claim_text TEXT NOT NULL DEFAULT '',
    relation_type TEXT NOT NULL CHECK (relation_type IN ('SUPPORTS', 'CONTRADICTS', 'SUPERSEDES')),
    confidence DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    rationale TEXT NOT NULL DEFAULT '',
    verification_id TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_lineage_tenant_source ON knowledge_lineage_edges (tenant_id, source_record_id);
CREATE INDEX IF NOT EXISTS idx_pg_lineage_tenant_target ON knowledge_lineage_edges (tenant_id, target_record_id);
CREATE INDEX IF NOT EXISTS idx_pg_lineage_tenant_rel ON knowledge_lineage_edges (tenant_id, relation_type, created_at DESC);

CREATE TABLE IF NOT EXISTS scholarly_cache (
    cache_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    lookup_kind TEXT NOT NULL,
    query_or_id TEXT NOT NULL,
    payload_json JSONB NOT NULL,
    status_code INTEGER,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_pg_scholarly_cache_exp ON scholarly_cache (expires_at);

CREATE TABLE IF NOT EXISTS reverification_policies (
    policy_id TEXT PRIMARY KEY,
    tenant_id TEXT UNIQUE NOT NULL,
    stale_after_hours INTEGER NOT NULL DEFAULT 168,
    reverify_interval_minutes INTEGER NOT NULL DEFAULT 60,
    max_records_per_run INTEGER NOT NULL DEFAULT 25,
    auto_reverify_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ground_scholarly BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reverification_runs (
    run_id TEXT PRIMARY KEY,
    tenant_id TEXT,
    actor_id TEXT NOT NULL,
    dry_run BOOLEAN NOT NULL DEFAULT FALSE,
    checked_count INTEGER NOT NULL DEFAULT 0,
    updated_count INTEGER NOT NULL DEFAULT 0,
    contradicted_count INTEGER NOT NULL DEFAULT 0,
    superseded_count INTEGER NOT NULL DEFAULT 0,
    edges_created INTEGER NOT NULL DEFAULT 0,
    details_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    started_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pg_reverify_runs_tenant ON reverification_runs (tenant_id, completed_at DESC);
