import neo4j, { Driver } from 'neo4j-driver';
import { KnowledgeRecord, EvidenceRecord } from './types.js';

export interface Neo4jSyncResult {
  synced: boolean;
  mode: 'neo4j_bolt' | 'local_snapshot_fallback';
  nodes_synced: number;
  edges_synced: number;
  triples_synced: number;
  duration_ms: number;
  error?: string;
}

class Neo4jGraphSync {
  private driver: Driver | null = null;
  private active = false;
  private lastError: string | null = null;
  private totalSyncs = 0;

  isConfigured(): boolean {
    return Boolean(process.env.NEO4J_URI?.trim());
  }

  isActive(): boolean {
    return this.active && this.driver !== null;
  }

  async init(): Promise<boolean> {
    const uri = process.env.NEO4J_URI?.trim();
    if (!uri) {
      this.active = false;
      return false;
    }

    const user = process.env.NEO4J_USER?.trim() || 'neo4j';
    const password = process.env.NEO4J_PASSWORD || '';

    try {
      if (!this.driver) {
        const auth = password ? neo4j.auth.basic(user, password) : undefined;
        this.driver = neo4j.driver(uri, auth, {
          connectionTimeout: 3000,
          maxConnectionPoolSize: 10,
        });
      }
      await this.driver.verifyConnectivity();
      this.active = true;
      this.lastError = null;
      return true;
    } catch (err: any) {
      this.active = false;
      this.lastError = err?.message || String(err);
      return false;
    }
  }

  async syncKnowledgeRecords(
    records: KnowledgeRecord[],
    evidenceLookup: (recordId: string) => EvidenceRecord[]
  ): Promise<Neo4jSyncResult> {
    const start = Date.now();
    this.totalSyncs += 1;

    if (!this.isConfigured()) {
      return {
        synced: false,
        mode: 'local_snapshot_fallback',
        nodes_synced: records.length,
        edges_synced: records.reduce((acc, r) => acc + 1 + r.evidence_ids.length, 0),
        triples_synced: 0,
        duration_ms: Date.now() - start,
        error: 'NEO4J_URI not configured; using local SQLite knowledge graph snapshot.',
      };
    }

    if (!this.isActive()) {
      const ok = await this.init();
      if (!ok) {
        return {
          synced: false,
          mode: 'local_snapshot_fallback',
          nodes_synced: 0,
          edges_synced: 0,
          triples_synced: 0,
          duration_ms: Date.now() - start,
          error: this.lastError || 'Neo4j connectivity check failed',
        };
      }
    }

    const session = this.driver!.session();
    try {
      const rows = records.slice(0, 200).map((r) => ({
        record_id: r.record_id,
        title: r.title,
        domain: r.domain || 'general',
        verification_status: r.verification_status,
        epistemic_class: String(r.metadata?.epistemic_class || 'UNVERIFIED'),
        created_at: r.created_at,
        evidence: evidenceLookup(r.record_id).map((e) => ({
          evidence_id: e.evidence_id,
          status: e.verification_status,
          source_uri: e.source_uri || '',
        })),
      }));

      await session.executeWrite(async (tx) => {
        await tx.run(
          `UNWIND $rows AS row
           MERGE (k:KnowledgeRecord {record_id: row.record_id})
           SET k.title = row.title,
               k.verification_status = row.verification_status,
               k.epistemic_class = row.epistemic_class,
               k.updated_at = row.created_at
           MERGE (d:Domain {name: row.domain})
           MERGE (k)-[:IN_DOMAIN]->(d)
           WITH k, row
           UNWIND row.evidence AS ev
           MERGE (e:Evidence {evidence_id: ev.evidence_id})
           SET e.status = ev.status,
               e.source_uri = ev.source_uri
           MERGE (k)-[:HAS_EVIDENCE]->(e)`,
          { rows }
        );
      });

      const edgesCount = rows.reduce((sum, r) => sum + 1 + r.evidence.length, 0);
      return {
        synced: true,
        mode: 'neo4j_bolt',
        nodes_synced: rows.length,
        edges_synced: edgesCount,
        triples_synced: 0,
        duration_ms: Date.now() - start,
      };
    } catch (err: any) {
      this.active = false;
      this.lastError = err?.message || String(err);
      return {
        synced: false,
        mode: 'local_snapshot_fallback',
        nodes_synced: 0,
        edges_synced: 0,
        triples_synced: 0,
        duration_ms: Date.now() - start,
        error: this.lastError || 'Neo4j sync failed',
      };
    } finally {
      await session.close();
    }
  }

  async syncTriples(
    taskId: string,
    triples: Array<{ source: string; source_type: string; relation: string; target: string; target_type: string }>
  ): Promise<number> {
    if (!this.isActive() || !this.driver || triples.length === 0) return 0;
    const session = this.driver.session();
    try {
      await session.executeWrite(async (tx) => {
        await tx.run(
          `UNWIND $triples AS t
           MERGE (s:KnowledgeEntity {name: t.source})
           SET s.entity_type = t.source_type
           MERGE (o:KnowledgeEntity {name: t.target})
           SET o.entity_type = t.target_type
           MERGE (s)-[r:RELATED_TO {relation: t.relation, task_id: $taskId}]->(o)`,
          { triples: triples.slice(0, 100), taskId }
        );
      });
      return triples.length;
    } catch {
      return 0;
    } finally {
      await session.close();
    }
  }

  async queryDomainGraph(domain?: string, limit: number = 50): Promise<{
    source: 'neo4j' | 'unavailable';
    nodes: Array<{ id: string; label: string; type: string; status: string }>;
    edges: Array<{ source: string; relation: string; target: string }>;
  }> {
    if (!this.isActive() || !this.driver) {
      return { source: 'unavailable', nodes: [], edges: [] };
    }
    const safeLimit = Math.max(1, Math.min(200, limit));
    const session = this.driver.session();
    try {
      const cypher = domain
        ? `MATCH (k:KnowledgeRecord)-[:IN_DOMAIN]->(d:Domain {name: $domain})
           OPTIONAL MATCH (k)-[:HAS_EVIDENCE]->(e:Evidence)
           RETURN k, d, collect(e) AS evs LIMIT $limit`
        : `MATCH (k:KnowledgeRecord)-[:IN_DOMAIN]->(d:Domain)
           OPTIONAL MATCH (k)-[:HAS_EVIDENCE]->(e:Evidence)
           RETURN k, d, collect(e) AS evs LIMIT $limit`;
      const res = await session.executeRead((tx) =>
        tx.run(cypher, { domain: domain || null, limit: neo4j.int(safeLimit) })
      );
      const nodes: Array<{ id: string; label: string; type: string; status: string }> = [];
      const edges: Array<{ source: string; relation: string; target: string }> = [];
      for (const rec of res.records) {
        const k = rec.get('k').properties;
        const d = rec.get('d').properties;
        nodes.push({
          id: String(k.record_id),
          label: String(k.title || k.record_id),
          type: String(k.epistemic_class || 'KnowledgeRecord'),
          status: String(k.verification_status || 'UNVERIFIED'),
        });
        edges.push({ source: String(k.record_id), relation: 'IN_DOMAIN', target: String(d.name) });
        const evs = rec.get('evs') as any[];
        for (const e of evs || []) {
          if (e?.properties?.evidence_id) {
            edges.push({
              source: String(k.record_id),
              relation: 'HAS_EVIDENCE',
              target: String(e.properties.evidence_id),
            });
          }
        }
      }
      return { source: 'neo4j', nodes, edges };
    } catch {
      return { source: 'unavailable', nodes: [], edges: [] };
    } finally {
      await session.close();
    }
  }

  getStatus() {
    return {
      configured: this.isConfigured(),
      active: this.active,
      total_syncs: this.totalSyncs,
      last_error: this.lastError,
    };
  }

  async close(): Promise<void> {
    if (this.driver) {
      await this.driver.close();
      this.driver = null;
    }
    this.active = false;
  }
}

let neo4jInstance: Neo4jGraphSync | null = null;

export function getNeo4jSync(): Neo4jGraphSync {
  if (!neo4jInstance) {
    neo4jInstance = new Neo4jGraphSync();
  }
  return neo4jInstance;
}
