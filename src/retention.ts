import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId, sanitizeUntrustedText } from './security.js';
import { getAuditLog } from './registry.js';
import { getEventBus } from './events.js';

export interface RetentionPolicy {
  policy_id: string;
  tenant_id: string;
  tasks_ttl_days: number;
  audit_ttl_days: number;
  nli_ttl_days: number;
  memory_ttl_days: number;
  artifacts_ttl_days: number;
  sandbox_ttl_days: number;
  auto_purge_enabled: boolean;
  last_run_at: string | null;
  updated_at: string;
}

export interface RetentionRunRecord {
  run_id: string;
  tenant_id: string | null;
  actor_id: string;
  dry_run: boolean;
  deleted_counts: Record<string, number>;
  started_at: string;
  completed_at: string;
}

function defaultPolicy(tenantId: string): RetentionPolicy {
  return {
    policy_id: `ret-${tenantId}`,
    tenant_id: tenantId,
    tasks_ttl_days: 90,
    audit_ttl_days: 365,
    nli_ttl_days: 180,
    memory_ttl_days: 30,
    artifacts_ttl_days: 90,
    sandbox_ttl_days: 30,
    auto_purge_enabled: true,
    last_run_at: null,
    updated_at: new Date().toISOString(),
  };
}

function mapPolicyRow(r: any): RetentionPolicy {
  return {
    policy_id: r.policy_id,
    tenant_id: r.tenant_id,
    tasks_ttl_days: Number(r.tasks_ttl_days),
    audit_ttl_days: Number(r.audit_ttl_days),
    nli_ttl_days: Number(r.nli_ttl_days),
    memory_ttl_days: Number(r.memory_ttl_days),
    artifacts_ttl_days: Number(r.artifacts_ttl_days),
    sandbox_ttl_days: Number(r.sandbox_ttl_days),
    auto_purge_enabled: Boolean(r.auto_purge_enabled),
    last_run_at: r.last_run_at || null,
    updated_at: r.updated_at,
  };
}

export function getRetentionPolicy(tenantId: string = 'default'): RetentionPolicy {
  const cleanTenant = sanitizeUntrustedText(tenantId, 64) || 'default';
  const row = getDb()
    .prepare('SELECT * FROM retention_policies WHERE tenant_id = ? LIMIT 1')
    .get(cleanTenant) as any;
  return row ? mapPolicyRow(row) : defaultPolicy(cleanTenant);
}

export function listRetentionPolicies(): RetentionPolicy[] {
  const rows = getDb()
    .prepare('SELECT * FROM retention_policies ORDER BY updated_at DESC')
    .all() as any[];
  const list = rows.map(mapPolicyRow);
  if (!list.some((p) => p.tenant_id === 'default')) {
    list.unshift(defaultPolicy('default'));
  }
  return list;
}

export function upsertRetentionPolicy(input: {
  tenant_id: string;
  tasks_ttl_days?: number;
  audit_ttl_days?: number;
  nli_ttl_days?: number;
  memory_ttl_days?: number;
  artifacts_ttl_days?: number;
  sandbox_ttl_days?: number;
  auto_purge_enabled?: boolean;
  actor_id?: string;
}): RetentionPolicy {
  const cleanTenant = sanitizeUntrustedText(input.tenant_id || 'default', 64) || 'default';
  const prev = getRetentionPolicy(cleanTenant);
  const now = new Date().toISOString();

  const clampDays = (v: number | undefined, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(3650, Math.floor(v))) : fallback;

  const policy: RetentionPolicy = {
    policy_id: prev.policy_id.startsWith('retpol-') ? prev.policy_id : secureId('retpol'),
    tenant_id: cleanTenant,
    tasks_ttl_days: clampDays(input.tasks_ttl_days, prev.tasks_ttl_days),
    audit_ttl_days: clampDays(input.audit_ttl_days, prev.audit_ttl_days),
    nli_ttl_days: clampDays(input.nli_ttl_days, prev.nli_ttl_days),
    memory_ttl_days: clampDays(input.memory_ttl_days, prev.memory_ttl_days),
    artifacts_ttl_days: clampDays(input.artifacts_ttl_days, prev.artifacts_ttl_days),
    sandbox_ttl_days: clampDays(input.sandbox_ttl_days, prev.sandbox_ttl_days),
    auto_purge_enabled:
      typeof input.auto_purge_enabled === 'boolean' ? input.auto_purge_enabled : prev.auto_purge_enabled,
    last_run_at: prev.last_run_at,
    updated_at: now,
  };

  getDb()
    .prepare(
      `INSERT INTO retention_policies
        (policy_id, tenant_id, tasks_ttl_days, audit_ttl_days, nli_ttl_days, memory_ttl_days, artifacts_ttl_days, sandbox_ttl_days, auto_purge_enabled, last_run_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id) DO UPDATE SET
        tasks_ttl_days = excluded.tasks_ttl_days,
        audit_ttl_days = excluded.audit_ttl_days,
        nli_ttl_days = excluded.nli_ttl_days,
        memory_ttl_days = excluded.memory_ttl_days,
        artifacts_ttl_days = excluded.artifacts_ttl_days,
        sandbox_ttl_days = excluded.sandbox_ttl_days,
        auto_purge_enabled = excluded.auto_purge_enabled,
        updated_at = excluded.updated_at`
    )
    .run(
      policy.policy_id,
      policy.tenant_id,
      policy.tasks_ttl_days,
      policy.audit_ttl_days,
      policy.nli_ttl_days,
      policy.memory_ttl_days,
      policy.artifacts_ttl_days,
      policy.sandbox_ttl_days,
      policy.auto_purge_enabled ? 1 : 0,
      policy.last_run_at,
      policy.updated_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().upsertRetentionPolicy(policy).catch(() => {});
  }

  getAuditLog().record(
    input.actor_id || 'admin',
    'RETENTION_POLICY_UPDATED',
    policy.policy_id,
    `Updated retention policy for tenant '${cleanTenant}'`,
    'public',
    cleanTenant
  );
  return policy;
}

function cutoffIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function countOrDelete(
  table: string,
  whereSql: string,
  params: any[],
  dryRun: boolean
): number {
  const db = getDb();
  if (dryRun) {
    const row = db.prepare(`SELECT COUNT(*) as c FROM ${table} WHERE ${whereSql}`).get(...params) as { c: number };
    return Number(row?.c || 0);
  }
  const res = db.prepare(`DELETE FROM ${table} WHERE ${whereSql}`).run(...params);
  return Number(res.changes || 0);
}

export function runRetentionSweep(options?: {
  tenant_id?: string;
  dry_run?: boolean;
  actor_id?: string;
}): RetentionRunRecord {
  const startedAt = new Date().toISOString();
  const dryRun = options?.dry_run === true;
  const actorId = options?.actor_id || 'retention-scheduler';
  const db = getDb();

  const policies = options?.tenant_id
    ? [getRetentionPolicy(options.tenant_id)]
    : listRetentionPolicies().filter((p) => p.auto_purge_enabled);

  const deleted: Record<string, number> = {
    expired_memory_entries: 0,
    expired_revoked_tokens: 0,
    expired_uicp_seen: 0,
    expired_oidc_states: 0,
    tasks: 0,
    nli_verifications: 0,
    nli_multi_verifications: 0,
    artifacts: 0,
    plugin_executions: 0,
    audit_events: 0,
  };

  // Global TTL cleanups
  const nowIso = new Date().toISOString();
  deleted.expired_memory_entries += countOrDelete(
    'memory_entries',
    'expires_at IS NOT NULL AND expires_at < ?',
    [nowIso],
    dryRun
  );
  deleted.expired_revoked_tokens += countOrDelete(
    'revoked_tokens',
    'expires_at < ?',
    [nowIso],
    dryRun
  );
  deleted.expired_oidc_states += countOrDelete(
    'oidc_auth_states',
    'expires_at < ?',
    [nowIso],
    dryRun
  );
  deleted.expired_oidc_states += countOrDelete(
    'oidc_used_nonces',
    'expires_at < ?',
    [nowIso],
    dryRun
  );
  deleted.expired_uicp_seen += countOrDelete(
    'uicp_seen',
    'seen_at < ?',
    [cutoffIso(7)],
    dryRun
  );
  deleted.expired_scholarly_cache = countOrDelete(
    'scholarly_cache',
    'expires_at < ?',
    [nowIso],
    dryRun
  );

  for (const pol of policies) {
    if (pol.tasks_ttl_days > 0) {
      deleted.tasks += countOrDelete(
        'tasks',
        'tenant_id = ? AND created_at < ?',
        [pol.tenant_id, cutoffIso(pol.tasks_ttl_days)],
        dryRun
      );
    }
    if (pol.nli_ttl_days > 0) {
      const nliCut = cutoffIso(pol.nli_ttl_days);
      deleted.nli_verifications += countOrDelete(
        'nli_verifications',
        'tenant_id = ? AND created_at < ?',
        [pol.tenant_id, nliCut],
        dryRun
      );
      deleted.nli_multi_verifications += countOrDelete(
        'nli_multi_verifications',
        'tenant_id = ? AND created_at < ?',
        [pol.tenant_id, nliCut],
        dryRun
      );
    }
    if (pol.artifacts_ttl_days > 0) {
      deleted.artifacts += countOrDelete(
        'artifacts',
        'tenant_id = ? AND created_at < ?',
        [pol.tenant_id, cutoffIso(pol.artifacts_ttl_days)],
        dryRun
      );
    }
    if (pol.sandbox_ttl_days > 0) {
      deleted.plugin_executions += countOrDelete(
        'plugin_executions',
        'tenant_id = ? AND created_at < ?',
        [pol.tenant_id, cutoffIso(pol.sandbox_ttl_days)],
        dryRun
      );
    }
    if (pol.memory_ttl_days > 0 && pol.tenant_id === 'default') {
      deleted.expired_memory_entries += countOrDelete(
        'memory_entries',
        'created_at < ?',
        [cutoffIso(pol.memory_ttl_days)],
        dryRun
      );
    }
    if (pol.audit_ttl_days > 0) {
      deleted.audit_events += countOrDelete(
        'audit_events',
        'tenant_id = ? AND timestamp < ?',
        [pol.tenant_id, cutoffIso(pol.audit_ttl_days)],
        dryRun
      );
    }

    if (!dryRun) {
      db.prepare('UPDATE retention_policies SET last_run_at = ? WHERE tenant_id = ?').run(nowIso, pol.tenant_id);
    }
  }

  const completedAt = new Date().toISOString();
  const run: RetentionRunRecord = {
    run_id: secureId('retrun'),
    tenant_id: options?.tenant_id || null,
    actor_id: actorId,
    dry_run: dryRun,
    deleted_counts: deleted,
    started_at: startedAt,
    completed_at: completedAt,
  };

  db.prepare(
    `INSERT INTO retention_runs (run_id, tenant_id, actor_id, dry_run, deleted_counts_json, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    run.run_id,
    run.tenant_id,
    run.actor_id,
    run.dry_run ? 1 : 0,
    JSON.stringify(run.deleted_counts),
    run.started_at,
    run.completed_at
  );

  if (isPostgresActive()) {
    getPostgresAdapter().insertRetentionRun(run).catch(() => {});
  }

  const totalRemoved = Object.values(deleted).reduce((a, b) => a + b, 0);
  getAuditLog().record(
    actorId,
    dryRun ? 'RETENTION_SWEEP_DRY_RUN' : 'RETENTION_SWEEP_EXECUTED',
    run.run_id,
    `Retention sweep (${dryRun ? 'dry_run' : 'live'}) affected ${totalRemoved} rows`,
    'public',
    options?.tenant_id || 'default'
  );
  getEventBus().publish(
    'retention.sweep_completed',
    actorId,
    run.run_id,
    `Retention sweep ${dryRun ? '(dry-run) ' : ''}processed ${totalRemoved} records`
  );

  return run;
}

export function listRetentionRuns(limit: number = 30): RetentionRunRecord[] {
  const safeLimit = Math.max(1, Math.min(200, limit));
  const rows = getDb()
    .prepare('SELECT * FROM retention_runs ORDER BY completed_at DESC LIMIT ?')
    .all(safeLimit) as any[];
  return rows.map((r) => ({
    run_id: r.run_id,
    tenant_id: r.tenant_id,
    actor_id: r.actor_id,
    dry_run: Boolean(r.dry_run),
    deleted_counts: JSON.parse(r.deleted_counts_json || '{}'),
    started_at: r.started_at,
    completed_at: r.completed_at,
  }));
}

export function purgeTenantData(
  tenantId: string,
  options?: { actor_id?: string; include_users?: boolean; dry_run?: boolean }
): {
  tenant_id: string;
  dry_run: boolean;
  purged_at: string;
  deleted_counts: Record<string, number>;
  total_deleted: number;
} {
  const cleanTenant = sanitizeUntrustedText(tenantId, 64);
  if (!cleanTenant) throw new Error('tenant_id is required');
  const dryRun = options?.dry_run === true;
  const actorId = options?.actor_id || 'admin';
  const db = getDb();

  const tables: Array<{ table: string; col: string }> = [
    { table: 'tasks', col: 'tenant_id' },
    { table: 'nodes', col: 'tenant_id' },
    { table: 'connections', col: 'tenant_id' },
    { table: 'workflows', col: 'tenant_id' },
    { table: 'knowledge_records', col: 'tenant_id' },
    { table: 'knowledge_lineage_edges', col: 'tenant_id' },
    { table: 'critique_sessions', col: 'tenant_id' },
    { table: 'nli_verifications', col: 'tenant_id' },
    { table: 'nli_multi_verifications', col: 'tenant_id' },
    { table: 'artifacts', col: 'tenant_id' },
    { table: 'worker_jobs', col: 'tenant_id' },
    { table: 'worker_dlq', col: 'tenant_id' },
    { table: 'plugin_executions', col: 'tenant_id' },
    { table: 'api_keys', col: 'tenant_id' },
    { table: 'node_signing_keys', col: 'tenant_id' },
    { table: 'marketplace_listings', col: 'tenant_id' },
    { table: 'retention_policies', col: 'tenant_id' },
    { table: 'reverification_policies', col: 'tenant_id' },
    { table: 'reverification_runs', col: 'tenant_id' },
  ];

  const deletedCounts: Record<string, number> = {};
  for (const t of tables) {
    deletedCounts[t.table] = countOrDelete(t.table, `${t.col} = ?`, [cleanTenant], dryRun);
  }
  if (!dryRun) {
    db.prepare('DELETE FROM knowledge_fts WHERE tenant_id = ?').run(cleanTenant);
  }

  // Purge tenant-owned memories
  deletedCounts.memory_entries = countOrDelete('memory_entries', 'owner_id = ?', [cleanTenant], dryRun);

  if (options?.include_users && cleanTenant !== 'default' && cleanTenant !== 'org-default') {
    deletedCounts.users = countOrDelete('users', 'tenant_id = ?', [cleanTenant], dryRun);
    deletedCounts.organizations = countOrDelete('organizations', 'org_id = ?', [cleanTenant], dryRun);
  }

  // Purge tenant audit events last (except record the purge action itself on system 'default' ledger)
  deletedCounts.audit_events = countOrDelete('audit_events', 'tenant_id = ?', [cleanTenant], dryRun);

  // Also purge tenant tasks' reproducibility records if orphaned
  if (!dryRun) {
    db.prepare(
      'DELETE FROM reproducibility_records WHERE task_id NOT IN (SELECT task_id FROM tasks)'
    ).run();
  }

  const totalDeleted = Object.values(deletedCounts).reduce((a, b) => a + b, 0);
  const purgedAt = new Date().toISOString();

  getAuditLog().record(
    actorId,
    dryRun ? 'TENANT_PURGE_DRY_RUN' : 'TENANT_DATA_PURGED',
    cleanTenant,
    `Tenant purge (${dryRun ? 'dry_run' : 'executed'}) for '${cleanTenant}' across ${Object.keys(deletedCounts).length} tables (${totalDeleted} rows)`,
    'public',
    'default'
  );
  getEventBus().publish(
    'tenant.purged',
    actorId,
    cleanTenant,
    `Tenant '${cleanTenant}' purge ${dryRun ? 'previewed' : 'completed'} (${totalDeleted} rows)`
  );

  return {
    tenant_id: cleanTenant,
    dry_run: dryRun,
    purged_at: purgedAt,
    deleted_counts: deletedCounts,
    total_deleted: totalDeleted,
  };
}

let retentionTimer: NodeJS.Timeout | null = null;

export function startRetentionScheduler(intervalMs: number = 15 * 60 * 1000): void {
  if (retentionTimer || process.env.NODE_ENV === 'test') return;
  retentionTimer = setInterval(() => {
    try {
      runRetentionSweep({ actor_id: 'retention-scheduler' });
    } catch {
      // background sweep must not crash server
    }
  }, Math.max(30_000, intervalMs));
  if (typeof retentionTimer.unref === 'function') {
    retentionTimer.unref();
  }
}

export function stopRetentionScheduler(): void {
  if (retentionTimer) {
    clearInterval(retentionTimer);
    retentionTimer = null;
  }
}
