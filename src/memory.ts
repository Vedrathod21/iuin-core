import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { memoryRepository } from './repositories.js';
import { secureId, sanitizeUntrustedText } from './security.js';
import { getAuditLog } from './registry.js';

export type MemoryScope =
  | 'task'
  | 'session'
  | 'agent'
  | 'project'
  | 'organizational'
  | 'long_term';

export interface MemoryEntry {
  memory_id: string;
  scope: MemoryScope;
  owner_id: string;
  key_name: string;
  value: any;
  provenance: string;
  ttl_seconds: number | null;
  expires_at: string | null;
  created_at: string;
}

function applyMemoryFilters(
  items: MemoryEntry[],
  filters?: { scope?: MemoryScope; owner_id?: string; q?: string }
): MemoryEntry[] {
  let result = items;
  if (filters?.scope) {
    result = result.filter((m) => m.scope === filters.scope);
  }
  if (filters?.owner_id) {
    result = result.filter((m) => m.owner_id === filters.owner_id);
  }
  if (filters?.q) {
    const q = filters.q.toLowerCase();
    result = result.filter(
      (m) => m.key_name.toLowerCase().includes(q) || JSON.stringify(m.value).toLowerCase().includes(q)
    );
  }
  return result;
}

export class MemoryManager {
  purgeExpired(): number {
    const nowIso = new Date().toISOString();
    const res = getDb()
      .prepare('DELETE FROM memory_entries WHERE expires_at IS NOT NULL AND expires_at < ?')
      .run(nowIso);
    return Number(res.changes || 0);
  }

  put(input: {
    scope: MemoryScope;
    owner_id: string;
    key_name: string;
    value: any;
    provenance?: string;
    ttl_seconds?: number | null;
    tenant_id?: string;
  }): MemoryEntry {
    this.purgeExpired();
    const now = Date.now();
    const ttl = typeof input.ttl_seconds === 'number' && input.ttl_seconds > 0 ? input.ttl_seconds : null;
    const expiresAt = ttl ? new Date(now + ttl * 1000).toISOString() : null;
    const entry: MemoryEntry = {
      memory_id: secureId('mem'),
      scope: input.scope,
      owner_id: sanitizeUntrustedText(input.owner_id, 100),
      key_name: sanitizeUntrustedText(input.key_name, 140),
      value: input.value,
      provenance: sanitizeUntrustedText(input.provenance || 'api_write', 200),
      ttl_seconds: ttl,
      expires_at: expiresAt,
      created_at: new Date(now).toISOString(),
    };

    getDb()
      .prepare(
        'INSERT INTO memory_entries (memory_id, scope, owner_id, key_name, data_json, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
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
      getPostgresAdapter().upsertMemoryEntry(entry, input.tenant_id || 'default').catch(() => {});
    }

    getAuditLog().record(entry.owner_id, 'MEMORY_STORED', entry.memory_id, `Scope=${entry.scope} Key=${entry.key_name}`);
    return entry;
  }

  async putAsync(input: Parameters<MemoryManager['put']>[0]): Promise<MemoryEntry> {
    const entry = this.put(input);
    await memoryRepository.saveAsync(entry, input.tenant_id || 'default');
    return entry;
  }

  list(filters?: { scope?: MemoryScope; owner_id?: string; q?: string }): MemoryEntry[] {
    this.purgeExpired();
    const rows = getDb()
      .prepare('SELECT data_json FROM memory_entries ORDER BY created_at DESC')
      .all() as Array<{ data_json: string }>;
    return applyMemoryFilters(
      rows.map((r) => JSON.parse(r.data_json) as MemoryEntry),
      filters
    );
  }

  async listAsync(filters?: { scope?: MemoryScope; owner_id?: string; q?: string; tenant_id?: string }): Promise<MemoryEntry[]> {
    const items = await memoryRepository.listAsync(filters?.tenant_id);
    return applyMemoryFilters(items, filters);
  }

  delete(memoryId: string, actorId: string = 'api'): boolean {
    const res = getDb().prepare('DELETE FROM memory_entries WHERE memory_id = ?').run(memoryId);
    if (isPostgresActive()) {
      getPostgresAdapter().deleteMemoryEntry(memoryId).catch(() => {});
    }
    if (res.changes > 0) {
      getAuditLog().record(actorId, 'MEMORY_DELETED', memoryId, 'Deleted memory record');
      return true;
    }
    return false;
  }

  async deleteAsync(memoryId: string, actorId: string = 'api'): Promise<boolean> {
    const deleted = await memoryRepository.deleteAsync(memoryId);
    if (deleted) {
      getAuditLog().record(actorId, 'MEMORY_DELETED', memoryId, 'Deleted memory record');
    }
    return deleted;
  }
}

let memoryManagerInstance: MemoryManager | null = null;
export function getMemoryManager(): MemoryManager {
  if (!memoryManagerInstance) {
    memoryManagerInstance = new MemoryManager();
  }
  return memoryManagerInstance;
}
