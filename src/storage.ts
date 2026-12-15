import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;
let externalPostgresStatusHook: (() => { active: boolean; pool_ready: boolean }) | null = null;

export function registerPostgresStatusHook(fn: () => { active: boolean; pool_ready: boolean }) {
  externalPostgresStatusHook = fn;
}

function resolveDbPath(): string {
  const configured = process.env.IUIN_DB_PATH?.trim();
  if (configured) return configured;
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'iuin-data', 'iuin.sqlite');
  }
  return path.resolve(process.cwd(), 'data', 'iuin.sqlite');
}

export function getDb(): DatabaseSync {
  const targetPath = resolveDbPath();
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(targetPath);
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function resetDbForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors during test reset
    }
  }
  dbInstance = null;
  currentDbPath = null;
}

function ensureColumn(db: DatabaseSync, table: string, column: string, colType: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${colType};`);
  }
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>();
  const rows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  for (const r of rows) {
    applied.add(r.version);
  }

  const migrations: Array<{ version: number; name: string; run: (db: DatabaseSync) => void }> = [
    {
      version: 1,
      name: 'phase8_core_persistence',
      run: (d) =>
        d.exec(`
          CREATE TABLE IF NOT EXISTS tasks (
            task_id TEXT PRIMARY KEY,
            idempotency_key TEXT UNIQUE,
            title TEXT NOT NULL,
            status TEXT NOT NULL,
            report_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS nodes (
            node_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS connections (
            connection_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS knowledge_records (
            record_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS evidence_records (
            evidence_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS reproducibility_records (
            task_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS audit_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT NOT NULL,
            data_json TEXT NOT NULL,
            timestamp TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS uicp_seen (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            message_id TEXT UNIQUE NOT NULL,
            seen_at TEXT NOT NULL
          );
        `),
    },
    {
      version: 2,
      name: 'phases9_22_ecosystem_tables',
      run: (d) =>
        d.exec(`
          CREATE TABLE IF NOT EXISTS models (
            model_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS workflows (
            workflow_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS domains (
            domain_key TEXT PRIMARY KEY,
            data_json TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS marketplace_listings (
            listing_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS marketplace_installs (
            listing_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            installed_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS marketplace_reviews (
            review_id TEXT PRIMARY KEY,
            listing_id TEXT NOT NULL,
            data_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS memory_entries (
            memory_id TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            key_name TEXT NOT NULL,
            data_json TEXT NOT NULL,
            expires_at TEXT,
            created_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS workers (
            worker_id TEXT PRIMARY KEY,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS worker_jobs (
            job_id TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS api_keys (
            key_id TEXT PRIMARY KEY,
            key_hash TEXT NOT NULL,
            role TEXT NOT NULL,
            label TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
          );
        `),
    },
    {
      version: 3,
      name: 'phase8_indexes_and_worker_executions',
      run: (d) => {
        d.exec(`
          CREATE TABLE IF NOT EXISTS worker_executions (
            execution_id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_worker_executions_task ON worker_executions(task_id);
          CREATE INDEX IF NOT EXISTS idx_worker_jobs_status ON worker_jobs(status, updated_at);
        `);

        ensureColumn(d, 'knowledge_records', 'content_hash', 'TEXT');
        ensureColumn(d, 'knowledge_records', 'title_lower', 'TEXT');
        ensureColumn(d, 'knowledge_records', 'domain', 'TEXT');

        d.exec(`
          CREATE INDEX IF NOT EXISTS idx_knowledge_content_hash ON knowledge_records(content_hash);
          CREATE INDEX IF NOT EXISTS idx_knowledge_title_lower ON knowledge_records(title_lower);
          CREATE INDEX IF NOT EXISTS idx_knowledge_domain ON knowledge_records(domain);
        `);

        // Backfill indexed metadata columns for any existing knowledge rows
        const existingRows = d
          .prepare('SELECT record_id, data_json FROM knowledge_records WHERE content_hash IS NULL OR domain IS NULL')
          .all() as Array<{ record_id: string; data_json: string }>;
        const upd = d.prepare(
          'UPDATE knowledge_records SET content_hash = ?, title_lower = ?, domain = ? WHERE record_id = ?'
        );
        for (const r of existingRows) {
          try {
            const parsed = JSON.parse(r.data_json);
            upd.run(
              parsed.metadata?.content_hash || null,
              typeof parsed.title === 'string' ? parsed.title.toLowerCase() : null,
              parsed.domain || 'general',
              r.record_id
            );
          } catch {
            // ignore malformed rows during backfill
          }
        }
      },
    },
    {
      version: 4,
      name: 'track1_track2_auth_tenants_dlq_sandbox',
      run: (d) => {
        ensureColumn(d, 'tasks', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'nodes', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'connections', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'workflows', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'audit_events', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'worker_jobs', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'api_keys', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");
        ensureColumn(d, 'marketplace_listings', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");

        d.exec(`
          CREATE INDEX IF NOT EXISTS idx_tasks_tenant ON tasks(tenant_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_nodes_tenant ON nodes(tenant_id);
          CREATE INDEX IF NOT EXISTS idx_workflows_tenant ON workflows(tenant_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_events(tenant_id, id DESC);
          CREATE INDEX IF NOT EXISTS idx_worker_jobs_tenant ON worker_jobs(tenant_id, status);

          CREATE TABLE IF NOT EXISTS organizations (
            org_id TEXT PRIMARY KEY,
            slug TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            plan TEXT NOT NULL DEFAULT 'community',
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS users (
            user_id TEXT PRIMARY KEY,
            email TEXT UNIQUE NOT NULL,
            display_name TEXT NOT NULL,
            password_hash TEXT,
            role TEXT NOT NULL DEFAULT 'readonly',
            org_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL,
            oidc_subject TEXT,
            oidc_provider TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
          CREATE INDEX IF NOT EXISTS idx_users_oidc ON users(oidc_provider, oidc_subject);

          CREATE TABLE IF NOT EXISTS oidc_providers (
            provider_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            issuer_url TEXT NOT NULL,
            client_id TEXT NOT NULL,
            authorization_endpoint TEXT,
            token_endpoint TEXT,
            jwks_uri TEXT,
            public_jwks_json TEXT NOT NULL DEFAULT '[]',
            default_role TEXT NOT NULL DEFAULT 'operator',
            org_id TEXT NOT NULL DEFAULT 'org-default',
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS revoked_tokens (
            jti TEXT PRIMARY KEY,
            expires_at TEXT NOT NULL,
            revoked_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS worker_dlq (
            dlq_id TEXT PRIMARY KEY,
            job_id TEXT NOT NULL,
            task_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            reason TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            failed_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_worker_dlq_tenant ON worker_dlq(tenant_id, failed_at DESC);

          CREATE TABLE IF NOT EXISTS plugin_executions (
            exec_id TEXT PRIMARY KEY,
            listing_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            actor_id TEXT NOT NULL,
            sandbox_mode TEXT NOT NULL,
            status TEXT NOT NULL,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            result_json TEXT,
            error TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_plugin_exec_tenant ON plugin_executions(tenant_id, created_at DESC);

          INSERT OR IGNORE INTO organizations (org_id, slug, name, plan, created_at)
          VALUES ('org-default', 'default', 'Cloud Dynasty Core', 'enterprise', '${new Date().toISOString()}');
        `);
      },
    },
    {
      version: 5,
      name: 'track3_neural_rag_nli_s3_artifacts',
      run: (d) => {
        d.exec(`
          CREATE TABLE IF NOT EXISTS nli_verifications (
            verification_id TEXT PRIMARY KEY,
            claim_id TEXT,
            record_id TEXT,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            claim_text TEXT NOT NULL,
            evidence_text TEXT NOT NULL,
            source_uri TEXT,
            label TEXT NOT NULL,
            confidence REAL NOT NULL DEFAULT 0.0,
            citation_reachable INTEGER,
            citation_status_code INTEGER,
            method TEXT NOT NULL,
            rationale TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_nli_verif_tenant ON nli_verifications(tenant_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_nli_verif_record ON nli_verifications(record_id);

          CREATE TABLE IF NOT EXISTS artifacts (
            artifact_id TEXT PRIMARY KEY,
            task_id TEXT,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            kind TEXT NOT NULL,
            filename TEXT NOT NULL,
            content_type TEXT NOT NULL,
            byte_size INTEGER NOT NULL DEFAULT 0,
            sha256 TEXT NOT NULL,
            storage_backend TEXT NOT NULL DEFAULT 'local',
            s3_bucket TEXT,
            s3_key TEXT,
            local_path TEXT,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_artifacts_tenant ON artifacts(tenant_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_artifacts_task ON artifacts(task_id);
        `);
      },
    },
    {
      version: 6,
      name: 'evolution_e1_e2_audit_chain_and_model_telemetry',
      run: (d) => {
        ensureColumn(d, 'audit_events', 'prev_hash', 'TEXT');
        ensureColumn(d, 'audit_events', 'event_hash', 'TEXT');
        d.exec(`
          CREATE INDEX IF NOT EXISTS idx_audit_event_hash ON audit_events(event_hash);

          CREATE TABLE IF NOT EXISTS model_telemetry (
            telemetry_id TEXT PRIMARY KEY,
            model_id TEXT NOT NULL,
            node_id TEXT NOT NULL,
            task_id TEXT,
            provider TEXT NOT NULL,
            latency_ms INTEGER NOT NULL DEFAULT 0,
            prompt_tokens INTEGER NOT NULL DEFAULT 0,
            completion_tokens INTEGER NOT NULL DEFAULT 0,
            estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
            success INTEGER NOT NULL DEFAULT 1,
            error TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_model_telemetry_model ON model_telemetry(model_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_model_telemetry_task ON model_telemetry(task_id);
        `);
      },
    },
    {
      version: 7,
      name: 'evolution_e4_uicp_ed25519_multi_nli_retention',
      run: (d) => {
        d.exec(`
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
            expires_at TEXT,
            rotated_from_key_id TEXT,
            created_at TEXT NOT NULL,
            revoked_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_node_signing_keys_node ON node_signing_keys(node_id, tenant_id, status);

          CREATE TABLE IF NOT EXISTS nli_multi_verifications (
            multi_id TEXT PRIMARY KEY,
            claim_id TEXT,
            record_id TEXT,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            claim_text TEXT NOT NULL,
            consensus_label TEXT NOT NULL,
            aggregate_confidence REAL NOT NULL DEFAULT 0.0,
            average_citation_quality REAL NOT NULL DEFAULT 0.0,
            has_conflict INTEGER NOT NULL DEFAULT 0,
            recommended_status TEXT NOT NULL,
            sources_count INTEGER NOT NULL DEFAULT 0,
            sources_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_nli_multi_tenant ON nli_multi_verifications(tenant_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS retention_policies (
            policy_id TEXT PRIMARY KEY,
            tenant_id TEXT UNIQUE NOT NULL,
            tasks_ttl_days INTEGER NOT NULL DEFAULT 90,
            audit_ttl_days INTEGER NOT NULL DEFAULT 365,
            nli_ttl_days INTEGER NOT NULL DEFAULT 180,
            memory_ttl_days INTEGER NOT NULL DEFAULT 30,
            artifacts_ttl_days INTEGER NOT NULL DEFAULT 90,
            sandbox_ttl_days INTEGER NOT NULL DEFAULT 30,
            auto_purge_enabled INTEGER NOT NULL DEFAULT 1,
            last_run_at TEXT,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS retention_runs (
            run_id TEXT PRIMARY KEY,
            tenant_id TEXT,
            actor_id TEXT NOT NULL,
            dry_run INTEGER NOT NULL DEFAULT 0,
            deleted_counts_json TEXT NOT NULL DEFAULT '{}',
            started_at TEXT NOT NULL,
            completed_at TEXT NOT NULL
          );
        `);
      },
    },
    {
      version: 8,
      name: 'v1_marketplace_publisher_keys',
      run: (db) => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS marketplace_publisher_keys (
            pub_key_id TEXT PRIMARY KEY,
            publisher_id TEXT NOT NULL,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            algorithm TEXT NOT NULL DEFAULT 'Ed25519',
            public_key_pem TEXT NOT NULL,
            fingerprint_sha256 TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL,
            revoked_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_mkt_pub_keys ON marketplace_publisher_keys(publisher_id, status);
        `);
      },
    },
    {
      version: 9,
      name: 'v1_d_scholarly_grounding',
      run: (db) => {
        ensureColumn(db, 'nli_verifications', 'scholarly_json', 'TEXT');
      },
    },
    {
      version: 10,
      name: 'v1_1_rag_auth_critique_hardening',
      run: (d) => {
        ensureColumn(d, 'api_keys', 'expires_at', 'TEXT');
        ensureColumn(d, 'api_keys', 'scopes_json', "TEXT NOT NULL DEFAULT '[\"*\"]'");
        ensureColumn(d, 'api_keys', 'last_used_at', 'TEXT');

        ensureColumn(d, 'knowledge_records', 'tenant_id', "TEXT NOT NULL DEFAULT 'default'");

        d.exec(`
          CREATE TABLE IF NOT EXISTS oidc_auth_states (
            state TEXT PRIMARY KEY,
            provider_id TEXT NOT NULL,
            nonce TEXT NOT NULL,
            code_verifier TEXT,
            redirect_uri TEXT,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_oidc_states_exp ON oidc_auth_states(expires_at);

          CREATE TABLE IF NOT EXISTS oidc_used_nonces (
            nonce_key TEXT PRIMARY KEY,
            expires_at TEXT NOT NULL,
            used_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_knowledge_tenant ON knowledge_records(tenant_id, domain);

          CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
            record_id UNINDEXED,
            tenant_id UNINDEXED,
            domain UNINDEXED,
            title,
            content,
            claims_text,
            tokenize='porter unicode61'
          );

          CREATE TABLE IF NOT EXISTS critique_sessions (
            session_id TEXT PRIMARY KEY,
            task_id TEXT,
            tenant_id TEXT NOT NULL DEFAULT 'default',
            title TEXT NOT NULL,
            status TEXT NOT NULL,
            current_round INTEGER NOT NULL DEFAULT 0,
            final_consensus_score REAL NOT NULL DEFAULT 0.0,
            data_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_critique_tenant ON critique_sessions(tenant_id, updated_at DESC);
        `);

        const existingKnowledge = d
          .prepare('SELECT record_id, data_json FROM knowledge_records')
          .all() as Array<{ record_id: string; data_json: string }>;
        const updTenant = d.prepare('UPDATE knowledge_records SET tenant_id = ? WHERE record_id = ?');
        const delFts = d.prepare('DELETE FROM knowledge_fts WHERE record_id = ?');
        const insFts = d.prepare(
          'INSERT INTO knowledge_fts (record_id, tenant_id, domain, title, content, claims_text) VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const row of existingKnowledge) {
          try {
            const parsed = JSON.parse(row.data_json);
            const tid = String(parsed?.metadata?.tenant_id || 'default');
            const domain = String(parsed?.domain || 'general');
            const title = String(parsed?.title || '');
            const content = String(parsed?.content || '');
            const claimsText = Array.isArray(parsed?.claims)
              ? parsed.claims.map((c: any) => String(c?.statement || '')).join(' ')
              : '';
            updTenant.run(tid, row.record_id);
            delFts.run(row.record_id);
            insFts.run(row.record_id, tid, domain, title, content, claimsText);
          } catch {
            // ignore malformed records during backfill
          }
        }
      },
    },
    {
      version: 11,
      name: 'v1_4_lineage_scholarly_cache',
      run: (d) => {
        d.exec(`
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
            relation_type TEXT NOT NULL,
            confidence REAL NOT NULL DEFAULT 1.0,
            rationale TEXT NOT NULL DEFAULT '',
            verification_id TEXT,
            version INTEGER NOT NULL DEFAULT 1,
            created_by TEXT NOT NULL DEFAULT 'system',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_lineage_tenant_source ON knowledge_lineage_edges(tenant_id, source_record_id);
          CREATE INDEX IF NOT EXISTS idx_lineage_tenant_target ON knowledge_lineage_edges(tenant_id, target_record_id);
          CREATE INDEX IF NOT EXISTS idx_lineage_tenant_rel ON knowledge_lineage_edges(tenant_id, relation_type, created_at DESC);

          CREATE TABLE IF NOT EXISTS scholarly_cache (
            cache_key TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            lookup_kind TEXT NOT NULL,
            query_or_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status_code INTEGER,
            fetched_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            hit_count INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_scholarly_cache_exp ON scholarly_cache(expires_at);

          CREATE TABLE IF NOT EXISTS reverification_policies (
            policy_id TEXT PRIMARY KEY,
            tenant_id TEXT UNIQUE NOT NULL,
            stale_after_hours INTEGER NOT NULL DEFAULT 168,
            reverify_interval_minutes INTEGER NOT NULL DEFAULT 60,
            max_records_per_run INTEGER NOT NULL DEFAULT 25,
            auto_reverify_enabled INTEGER NOT NULL DEFAULT 1,
            ground_scholarly INTEGER NOT NULL DEFAULT 1,
            last_run_at TEXT,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS reverification_runs (
            run_id TEXT PRIMARY KEY,
            tenant_id TEXT,
            actor_id TEXT NOT NULL,
            dry_run INTEGER NOT NULL DEFAULT 0,
            checked_count INTEGER NOT NULL DEFAULT 0,
            updated_count INTEGER NOT NULL DEFAULT 0,
            contradicted_count INTEGER NOT NULL DEFAULT 0,
            superseded_count INTEGER NOT NULL DEFAULT 0,
            edges_created INTEGER NOT NULL DEFAULT 0,
            details_json TEXT NOT NULL DEFAULT '[]',
            started_at TEXT NOT NULL,
            completed_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_reverify_runs_tenant ON reverification_runs(tenant_id, completed_at DESC);
        `);
      },
    },
  ];

  const insertMig = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  );

  for (const m of migrations) {
    if (!applied.has(m.version)) {
      m.run(db);
      insertMig.run(m.version, m.name, new Date().toISOString());
    }
  }
}

export function getStorageStatus() {
  const db = getDb();
  const dbPath = resolveDbPath();
  const migs = db
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: number; name: string; applied_at: string }>;

  const count = (table: string): number => {
    const row = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
    return row?.c ?? 0;
  };

  const pgState = externalPostgresStatusHook?.() || { active: false, pool_ready: false };

  return {
    engine: pgState.active ? 'postgresql-pgvector' : 'sqlite-wal',
    sqlite_fallback_active: true,
    postgres_active: pgState.active,
    path: dbPath === ':memory:' ? ':memory:' : path.basename(dbPath),
    postgres_configured: Boolean(process.env.DATABASE_URL?.trim()),
    redis_configured: Boolean(process.env.REDIS_URL?.trim()),
    s3_configured: Boolean(process.env.S3_BUCKET?.trim() && process.env.S3_ACCESS_KEY_ID?.trim()),
    neo4j_configured: Boolean(process.env.NEO4J_URI?.trim()),
    migrations_applied: migs,
    record_counts: {
      tasks: count('tasks'),
      nodes: count('nodes'),
      connections: count('connections'),
      knowledge_records: count('knowledge_records'),
      evidence_records: count('evidence_records'),
      nli_verifications: count('nli_verifications'),
      nli_multi_verifications: count('nli_multi_verifications'),
      artifacts: count('artifacts'),
      audit_events: count('audit_events'),
      workflows: count('workflows'),
      memory_entries: count('memory_entries'),
      models: count('models'),
      model_telemetry: count('model_telemetry'),
      marketplace_listings: count('marketplace_listings'),
      marketplace_publisher_keys: count('marketplace_publisher_keys'),
      worker_executions: count('worker_executions'),
      worker_dlq: count('worker_dlq'),
      plugin_executions: count('plugin_executions'),
      node_signing_keys: count('node_signing_keys'),
      retention_policies: count('retention_policies'),
      critique_sessions: count('critique_sessions'),
      knowledge_lineage_edges: count('knowledge_lineage_edges'),
      scholarly_cache: count('scholarly_cache'),
      reverification_policies: count('reverification_policies'),
      reverification_runs: count('reverification_runs'),
      organizations: count('organizations'),
      users: count('users'),
    },
  };
}

export function exportDatabaseBackupSnapshot(options?: {
  tenant_id?: string;
  scope?: 'tenant' | 'all';
}): Record<string, any> {
  const db = getDb();
  const scope = options?.scope || (options?.tenant_id ? 'tenant' : 'all');
  const tenantId = options?.tenant_id || 'default';
  const tenantScoped = scope === 'tenant';

  const dumpJsonTable = (table: string, col: string = 'data_json', hasTenant: boolean = true) => {
    const rows =
      tenantScoped && hasTenant
        ? (db.prepare(`SELECT ${col} as payload FROM ${table} WHERE tenant_id = ?`).all(tenantId) as Array<{
            payload: string;
          }>)
        : (db.prepare(`SELECT ${col} as payload FROM ${table}`).all() as Array<{ payload: string }>);
    return rows.map((r) => JSON.parse(r.payload));
  };

  const queryRows = (sqlAll: string, sqlTenant: string, params: any[] = []) => {
    return tenantScoped ? db.prepare(sqlTenant).all(tenantId, ...params) : db.prepare(sqlAll).all(...params);
  };

  const auditCount = tenantScoped
    ? (db.prepare('SELECT COUNT(*) as c FROM audit_events WHERE tenant_id = ?').get(tenantId) as { c: number }).c
    : (db.prepare('SELECT COUNT(*) as c FROM audit_events').get() as { c: number }).c;

  const memoryEntries = tenantScoped
    ? (db.prepare('SELECT data_json as payload FROM memory_entries WHERE owner_id = ?').all(tenantId) as Array<{
        payload: string;
      }>).map((r) => JSON.parse(r.payload))
    : dumpJsonTable('memory_entries', 'data_json', false);

  return {
    exported_at: new Date().toISOString(),
    schema_version: 11,
    storage_engine: 'sqlite-wal',
    scope: tenantScoped ? 'tenant' : 'all',
    tenant_id: tenantScoped ? tenantId : null,
    tasks: dumpJsonTable('tasks', 'report_json', true),
    nodes: dumpJsonTable('nodes', 'data_json', true),
    connections: dumpJsonTable('connections', 'data_json', true),
    knowledge_records: dumpJsonTable('knowledge_records', 'data_json', true),
    evidence_records: tenantScoped ? [] : dumpJsonTable('evidence_records', 'data_json', false),
    nli_verifications: queryRows(
      'SELECT * FROM nli_verifications ORDER BY created_at DESC LIMIT 500',
      'SELECT * FROM nli_verifications WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 500'
    ),
    nli_multi_verifications: queryRows(
      'SELECT * FROM nli_multi_verifications ORDER BY created_at DESC LIMIT 500',
      'SELECT * FROM nli_multi_verifications WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 500'
    ),
    artifacts: queryRows(
      'SELECT * FROM artifacts ORDER BY created_at DESC LIMIT 500',
      'SELECT * FROM artifacts WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 500'
    ),
    reproducibility_records: tenantScoped
      ? (db
          .prepare(
            'SELECT r.data_json as payload FROM reproducibility_records r INNER JOIN tasks t ON r.task_id = t.task_id WHERE t.tenant_id = ?'
          )
          .all(tenantId) as Array<{ payload: string }>).map((r) => JSON.parse(r.payload))
      : dumpJsonTable('reproducibility_records', 'data_json', false),
    workflows: dumpJsonTable('workflows', 'data_json', true),
    memory_entries: memoryEntries,
    models: tenantScoped ? [] : dumpJsonTable('models', 'data_json', false),
    model_telemetry: tenantScoped
      ? []
      : db.prepare('SELECT * FROM model_telemetry ORDER BY created_at DESC LIMIT 500').all(),
    marketplace_listings: dumpJsonTable('marketplace_listings', 'data_json', true),
    critique_sessions: dumpJsonTable('critique_sessions', 'data_json', true),
    worker_executions: tenantScoped ? [] : dumpJsonTable('worker_executions', 'data_json', false),
    worker_dlq: dumpJsonTable('worker_dlq', 'payload_json', true),
    node_signing_keys: queryRows(
      'SELECT key_id, node_id, tenant_id, algorithm, public_key_pem, fingerprint_sha256, status, version, expires_at, rotated_from_key_id, created_at, revoked_at FROM node_signing_keys ORDER BY created_at DESC',
      'SELECT key_id, node_id, tenant_id, algorithm, public_key_pem, fingerprint_sha256, status, version, expires_at, rotated_from_key_id, created_at, revoked_at FROM node_signing_keys WHERE tenant_id = ? ORDER BY created_at DESC'
    ),
    retention_policies: queryRows(
      'SELECT * FROM retention_policies ORDER BY updated_at DESC',
      'SELECT * FROM retention_policies WHERE tenant_id = ? ORDER BY updated_at DESC'
    ),
    knowledge_lineage_edges: queryRows(
      'SELECT * FROM knowledge_lineage_edges ORDER BY created_at DESC LIMIT 1000',
      'SELECT * FROM knowledge_lineage_edges WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1000'
    ),
    reverification_policies: queryRows(
      'SELECT * FROM reverification_policies ORDER BY updated_at DESC',
      'SELECT * FROM reverification_policies WHERE tenant_id = ? ORDER BY updated_at DESC'
    ),
    reverification_runs: queryRows(
      'SELECT * FROM reverification_runs ORDER BY completed_at DESC LIMIT 200',
      'SELECT * FROM reverification_runs WHERE tenant_id = ? ORDER BY completed_at DESC LIMIT 200'
    ),
    audit_events_count: auditCount,
  };
}
