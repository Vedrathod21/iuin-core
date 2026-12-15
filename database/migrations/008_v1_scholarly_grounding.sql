-- IUIN v1.0-D PostgreSQL Migration
-- Adds scholarly_json grounding metadata to nli_verifications

ALTER TABLE nli_verifications
    ADD COLUMN IF NOT EXISTS scholarly_json JSONB;
