-- IUIN Production Cluster Migration 004:
-- Track 3 (Phase 12.2 & 13.2): Neural Embeddings Metadata, NLI Citation Verifications, S3 Artifacts

ALTER TABLE knowledge_embeddings
    ADD COLUMN IF NOT EXISTS embedding_provider TEXT NOT NULL DEFAULT 'local_hash',
    ADD COLUMN IF NOT EXISTS embedding_model TEXT NOT NULL DEFAULT 'feature-hash-128d',
    ADD COLUMN IF NOT EXISTS raw_dimensions INTEGER NOT NULL DEFAULT 128,
    ADD COLUMN IF NOT EXISTS neo4j_synced_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS nli_verifications (
    verification_id TEXT PRIMARY KEY,
    claim_id TEXT,
    record_id TEXT,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    claim_text TEXT NOT NULL,
    evidence_text TEXT NOT NULL,
    source_uri TEXT,
    label TEXT NOT NULL,
    confidence DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    citation_reachable BOOLEAN,
    citation_status_code INTEGER,
    method TEXT NOT NULL,
    rationale TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nli_verif_tenant_created ON nli_verifications (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_nli_verif_record ON nli_verifications (record_id);

CREATE TABLE IF NOT EXISTS artifacts (
    artifact_id TEXT PRIMARY KEY,
    task_id TEXT,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    kind TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    byte_size BIGINT NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL,
    storage_backend TEXT NOT NULL DEFAULT 'local',
    s3_bucket TEXT,
    s3_key TEXT,
    local_path TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_artifacts_tenant_created ON artifacts (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifacts_task ON artifacts (task_id);
