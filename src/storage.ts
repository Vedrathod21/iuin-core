import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

function resolveDbPath(): string {
  const configured = process.env.IUIN_DB_PATH?.trim();
  if (configured) return configured;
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

  const migrations: Array<{ version: number; name: string; sql: string }> = [
    {
      version: 1,
      name: 'phase8_core_persistence',
      sql: `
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
      `,
    },
    {
      version: 2,
      name: 'phases9_22_ecosystem_tables',
      sql: `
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
      `,
    },
  ];

  const insertMig = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  );

  for (const m of migrations) {
    if (!applied.has(m.version)) {
      db.exec(m.sql);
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

  return {
    engine: 'sqlite-wal',
    path: dbPath === ':memory:' ? ':memory:' : path.basename(dbPath),
    postgres_configured: Boolean(process.env.DATABASE_URL?.trim()),
    redis_configured: Boolean(process.env.REDIS_URL?.trim()),
    migrations_applied: migs,
    record_counts: {
      tasks: count('tasks'),
      nodes: count('nodes'),
      connections: count('connections'),
      knowledge_records: count('knowledge_records'),
      evidence_records: count('evidence_records'),
      audit_events: count('audit_events'),
      workflows: count('workflows'),
      memory_entries: count('memory_entries'),
      models: count('models'),
      marketplace_listings: count('marketplace_listings'),
    },
  };
}

export function exportDatabaseBackupSnapshot(): Record<string, any> {
  const db = getDb();
  const dumpJsonTable = (table: string, col: string = 'data_json') => {
    const rows = db.prepare(`SELECT ${col} as payload FROM ${table}`).all() as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload));
  };

  return {
    exported_at: new Date().toISOString(),
    schema_version: 2,
    storage_engine: 'sqlite-wal',
    tasks: dumpJsonTable('tasks', 'report_json'),
    nodes: dumpJsonTable('nodes'),
    connections: dumpJsonTable('connections'),
    knowledge_records: dumpJsonTable('knowledge_records'),
    evidence_records: dumpJsonTable('evidence_records'),
    reproducibility_records: dumpJsonTable('reproducibility_records'),
    workflows: dumpJsonTable('workflows'),
    memory_entries: dumpJsonTable('memory_entries'),
    models: dumpJsonTable('models'),
    marketplace_listings: dumpJsonTable('marketplace_listings'),
    audit_events_count: (db.prepare('SELECT COUNT(*) as c FROM audit_events').get() as { c: number }).c,
  };
}
