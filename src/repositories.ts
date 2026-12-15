import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import {
  NodeRecord,
  NodeConnection,
  CombinedReport,
  AuditEvent,
  NodeType,
  NodeStatus,
  MarketplaceListing,
} from './types.js';
import type { WorkflowRecord } from './workflows.js';
import type { MemoryEntry } from './memory.js';

export interface NodeFilter {
  node_type?: NodeType;
  status?: NodeStatus;
  capability?: string;
  domain?: string;
  protocol_version?: string;
  tenant_id?: string;
}

export interface INodeRepository {
  listAsync(filters?: NodeFilter): Promise<NodeRecord[]>;
  getAsync(nodeId: string, tenantId?: string): Promise<NodeRecord | undefined>;
  saveAsync(node: NodeRecord, tenantId?: string): Promise<void>;
  deleteAsync(nodeId: string, tenantId?: string): Promise<boolean>;
  listConnectionsAsync(nodeId?: string, tenantId?: string): Promise<NodeConnection[]>;
  saveConnectionAsync(conn: NodeConnection, tenantId?: string): Promise<void>;
  deleteConnectionAsync(connectionId: string): Promise<boolean>;
}

export interface ITaskRepository {
  listAsync(tenantId?: string, limit?: number): Promise<CombinedReport[]>;
  getAsync(taskId: string, tenantId?: string): Promise<CombinedReport | undefined>;
  getByIdempotencyKeyAsync(idempotencyKey: string, tenantId?: string): Promise<CombinedReport | undefined>;
  saveAsync(report: CombinedReport, tenantId?: string, idempotencyKey?: string | null): Promise<void>;
}

export interface IWorkflowRepository {
  listAsync(tenantId?: string): Promise<WorkflowRecord[]>;
  getAsync(workflowId: string, tenantId?: string): Promise<WorkflowRecord | undefined>;
  saveAsync(wf: WorkflowRecord, tenantId?: string): Promise<void>;
}

export interface IAuditRepository {
  recordAsync(evt: AuditEvent, tenantId?: string): Promise<void>;
  listAsync(limit?: number, tenantId?: string): Promise<AuditEvent[]>;
}

function applyNodeFilters(items: NodeRecord[], filters?: NodeFilter): NodeRecord[] {
  let result = items;
  if (filters?.node_type) {
    result = result.filter((n) => n.node_type === filters.node_type);
  }
  if (filters?.status) {
    result = result.filter((n) => n.status === filters.status);
  }
  if (filters?.capability) {
    result = result.filter((n) => n.capabilities.includes(filters.capability!));
  }
  if (filters?.domain) {
    const domLower = filters.domain.toLowerCase();
    result = result.filter(
      (n) =>
        String(n.metadata?.key || '').toLowerCase() === domLower ||
        String(n.metadata?.department || '').toLowerCase().includes(domLower) ||
        n.capabilities.some((c) => c.toLowerCase().includes(domLower))
    );
  }
  if (filters?.protocol_version) {
    result = result.filter((n) => (n.protocol_versions || []).includes(filters.protocol_version!));
  }
  return result;
}

export class DualNodeRepository implements INodeRepository {
  async listAsync(filters?: NodeFilter): Promise<NodeRecord[]> {
    if (isPostgresActive()) {
      try {
        const pgNodes = await getPostgresAdapter().listNodes(filters?.tenant_id);
        return applyNodeFilters(pgNodes, filters);
      } catch {
        // fallback to SQLite
      }
    }

    const db = getDb();
    const rows = filters?.tenant_id
      ? (db
          .prepare("SELECT data_json FROM nodes WHERE tenant_id = ? OR tenant_id = 'default'")
          .all(filters.tenant_id) as Array<{ data_json: string }>)
      : (db.prepare('SELECT data_json FROM nodes').all() as Array<{ data_json: string }>);

    const parsed = rows.map((r) => JSON.parse(r.data_json) as NodeRecord);
    return applyNodeFilters(parsed, filters);
  }

  async getAsync(nodeId: string, tenantId?: string): Promise<NodeRecord | undefined> {
    if (isPostgresActive()) {
      try {
        const pgNode = await getPostgresAdapter().getNode(nodeId, tenantId);
        return pgNode ?? undefined;
      } catch {
        // fallback to SQLite
      }
    }

    const db = getDb();
    const row = tenantId
      ? (db
          .prepare("SELECT data_json FROM nodes WHERE node_id = ? AND (tenant_id = ? OR tenant_id = 'default')")
          .get(nodeId, tenantId) as { data_json: string } | undefined)
      : (db.prepare('SELECT data_json FROM nodes WHERE node_id = ?').get(nodeId) as { data_json: string } | undefined);

    return row ? (JSON.parse(row.data_json) as NodeRecord) : undefined;
  }

  async saveAsync(node: NodeRecord, tenantId: string = 'default'): Promise<void> {
    const resolvedTenant = (node.metadata?.tenant_id as string) || tenantId || 'default';
    getDb()
      .prepare('INSERT OR REPLACE INTO nodes (node_id, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?)')
      .run(node.node_id, JSON.stringify(node), node.updated_at, resolvedTenant);

    if (isPostgresActive()) {
      await getPostgresAdapter().upsertNode(node, resolvedTenant).catch(() => {});
    }
  }

  async deleteAsync(nodeId: string, tenantId?: string): Promise<boolean> {
    const db = getDb();
    const res = tenantId
      ? db.prepare('DELETE FROM nodes WHERE node_id = ? AND tenant_id = ?').run(nodeId, tenantId)
      : db.prepare('DELETE FROM nodes WHERE node_id = ?').run(nodeId);

    let pgDeleted = false;
    if (isPostgresActive()) {
      pgDeleted = await getPostgresAdapter().deleteNode(nodeId, tenantId).catch(() => false);
    }
    return res.changes > 0 || pgDeleted;
  }

  async listConnectionsAsync(nodeId?: string, tenantId?: string): Promise<NodeConnection[]> {
    let all: NodeConnection[] = [];
    let pgAuthoritative = false;
    if (isPostgresActive()) {
      try {
        all = await getPostgresAdapter().listConnections(tenantId);
        pgAuthoritative = true;
      } catch {
        all = [];
      }
    }
    if (!pgAuthoritative) {
      const db = getDb();
      const rows = tenantId
        ? (db
            .prepare("SELECT data_json FROM connections WHERE tenant_id = ? OR tenant_id = 'default'")
            .all(tenantId) as Array<{ data_json: string }>)
        : (db.prepare('SELECT data_json FROM connections').all() as Array<{ data_json: string }>);
      all = rows.map((r) => JSON.parse(r.data_json) as NodeConnection);
    }
    if (nodeId) {
      return all.filter((c) => c.source_node_id === nodeId || c.target_node_id === nodeId);
    }
    return all;
  }

  async saveConnectionAsync(conn: NodeConnection, tenantId: string = 'default'): Promise<void> {
    getDb()
      .prepare('INSERT OR REPLACE INTO connections (connection_id, data_json, created_at, tenant_id) VALUES (?, ?, ?, ?)')
      .run(conn.connection_id, JSON.stringify(conn), conn.created_at, tenantId);
    if (isPostgresActive()) {
      await getPostgresAdapter().upsertConnection(conn, tenantId).catch(() => {});
    }
  }

  async deleteConnectionAsync(connectionId: string): Promise<boolean> {
    const res = getDb().prepare('DELETE FROM connections WHERE connection_id = ?').run(connectionId);
    let pgDel = false;
    if (isPostgresActive()) {
      pgDel = await getPostgresAdapter().deleteConnection(connectionId).catch(() => false);
    }
    return res.changes > 0 || pgDel;
  }
}

export class DualTaskRepository implements ITaskRepository {
  async listAsync(tenantId?: string, limit: number = 100): Promise<CombinedReport[]> {
    const safeLimit = Math.max(1, Math.min(200, limit));
    if (isPostgresActive()) {
      try {
        return await getPostgresAdapter().listTasks(tenantId, safeLimit);
      } catch {
        // fallback to SQLite
      }
    }
    const db = getDb();
    const rows = tenantId
      ? (db
          .prepare('SELECT report_json FROM tasks WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(tenantId, safeLimit) as Array<{ report_json: string }>)
      : (db
          .prepare('SELECT report_json FROM tasks ORDER BY created_at DESC LIMIT ?')
          .all(safeLimit) as Array<{ report_json: string }>);
    return rows.map((r) => JSON.parse(r.report_json) as CombinedReport);
  }

  async getAsync(taskId: string, tenantId?: string): Promise<CombinedReport | undefined> {
    if (isPostgresActive()) {
      try {
        const pgTask = await getPostgresAdapter().getTask(taskId, tenantId);
        return pgTask ?? undefined;
      } catch {
        // fallback to SQLite
      }
    }
    const db = getDb();
    const row = tenantId
      ? (db
          .prepare('SELECT report_json FROM tasks WHERE task_id = ? AND tenant_id = ?')
          .get(taskId, tenantId) as { report_json: string } | undefined)
      : (db.prepare('SELECT report_json FROM tasks WHERE task_id = ?').get(taskId) as
          | { report_json: string }
          | undefined);
    return row ? (JSON.parse(row.report_json) as CombinedReport) : undefined;
  }

  async getByIdempotencyKeyAsync(
    idempotencyKey: string,
    tenantId: string = 'default'
  ): Promise<CombinedReport | undefined> {
    if (isPostgresActive()) {
      try {
        const pgTask = await getPostgresAdapter().getTaskByIdempotencyKey(idempotencyKey, tenantId);
        if (pgTask) return pgTask;
      } catch {
        // fallback
      }
    }
    const row = getDb()
      .prepare('SELECT report_json FROM tasks WHERE idempotency_key = ? AND tenant_id = ?')
      .get(idempotencyKey, tenantId) as { report_json: string } | undefined;
    return row ? (JSON.parse(row.report_json) as CombinedReport) : undefined;
  }

  async saveAsync(report: CombinedReport, tenantId: string = 'default', idempotencyKey?: string | null): Promise<void> {
    getDb()
      .prepare(
        'INSERT OR REPLACE INTO tasks (task_id, idempotency_key, title, status, report_json, created_at, tenant_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        report.task_id,
        idempotencyKey || null,
        report.title,
        report.status,
        JSON.stringify(report),
        report.created_at,
        tenantId
      );
    if (isPostgresActive()) {
      await getPostgresAdapter().upsertTask(report, tenantId, idempotencyKey).catch(() => {});
    }
  }
}

export class DualWorkflowRepository implements IWorkflowRepository {
  async listAsync(tenantId?: string): Promise<WorkflowRecord[]> {
    if (isPostgresActive()) {
      try {
        return await getPostgresAdapter().listWorkflows<WorkflowRecord>(tenantId);
      } catch {
        // fallback
      }
    }
    const db = getDb();
    const rows = tenantId
      ? (db
          .prepare('SELECT data_json FROM workflows WHERE tenant_id = ? ORDER BY updated_at DESC')
          .all(tenantId) as Array<{ data_json: string }>)
      : (db.prepare('SELECT data_json FROM workflows ORDER BY updated_at DESC').all() as Array<{ data_json: string }>);
    return rows.map((r) => JSON.parse(r.data_json) as WorkflowRecord);
  }

  async getAsync(workflowId: string, tenantId?: string): Promise<WorkflowRecord | undefined> {
    if (isPostgresActive()) {
      try {
        const pgWf = await getPostgresAdapter().getWorkflow<WorkflowRecord>(workflowId, tenantId);
        return pgWf ?? undefined;
      } catch {
        // fallback
      }
    }
    const db = getDb();
    const row = tenantId
      ? (db
          .prepare('SELECT data_json FROM workflows WHERE workflow_id = ? AND tenant_id = ?')
          .get(workflowId, tenantId) as { data_json: string } | undefined)
      : (db.prepare('SELECT data_json FROM workflows WHERE workflow_id = ?').get(workflowId) as
          | { data_json: string }
          | undefined);
    return row ? (JSON.parse(row.data_json) as WorkflowRecord) : undefined;
  }

  async saveAsync(wf: WorkflowRecord, tenantId: string = 'default'): Promise<void> {
    getDb()
      .prepare('INSERT OR REPLACE INTO workflows (workflow_id, data_json, updated_at, tenant_id) VALUES (?, ?, ?, ?)')
      .run(wf.workflow_id, JSON.stringify(wf), wf.updated_at, tenantId);
    if (isPostgresActive()) {
      await getPostgresAdapter().upsertWorkflow(wf, tenantId).catch(() => {});
    }
  }
}

export class DualAuditRepository implements IAuditRepository {
  async recordAsync(evt: AuditEvent, tenantId: string = 'default'): Promise<void> {
    getDb()
      .prepare('INSERT INTO audit_events (event_id, data_json, timestamp, tenant_id) VALUES (?, ?, ?, ?)')
      .run(evt.event_id, JSON.stringify(evt), evt.timestamp, tenantId);
    if (isPostgresActive()) {
      await getPostgresAdapter().insertAuditEvent(evt, tenantId).catch(() => {});
    }
  }

  async listAsync(limit: number = 100, tenantId?: string): Promise<AuditEvent[]> {
    const safeLimit = Math.max(1, Math.min(500, limit));
    if (isPostgresActive()) {
      try {
        return await getPostgresAdapter().listAuditEvents(tenantId, safeLimit);
      } catch {
        // fallback
      }
    }
    const db = getDb();
    const rows = tenantId
      ? (db
          .prepare("SELECT data_json FROM audit_events WHERE tenant_id = ? OR tenant_id = 'default' ORDER BY id DESC LIMIT ?")
          .all(tenantId, safeLimit) as Array<{ data_json: string }>)
      : (db
          .prepare('SELECT data_json FROM audit_events ORDER BY id DESC LIMIT ?')
          .all(safeLimit) as Array<{ data_json: string }>);
    return rows.map((r) => JSON.parse(r.data_json) as AuditEvent);
  }
}

export class DualMarketplaceRepository {
  async listAsync(): Promise<MarketplaceListing[]> {
    if (isPostgresActive()) {
      try {
        return await getPostgresAdapter().listMarketplaceListings<MarketplaceListing>();
      } catch {
        // fallback
      }
    }
    const rows = getDb()
      .prepare('SELECT data_json FROM marketplace_listings')
      .all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as MarketplaceListing);
  }

  async saveAsync(item: MarketplaceListing, tenantId: string = 'default'): Promise<void> {
    getDb()
      .prepare('INSERT OR REPLACE INTO marketplace_listings (listing_id, data_json) VALUES (?, ?)')
      .run(item.listing_id, JSON.stringify(item));
    if (isPostgresActive()) {
      await getPostgresAdapter().upsertMarketplaceListing(item, tenantId).catch(() => {});
    }
  }
}

export class DualMemoryRepository {
  async listAsync(tenantId?: string): Promise<MemoryEntry[]> {
    if (isPostgresActive()) {
      try {
        return await getPostgresAdapter().listMemoryEntries<MemoryEntry>(tenantId);
      } catch {
        // fallback
      }
    }
    const nowIso = new Date().toISOString();
    getDb().prepare('DELETE FROM memory_entries WHERE expires_at IS NOT NULL AND expires_at < ?').run(nowIso);
    const rows = getDb()
      .prepare('SELECT data_json FROM memory_entries ORDER BY created_at DESC')
      .all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as MemoryEntry);
  }

  async saveAsync(entry: MemoryEntry, tenantId: string = 'default'): Promise<void> {
    getDb()
      .prepare(
        'INSERT OR REPLACE INTO memory_entries (memory_id, scope, owner_id, key_name, data_json, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        entry.memory_id,
        entry.scope,
        entry.owner_id,
        entry.key_name,
        JSON.stringify(entry),
        entry.expires_at,
        entry.created_at
      );
    if (isPostgresActive()) {
      await getPostgresAdapter().upsertMemoryEntry(entry, tenantId).catch(() => {});
    }
  }

  async deleteAsync(memoryId: string): Promise<boolean> {
    const res = getDb().prepare('DELETE FROM memory_entries WHERE memory_id = ?').run(memoryId);
    let pgDel = false;
    if (isPostgresActive()) {
      pgDel = await getPostgresAdapter().deleteMemoryEntry(memoryId).catch(() => false);
    }
    return res.changes > 0 || pgDel;
  }
}

export class DualDomainRepository {
  async listCustomAsync(): Promise<Array<Record<string, any>>> {
    if (isPostgresActive()) {
      try {
        return await getPostgresAdapter().listCustomDomains<Record<string, any>>();
      } catch {
        // fallback
      }
    }
    const rows = getDb().prepare('SELECT data_json FROM domains').all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json));
  }

  async saveCustomAsync(domainKey: string, cfg: Record<string, any>, tenantId: string = 'default'): Promise<void> {
    getDb().prepare('INSERT OR REPLACE INTO domains (domain_key, data_json) VALUES (?, ?)').run(domainKey, JSON.stringify(cfg));
    if (isPostgresActive()) {
      await getPostgresAdapter().upsertCustomDomain(domainKey, cfg, tenantId).catch(() => {});
    }
  }
}

export const nodeRepository: INodeRepository = new DualNodeRepository();
export const taskRepository: ITaskRepository = new DualTaskRepository();
export const workflowRepository: IWorkflowRepository = new DualWorkflowRepository();
export const auditRepository: IAuditRepository = new DualAuditRepository();
export const marketplaceRepository = new DualMarketplaceRepository();
export const memoryRepository = new DualMemoryRepository();
export const domainRepository = new DualDomainRepository();
