import { getDb } from './storage.js';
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

    getAuditLog().record(entry.owner_id, 'MEMORY_STORED', entry.memory_id, `Scope=${entry.scope} Key=${entry.key_name}`);
    return entry;
  }

  list(filters?: { scope?: MemoryScope; owner_id?: string; q?: string }): MemoryEntry[] {
    this.purgeExpired();
    const rows = getDb()
      .prepare('SELECT data_json FROM memory_entries ORDER BY created_at DESC')
      .all() as Array<{ data_json: string }>;
    let items = rows.map((r) => JSON.parse(r.data_json) as MemoryEntry);
    if (filters?.scope) {
      items = items.filter((m) => m.scope === filters.scope);
    }
    if (filters?.owner_id) {
      items = items.filter((m) => m.owner_id === filters.owner_id);
    }
    if (filters?.q) {
      const q = filters.q.toLowerCase();
      items = items.filter(
        (m) =>
          m.key_name.toLowerCase().includes(q) ||
          JSON.stringify(m.value).toLowerCase().includes(q)
      );
    }
    return items;
  }

  delete(memoryId: string, actorId: string = 'api'): boolean {
    const res = getDb().prepare('DELETE FROM memory_entries WHERE memory_id = ?').run(memoryId);
    if (res.changes > 0) {
      getAuditLog().record(actorId, 'MEMORY_DELETED', memoryId, 'Deleted memory record');
      return true;
    }
    return false;
  }
}

let memoryManagerInstance: MemoryManager | null = null;
export function getMemoryManager(): MemoryManager {
  if (!memoryManagerInstance) {
    memoryManagerInstance = new MemoryManager();
  }
  return memoryManagerInstance;
}
