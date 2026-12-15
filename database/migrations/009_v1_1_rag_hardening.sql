-- IUIN v1.1-A / v1.1-B / v1.2 PostgreSQL Migration
-- Adds API key scopes & expiration, OIDC anti-replay tables, hybrid tsvector + GIN RAG index,
-- multi-tenant isolation on knowledge_embeddings, and autonomous critique_sessions persistence.

ALTER TABLE api_keys
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS scopes_json JSONB NOT NULL DEFAULT '["*"]'::jsonb,
    ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS oidc_auth_states (
    state TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    nonce TEXT NOT NULL,
    code_verifier TEXT,
    redirect_uri TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_oidc_states_exp ON oidc_auth_states (expires_at);

CREATE TABLE IF NOT EXISTS oidc_used_nonces (
    nonce_key TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE knowledge_embeddings
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';

ALTER TABLE knowledge_embeddings
    ADD COLUMN IF NOT EXISTS search_tsv tsvector
    GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            coalesce(title, '') || ' ' || coalesce(domain, '') || ' ' || coalesce(data_json->>'content', '')
        )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_pg_knowledge_tenant ON knowledge_embeddings (tenant_id, domain);
CREATE INDEX IF NOT EXISTS idx_pg_knowledge_tsv ON knowledge_embeddings USING GIN (search_tsv);

CREATE TABLE IF NOT EXISTS critique_sessions (
    session_id TEXT PRIMARY KEY,
    task_id TEXT,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    current_round INTEGER NOT NULL DEFAULT 0,
    final_consensus_score DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_critique_tenant ON critique_sessions (tenant_id, updated_at DESC);
