import neo4j, { Driver } from 'neo4j-driver';
import { KnowledgeRecord, EvidenceRecord, KnowledgeLineageEdge } from './types.js';

export interface Neo4jSyncResult {
  synced: boolean;
  mode: 'neo4j_bolt' | 'local_snapshot_fallback';
  nodes_synced: number;
  edges_synced: number;
  lineage_edges_synced: number;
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
    evidenceLookup: (recordId: string) => EvidenceRecord[],
    lineageEdges: KnowledgeLineageEdge[] = []
  ): Promise<Neo4jSyncResult> {
    const start = Date.now();
    this.totalSyncs += 1;

    if (!this.isConfigured()) {
      const baseEdges = records.reduce((acc, r) => acc + 1 + r.evidence_ids.length, 0);
      return {
        synced: false,
        mode: 'local_snapshot_fallback',
        nodes_synced: records.length,
        edges_synced: baseEdges + lineageEdges.length,
        lineage_edges_synced: lineageEdges.length,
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
          lineage_edges_synced: 0,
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
        version: Number(r.metadata?.version || 1),
        created_at: r.created_at,
        evidence: evidenceLookup(r.record_id).map((e) => ({
          evidence_id: e.evidence_id,
          status: e.verification_status,
          source_uri: e.source_uri || '',
        })),
      }));

      const cappedLineage = lineageEdges.slice(0, 300).map((e) => ({
        edge_id: e.edge_id,
        source_record_id: e.source_record_id,
        source_claim_text: e.source_claim_text || '',
        target_id: e.target_record_id || e.target_uri || e.edge_id,
        target_is_record: Boolean(e.target_record_id),
        target_uri: e.target_uri || '',
        target_claim_text: e.target_claim_text || '',
        relation_type: e.relation_type,
        confidence: e.confidence,
        rationale: e.rationale || '',
        version: e.version,
        created_at: e.created_at,
      }));

      const supportsEdges = cappedLineage.filter((e) => e.relation_type === 'SUPPORTS');
      const contradictsEdges = cappedLineage.filter((e) => e.relation_type === 'CONTRADICTS');
      const supersedesEdges = cappedLineage.filter((e) => e.relation_type === 'SUPERSEDES');

      await session.executeWrite(async (tx) => {
        await tx.run(
          `UNWIND $rows AS row
           MERGE (k:KnowledgeRecord {record_id: row.record_id})
           SET k.title = row.title,
               k.verification_status = row.verification_status,
               k.epistemic_class = row.epistemic_class,
               k.version = row.version,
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

        const syncRelationBatch = async (
          relType: 'SUPPORTS' | 'CONTRADICTS' | 'SUPERSEDES',
          batch: typeof cappedLineage
        ) => {
          if (batch.length === 0) return;
          const recordEdges = batch.filter((e) => e.target_is_record);
          const externalEdges = batch.filter((e) => !e.target_is_record);

          if (recordEdges.length > 0) {
            await tx.run(
              `UNWIND $edges AS edge
               MERGE (s:KnowledgeRecord {record_id: edge.source_record_id})
               MERGE (t:KnowledgeRecord {record_id: edge.target_id})
               MERGE (s)-[r:${relType} {edge_id: edge.edge_id}]->(t)
               SET r.confidence = edge.confidence,
                   r.rationale = edge.rationale,
                   r.source_claim = edge.source_claim_text,
                   r.target_claim = edge.target_claim_text,
                   r.version = edge.version,
                   r.created_at = edge.created_at`,
              { edges: recordEdges }
            );
          }

          if (externalEdges.length > 0) {
            await tx.run(
              `UNWIND $edges AS edge
               MERGE (s:KnowledgeRecord {record_id: edge.source_record_id})
               MERGE (t:ScholarlySource {uri: edge.target_id})
               SET t.label = edge.target_claim_text
               MERGE (s)-[r:${relType} {edge_id: edge.edge_id}]->(t)
               SET r.confidence = edge.confidence,
                   r.rationale = edge.rationale,
                   r.source_claim = edge.source_claim_text,
                   r.target_claim = edge.target_claim_text,
                   r.version = edge.version,
                   r.created_at = edge.created_at`,
              { edges: externalEdges }
            );
          }
        };

        await syncRelationBatch('SUPPORTS', supportsEdges);
        await syncRelationBatch('CONTRADICTS', contradictsEdges);
        await syncRelationBatch('SUPERSEDES', supersedesEdges);
      });

      const baseEdgesCount = rows.reduce((sum, r) => sum + 1 + r.evidence.length, 0);
      return {
        synced: true,
        mode: 'neo4j_bolt',
        nodes_synced: rows.length,
        edges_synced: baseEdgesCount + cappedLineage.length,
        lineage_edges_synced: cappedLineage.length,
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
        lineage_edges_synced: 0,
        triples_synced: 0,
        duration_ms: Date.now() - start,
        error: this.lastError || 'Neo4j sync failed',
      };
    } finally {
      await session.close();
    }
  }

  async syncLineageEdges(edges: KnowledgeLineageEdge[]): Promise<number> {
    if (!this.isActive() || !this.driver || edges.length === 0) return 0;
    const res = await this.syncKnowledgeRecords([], () => [], edges);
    return res.lineage_edges_synced;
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
    edges: Array<{ source: string; relation: string; target: string; confidence?: number }>;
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
           OPTIONAL MATCH (k)-[lin:SUPPORTS|CONTRADICTS|SUPERSEDES]->(tgt)
           RETURN k, d, collect(DISTINCT e) AS evs,
                  collect(DISTINCT { rel: type(lin), conf: lin.confidence, target_id: COALESCE(tgt.record_id, tgt.uri) }) AS lineage
           LIMIT $limit`
        : `MATCH (k:KnowledgeRecord)-[:IN_DOMAIN]->(d:Domain)
           OPTIONAL MATCH (k)-[:HAS_EVIDENCE]->(e:Evidence)
           OPTIONAL MATCH (k)-[lin:SUPPORTS|CONTRADICTS|SUPERSEDES]->(tgt)
           RETURN k, d, collect(DISTINCT e) AS evs,
                  collect(DISTINCT { rel: type(lin), conf: lin.confidence, target_id: COALESCE(tgt.record_id, tgt.uri) }) AS lineage
           LIMIT $limit`;
      const res = await session.executeRead((tx) =>
        tx.run(cypher, { domain: domain || null, limit: neo4j.int(safeLimit) })
      );
      const nodes: Array<{ id: string; label: string; type: string; status: string }> = [];
      const edges: Array<{ source: string; relation: string; target: string; confidence?: number }> = [];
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
        const lineage = rec.get('lineage') as any[];
        for (const lin of lineage || []) {
          if (lin?.rel && lin?.target_id) {
            edges.push({
              source: String(k.record_id),
              relation: String(lin.rel),
              target: String(lin.target_id),
              confidence: typeof lin.conf === 'number' ? lin.conf : undefined,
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
