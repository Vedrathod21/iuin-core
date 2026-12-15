-- IUIN Evolution Stage E1-E3 Migration 005:
-- Hash-Chained Audit Ledger (E1) + Persistent Model Hub Telemetry (E2)

ALTER TABLE audit_events
    ADD COLUMN IF NOT EXISTS prev_hash TEXT,
    ADD COLUMN IF NOT EXISTS event_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_events_hash ON audit_events (event_hash);

CREATE TABLE IF NOT EXISTS model_telemetry (
    telemetry_id TEXT PRIMARY KEY,
    model_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    task_id TEXT,
    provider TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    success BOOLEAN NOT NULL DEFAULT TRUE,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_telemetry_model_created ON model_telemetry (model_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_model_telemetry_task ON model_telemetry (task_id);
