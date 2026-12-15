-- IUIN v1.0-A / v1.0-C PostgreSQL Migration
-- Adds authoritative Postgres persistence for Marketplace 2.0, Ed25519 publisher keys,
-- Scoped Memory Intelligence, and custom Domain Intelligence modules.

CREATE TABLE IF NOT EXISTS marketplace_listings (
    listing_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    listing_type TEXT NOT NULL DEFAULT 'agent',
    status TEXT NOT NULL DEFAULT 'published',
    security_review TEXT NOT NULL DEFAULT 'pending',
    publisher TEXT NOT NULL DEFAULT 'community',
    signature_status TEXT NOT NULL DEFAULT 'unsigned',
    data_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE marketplace_listings
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS listing_type TEXT NOT NULL DEFAULT 'agent',
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published',
    ADD COLUMN IF NOT EXISTS security_review TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS publisher TEXT NOT NULL DEFAULT 'community',
    ADD COLUMN IF NOT EXISTS signature_status TEXT NOT NULL DEFAULT 'unsigned',
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_pg_marketplace_type_status ON marketplace_listings(listing_type, status);

CREATE TABLE IF NOT EXISTS marketplace_publisher_keys (
    pub_key_id TEXT PRIMARY KEY,
    publisher_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    algorithm TEXT NOT NULL DEFAULT 'Ed25519',
    public_key_pem TEXT NOT NULL,
    fingerprint_sha256 TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_pg_mkt_pub_keys ON marketplace_publisher_keys(publisher_id, status);

CREATE TABLE IF NOT EXISTS marketplace_installs (
    listing_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    data_json JSONB NOT NULL,
    installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE marketplace_installs
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';

CREATE TABLE IF NOT EXISTS marketplace_reviews (
    review_id TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE marketplace_reviews
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS idx_pg_mkt_reviews ON marketplace_reviews(listing_id, created_at DESC);

CREATE TABLE IF NOT EXISTS memory_entries (
    memory_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    scope TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    key_name TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE memory_entries
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS idx_pg_memory_scope_owner ON memory_entries(tenant_id, scope, owner_id);

CREATE TABLE IF NOT EXISTS custom_domains (
    domain_key TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'default',
    data_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
