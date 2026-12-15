import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import {
  KnowledgeRecord,
  ExecutionRecord,
  NodeRecord,
  NodeConnection,
  CombinedReport,
  AuditEvent,
} from './types.js';
import { RemoteJobRecord } from './distributed.js';
import { registerPostgresStatusHook } from './storage.js';

export interface PostgresSemanticHit {
  record: KnowledgeRecord;
  similarity_score: number;
}

export class PostgresStorageAdapter {
  private pool: Pool | null = null;
  private active = false;
  private lastError: string | null = null;

  async init(connectionString?: string): Promise<boolean> {
    const url = (connectionString ?? process.env.DATABASE_URL)?.trim();
    if (!url) {
      this.active = false;
      return false;
    }

    try {
      if (!this.pool) {
        this.pool = new Pool({
          connectionString: url,
          max: 12,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 3000,
        });
      }

      const client = await this.pool.connect();
      try {
        await client.query('SELECT 1');
        const migDir = path.resolve(process.cwd(), 'database', 'migrations');
        for (const file of [
          '001_postgres_pgvector.sql',
          '002_runtime_cluster_tables.sql',
          '003_auth_tenants_dlq_sandbox.sql',
          '004_neural_rag_s3_neo4j.sql',
          '005_evolution_e1_e2_e3.sql',
          '006_evolution_e4_e5.sql',
          '007_v1_hardening.sql',
          '008_v1_scholarly_grounding.sql',
          '009_v1_1_rag_hardening.sql',
          '010_v1_4_lineage_scholarly_cache.sql',
        ]) {
          const full = path.join(migDir, file);
          if (fs.existsSync(full)) {
            const sql = fs.readFileSync(full, 'utf-8');
            await client.query(sql);
          }
        }
        this.active = true;
        this.lastError = null;
        return true;
      } finally {
        client.release();
      }
    } catch (err: any) {
      this.active = false;
      this.lastError = err?.message || String(err);
      return false;
    }
  }

  isActive(): boolean {
    return this.active && this.pool !== null;
  }

  getPool(): Pool | null {
    return this.pool;
  }

  getStatus() {
    return {
      active: this.active,
      pool_ready: this.pool !== null,
      last_error: this.lastError,
    };
  }

  // ---------- Nodes & Connections (Phase 8.2) ----------

  async upsertNode(node: NodeRecord, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO nodes
        (external_node_id, tenant_id, node_type, name, version, status, protocol_version, metadata, data_json, last_heartbeat, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::timestamptz, NOW())
       ON CONFLICT (external_node_id) DO UPDATE SET
        tenant_id = EXCLUDED.tenant_id,
        node_type = EXCLUDED.node_type,
        name = EXCLUDED.name,
        version = EXCLUDED.version,
        status = EXCLUDED.status,
        metadata = EXCLUDED.metadata,
        data_json = EXCLUDED.data_json,
        last_heartbeat = EXCLUDED.last_heartbeat,
        updated_at = NOW()`,
      [
        node.node_id,
        tenantId,
        node.node_type,
        node.name,
        node.version,
        node.status,
        node.protocol_versions?.[0] || '0.2',
        JSON.stringify(node.metadata || {}),
        JSON.stringify(node),
        node.last_heartbeat || new Date().toISOString(),
      ]
    );
  }

  async getNode(nodeId: string, tenantId?: string): Promise<NodeRecord | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = tenantId
      ? await this.pool.query(
          "SELECT data_json FROM nodes WHERE external_node_id = $1 AND (tenant_id = $2 OR tenant_id = 'default') LIMIT 1",
          [nodeId, tenantId]
        )
      : await this.pool.query('SELECT data_json FROM nodes WHERE external_node_id = $1 LIMIT 1', [nodeId]);
    return (res.rows[0]?.data_json as NodeRecord) || null;
  }

  async listNodes(tenantId?: string): Promise<NodeRecord[]> {
    if (!this.isActive() || !this.pool) return [];
    const res = tenantId
      ? await this.pool.query(
          "SELECT data_json FROM nodes WHERE tenant_id = $1 OR tenant_id = 'default' ORDER BY updated_at DESC",
          [tenantId]
        )
      : await this.pool.query('SELECT data_json FROM nodes ORDER BY updated_at DESC');
    return res.rows.map((r: any) => r.data_json as NodeRecord);
  }

  async deleteNode(nodeId: string, tenantId?: string): Promise<boolean> {
    if (!this.isActive() || !this.pool) return false;
    const res = tenantId
      ? await this.pool.query('DELETE FROM nodes WHERE external_node_id = $1 AND tenant_id = $2', [nodeId, tenantId])
      : await this.pool.query('DELETE FROM nodes WHERE external_node_id = $1', [nodeId]);
    return (res.rowCount || 0) > 0;
  }

  async upsertConnection(conn: NodeConnection, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO node_connections (connection_id, source_node_id, target_node_id, relation_type, tenant_id, data_json)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (connection_id) DO UPDATE SET
        relation_type = EXCLUDED.relation_type,
        data_json = EXCLUDED.data_json`,
      [conn.connection_id, conn.source_node_id, conn.target_node_id, conn.relation_type, tenantId, JSON.stringify(conn)]
    );
  }

  async listConnections(tenantId?: string): Promise<NodeConnection[]> {
    if (!this.isActive() || !this.pool) return [];
    const res = tenantId
      ? await this.pool.query("SELECT data_json FROM node_connections WHERE tenant_id = $1 OR tenant_id = 'default'", [
          tenantId,
        ])
      : await this.pool.query('SELECT data_json FROM node_connections');
    return res.rows.map((r: any) => r.data_json as NodeConnection);
  }

  async deleteConnection(connectionId: string): Promise<boolean> {
    if (!this.isActive() || !this.pool) return false;
    const res = await this.pool.query('DELETE FROM node_connections WHERE connection_id = $1', [connectionId]);
    return (res.rowCount || 0) > 0;
  }

  // ---------- Tasks (Phase 8.3) ----------

  async upsertTask(report: CombinedReport, tenantId: string = 'default', idempotencyKey?: string | null): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO tasks
        (external_task_id, idempotency_key, tenant_id, title, description, status, output, report_json, created_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::timestamptz, $10::timestamptz)
       ON CONFLICT (external_task_id) DO UPDATE SET
        status = EXCLUDED.status,
        output = EXCLUDED.output,
        report_json = EXCLUDED.report_json,
        completed_at = EXCLUDED.completed_at`,
      [
        report.task_id,
        idempotencyKey || null,
        tenantId,
        report.title,
        report.question || '',
        report.status,
        JSON.stringify(report.final_outcome || {}),
        JSON.stringify(report),
        report.created_at,
        report.completed_at || null,
      ]
    );
  }

  async getTask(taskId: string, tenantId?: string): Promise<CombinedReport | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = tenantId
      ? await this.pool.query('SELECT report_json FROM tasks WHERE external_task_id = $1 AND tenant_id = $2 LIMIT 1', [
          taskId,
          tenantId,
        ])
      : await this.pool.query('SELECT report_json FROM tasks WHERE external_task_id = $1 LIMIT 1', [taskId]);
    return (res.rows[0]?.report_json as CombinedReport) || null;
  }

  async getTaskByIdempotencyKey(idempotencyKey: string, tenantId: string = 'default'): Promise<CombinedReport | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = await this.pool.query(
      'SELECT report_json FROM tasks WHERE idempotency_key = $1 AND tenant_id = $2 LIMIT 1',
      [idempotencyKey, tenantId]
    );
    return (res.rows[0]?.report_json as CombinedReport) || null;
  }

  async listTasks(tenantId?: string, limit: number = 100): Promise<CombinedReport[]> {
    if (!this.isActive() || !this.pool) return [];
    const safeLimit = Math.max(1, Math.min(200, limit));
    const res = tenantId
      ? await this.pool.query(
          'SELECT report_json FROM tasks WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2',
          [tenantId, safeLimit]
        )
      : await this.pool.query('SELECT report_json FROM tasks ORDER BY created_at DESC LIMIT $1', [safeLimit]);
    return res.rows.map((r: any) => r.report_json as CombinedReport);
  }

  // ---------- Workflows (Phase 8.4) ----------

  async upsertWorkflow(wf: { workflow_id: string; status: string }, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO workflow_checkpoints (workflow_id, status, tenant_id, state_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW())
       ON CONFLICT (workflow_id) DO UPDATE SET
        status = EXCLUDED.status,
        state_json = EXCLUDED.state_json,
        updated_at = NOW()`,
      [wf.workflow_id, wf.status, tenantId, JSON.stringify(wf)]
    );
  }

  async getWorkflow<T = any>(workflowId: string, tenantId?: string): Promise<T | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = tenantId
      ? await this.pool.query(
          'SELECT state_json FROM workflow_checkpoints WHERE workflow_id = $1 AND tenant_id = $2 LIMIT 1',
          [workflowId, tenantId]
        )
      : await this.pool.query('SELECT state_json FROM workflow_checkpoints WHERE workflow_id = $1 LIMIT 1', [
          workflowId,
        ]);
    return (res.rows[0]?.state_json as T) || null;
  }

  async listWorkflows<T = any>(tenantId?: string): Promise<T[]> {
    if (!this.isActive() || !this.pool) return [];
    const res = tenantId
      ? await this.pool.query(
          'SELECT state_json FROM workflow_checkpoints WHERE tenant_id = $1 ORDER BY updated_at DESC',
          [tenantId]
        )
      : await this.pool.query('SELECT state_json FROM workflow_checkpoints ORDER BY updated_at DESC');
    return res.rows.map((r: any) => r.state_json as T);
  }

  // ---------- Audit Logs (Phase 8.5) ----------

  async insertAuditEvent(evt: AuditEvent, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO audit_events (event_id, tenant_id, actor_id, action, resource_type, resource_id, event_data, data_json, prev_hash, event_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11::timestamptz)
       ON CONFLICT (event_id) WHERE event_id IS NOT NULL DO NOTHING`,
      [
        evt.event_id,
        tenantId,
        evt.actor_node_id,
        evt.action,
        'iuin_resource',
        evt.target_id,
        JSON.stringify({ detail: evt.detail, classification: evt.classification }),
        JSON.stringify(evt),
        evt.prev_hash || null,
        evt.event_hash || null,
        evt.timestamp,
      ]
    );
  }

  async listAuditEvents(tenantId?: string, limit: number = 100): Promise<AuditEvent[]> {
    if (!this.isActive() || !this.pool) return [];
    const safeLimit = Math.max(1, Math.min(500, limit));
    const res = tenantId
      ? await this.pool.query(
          "SELECT data_json FROM audit_events WHERE tenant_id = $1 OR tenant_id = 'default' ORDER BY created_at DESC LIMIT $2",
          [tenantId, safeLimit]
        )
      : await this.pool.query('SELECT data_json FROM audit_events ORDER BY created_at DESC LIMIT $1', [safeLimit]);
    return res.rows.map((r: any) => r.data_json as AuditEvent);
  }

  // ---------- Knowledge, Workers, DLQ & Sandbox ----------

  async upsertKnowledgeRecord(rec: KnowledgeRecord, embedding: number[], tenantId?: string): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    const vecLiteral = `[${embedding.join(',')}]`;
    const resolvedTenant = String(rec.metadata?.tenant_id || tenantId || 'default');
    const provider = String(rec.metadata?.embedding_provider || 'local_hash');
    const model = String(rec.metadata?.embedding_model || 'feature-hash-128d');
    const rawDims = Number(rec.metadata?.embedding_raw_dimensions || embedding.length || 128);
    await this.pool.query(
      `INSERT INTO knowledge_embeddings
        (record_id, tenant_id, title, domain, epistemic_class, verification_status, content_hash, embedding, embedding_provider, embedding_model, raw_dimensions, metadata, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector, $9, $10, $11, $12::jsonb, $13::jsonb, NOW())
       ON CONFLICT (record_id) DO UPDATE SET
        tenant_id = EXCLUDED.tenant_id,
        title = EXCLUDED.title,
        domain = EXCLUDED.domain,
        epistemic_class = EXCLUDED.epistemic_class,
        verification_status = EXCLUDED.verification_status,
        content_hash = EXCLUDED.content_hash,
        embedding = EXCLUDED.embedding,
        embedding_provider = EXCLUDED.embedding_provider,
        embedding_model = EXCLUDED.embedding_model,
        raw_dimensions = EXCLUDED.raw_dimensions,
        metadata = EXCLUDED.metadata,
        data_json = EXCLUDED.data_json,
        updated_at = NOW()`,
      [
        rec.record_id,
        resolvedTenant,
        rec.title,
        rec.domain,
        rec.metadata?.epistemic_class || 'UNVERIFIED',
        rec.verification_status,
        rec.metadata?.content_hash || '',
        vecLiteral,
        provider,
        model,
        rawDims,
        JSON.stringify(rec.metadata || {}),
        JSON.stringify(rec),
      ]
    );
  }

  async findKnowledgeByContentHash(contentHash: string, tenantId?: string): Promise<KnowledgeRecord | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = tenantId
      ? await this.pool.query(
          'SELECT data_json FROM knowledge_embeddings WHERE content_hash = $1 AND tenant_id = $2 LIMIT 1',
          [contentHash, tenantId]
        )
      : await this.pool.query(
          'SELECT data_json FROM knowledge_embeddings WHERE content_hash = $1 LIMIT 1',
          [contentHash]
        );
    return res.rows[0]?.data_json ? (res.rows[0].data_json as KnowledgeRecord) : null;
  }

  async semanticSearchKnowledge(
    queryEmbedding: number[],
    topK: number = 5,
    domain?: string,
    tenantId?: string
  ): Promise<PostgresSemanticHit[]> {
    if (!this.isActive() || !this.pool) return [];
    const vecLiteral = `[${queryEmbedding.join(',')}]`;
    const limit = Math.max(1, Math.min(25, topK));

    const clauses: string[] = [];
    const params: any[] = [vecLiteral];
    if (domain) {
      params.push(domain);
      clauses.push(`domain = $${params.length}`);
    }
    if (tenantId) {
      params.push(tenantId);
      clauses.push(`tenant_id = $${params.length}`);
    }
    params.push(limit);
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await this.pool.query(
      `SELECT data_json, GREATEST(0, 1 - (embedding <=> $1::vector)) AS similarity
       FROM knowledge_embeddings
       ${whereSql}
       ORDER BY embedding <=> $1::vector ASC
       LIMIT $${params.length}`,
      params
    );

    return res.rows.map((r: any) => ({
      record: r.data_json as KnowledgeRecord,
      similarity_score: Math.round(Number(r.similarity || 0) * 1000) / 1000,
    }));
  }

  async hybridSearchKnowledge(
    queryText: string,
    queryEmbedding: number[],
    options?: {
      topK?: number;
      domain?: string;
      tenantId?: string;
      alpha?: number;
      rrfK?: number;
    }
  ): Promise<Array<{
    record: KnowledgeRecord;
    hybrid_score: number;
    lexical_rank: number | null;
    vector_rank: number | null;
    bm25_score: number;
    similarity_score: number;
  }>> {
    if (!this.isActive() || !this.pool) return [];
    const vecLiteral = `[${queryEmbedding.join(',')}]`;
    const topK = Math.max(1, Math.min(25, options?.topK ?? 5));
    const alpha = Math.max(0, Math.min(1, options?.alpha ?? 0.55));
    const rrfK = Math.max(1, Math.min(200, options?.rrfK ?? 60));
    const candidateLimit = Math.max(topK * 4, 25);

    const filterClauses: string[] = [];
    const filterParams: any[] = [];
    if (options?.domain) {
      filterParams.push(options.domain);
      filterClauses.push(`domain = $${filterParams.length + 2}`);
    }
    if (options?.tenantId) {
      filterParams.push(options.tenantId);
      filterClauses.push(`tenant_id = $${filterParams.length + 2}`);
    }
    const baseWhere = filterClauses.length ? `AND ${filterClauses.join(' AND ')}` : '';
    const vecWhere = filterClauses.length ? `WHERE ${filterClauses.join(' AND ')}` : '';

    const sql = `
      WITH vec AS (
        SELECT record_id, data_json,
               GREATEST(0, 1 - (embedding <=> $1::vector)) AS similarity_score,
               ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector ASC) AS vec_rank
        FROM knowledge_embeddings
        ${vecWhere}
        ORDER BY embedding <=> $1::vector ASC
        LIMIT ${candidateLimit}
      ),
      lex AS (
        SELECT record_id, data_json,
               ts_rank_cd(search_tsv, websearch_to_tsquery('english', $2)) AS bm25_score,
               ROW_NUMBER() OVER (ORDER BY ts_rank_cd(search_tsv, websearch_to_tsquery('english', $2)) DESC) AS lex_rank
        FROM knowledge_embeddings
        WHERE search_tsv @@ websearch_to_tsquery('english', $2) ${baseWhere}
        ORDER BY bm25_score DESC
        LIMIT ${candidateLimit}
      ),
      fused AS (
        SELECT
          COALESCE(v.record_id, l.record_id) AS record_id,
          COALESCE(v.data_json, l.data_json) AS data_json,
          v.vec_rank,
          l.lex_rank,
          COALESCE(v.similarity_score, 0) AS similarity_score,
          COALESCE(l.bm25_score, 0) AS bm25_score,
          (
            CASE WHEN l.lex_rank IS NOT NULL THEN ${(1 - alpha).toFixed(4)} / (${rrfK} + l.lex_rank) ELSE 0 END +
            CASE WHEN v.vec_rank IS NOT NULL THEN ${alpha.toFixed(4)} / (${rrfK} + v.vec_rank) ELSE 0 END
          ) AS raw_rrf
        FROM vec v
        FULL OUTER JOIN lex l ON v.record_id = l.record_id
      )
      SELECT record_id, data_json, vec_rank, lex_rank, similarity_score, bm25_score, raw_rrf
      FROM fused
      ORDER BY raw_rrf DESC, similarity_score DESC
      LIMIT ${topK}
    `;

    const res = await this.pool.query(sql, [vecLiteral, queryText, ...filterParams]);
    const maxTheoretical = 1 / (rrfK + 1);
    return res.rows.map((r: any) => ({
      record: r.data_json as KnowledgeRecord,
      hybrid_score: Math.min(1, Math.round((Number(r.raw_rrf || 0) / maxTheoretical) * 1000) / 1000),
      lexical_rank: r.lex_rank ? Number(r.lex_rank) : null,
      vector_rank: r.vec_rank ? Number(r.vec_rank) : null,
      bm25_score: Math.round(Number(r.bm25_score || 0) * 1000) / 1000,
      similarity_score: Math.round(Number(r.similarity_score || 0) * 1000) / 1000,
    }));
  }

  async upsertWorkerJob(job: RemoteJobRecord, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO worker_jobs
        (job_id, task_id, tenant_id, status, require_gpu, assigned_worker_id, lease_expires_at, attempts, max_attempts, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::timestamptz, $12::timestamptz)
       ON CONFLICT (job_id) DO UPDATE SET
        status = EXCLUDED.status,
        assigned_worker_id = EXCLUDED.assigned_worker_id,
        lease_expires_at = EXCLUDED.lease_expires_at,
        attempts = EXCLUDED.attempts,
        data_json = EXCLUDED.data_json,
        updated_at = EXCLUDED.updated_at`,
      [
        job.job_id,
        job.task_id,
        (job as any).tenant_id || tenantId,
        job.status,
        job.require_gpu,
        job.assigned_worker_id,
        job.lease_expires_at,
        (job as any).attempts || 0,
        (job as any).max_attempts || 3,
        JSON.stringify(job),
        job.created_at,
        job.updated_at,
      ]
    );
  }

  async leaseNextJobAtomic(workerId: string, workerHasGpu: boolean, leaseSeconds: number = 120): Promise<RemoteJobRecord | null> {
    if (!this.isActive() || !this.pool) return null;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE worker_jobs
         SET status = 'queued', assigned_worker_id = NULL, lease_expires_at = NULL, updated_at = NOW()
         WHERE status = 'leased' AND lease_expires_at IS NOT NULL AND lease_expires_at < NOW()`
      );

      const candidate = await client.query(
        `SELECT job_id, data_json FROM worker_jobs
         WHERE status = 'queued' AND ($1::boolean = TRUE OR require_gpu = FALSE)
         ORDER BY updated_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [workerHasGpu]
      );

      if (candidate.rows.length === 0) {
        await client.query('COMMIT');
        return null;
      }

      const job = candidate.rows[0].data_json as RemoteJobRecord;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
      job.status = 'leased';
      job.assigned_worker_id = workerId;
      job.lease_expires_at = expiresAt;
      job.updated_at = now.toISOString();

      await client.query(
        `UPDATE worker_jobs
         SET status = 'leased', assigned_worker_id = $1, lease_expires_at = $2::timestamptz,
             data_json = $3::jsonb, updated_at = NOW()
         WHERE job_id = $4`,
        [workerId, expiresAt, JSON.stringify(job), job.job_id]
      );

      await client.query('COMMIT');
      return job;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async upsertExecution(exec: ExecutionRecord): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO worker_executions (execution_id, task_id, worker_id, status, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
       ON CONFLICT (execution_id) DO UPDATE SET
        worker_id = EXCLUDED.worker_id,
        status = EXCLUDED.status,
        data_json = EXCLUDED.data_json,
        updated_at = NOW()`,
      [exec.execution_id, exec.task_id, exec.worker_id, exec.status, JSON.stringify(exec)]
    );
  }

  async insertDlqEntry(entry: {
    dlq_id: string;
    job_id: string;
    task_id: string;
    tenant_id: string;
    reason: string;
    attempts: number;
    payload: Record<string, any>;
    failed_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO worker_dlq (dlq_id, job_id, task_id, tenant_id, reason, attempts, payload_json, failed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz)
       ON CONFLICT (dlq_id) DO NOTHING`,
      [
        entry.dlq_id,
        entry.job_id,
        entry.task_id,
        entry.tenant_id,
        entry.reason,
        entry.attempts,
        JSON.stringify(entry.payload),
        entry.failed_at,
      ]
    );
  }

  async insertPluginExecution(rec: {
    exec_id: string;
    listing_id: string;
    tenant_id: string;
    actor_id: string;
    sandbox_mode: string;
    status: string;
    duration_ms: number;
    result?: any;
    error?: string | null;
    created_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO plugin_executions (exec_id, listing_id, tenant_id, actor_id, sandbox_mode, status, duration_ms, result_json, error, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::timestamptz)`,
      [
        rec.exec_id,
        rec.listing_id,
        rec.tenant_id,
        rec.actor_id,
        rec.sandbox_mode,
        rec.status,
        rec.duration_ms,
        rec.result !== undefined ? JSON.stringify(rec.result) : null,
        rec.error || null,
        rec.created_at,
      ]
    );
  }

  // ---------- NLI Verifications & Artifacts (Track 3) ----------

  async insertNliVerification(rec: {
    verification_id: string;
    claim_id?: string | null;
    record_id?: string | null;
    tenant_id: string;
    claim_text: string;
    evidence_text: string;
    source_uri?: string | null;
    label: string;
    confidence: number;
    citation_reachable?: boolean | null;
    citation_status_code?: number | null;
    method: string;
    rationale: string;
    scholarly_grounding?: any;
    created_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO nli_verifications
        (verification_id, claim_id, record_id, tenant_id, claim_text, evidence_text, source_uri, label, confidence, citation_reachable, citation_status_code, method, rationale, scholarly_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::timestamptz)
       ON CONFLICT (verification_id) DO NOTHING`,
      [
        rec.verification_id,
        rec.claim_id || null,
        rec.record_id || null,
        rec.tenant_id,
        rec.claim_text,
        rec.evidence_text,
        rec.source_uri || null,
        rec.label,
        rec.confidence,
        rec.citation_reachable ?? null,
        rec.citation_status_code ?? null,
        rec.method,
        rec.rationale,
        rec.scholarly_grounding ? JSON.stringify(rec.scholarly_grounding) : null,
        rec.created_at,
      ]
    );
  }

  async upsertArtifact(art: {
    artifact_id: string;
    task_id?: string | null;
    tenant_id: string;
    kind: string;
    filename: string;
    content_type: string;
    byte_size: number;
    sha256: string;
    storage_backend: string;
    s3_bucket?: string | null;
    s3_key?: string | null;
    local_path?: string | null;
    metadata?: Record<string, any>;
    created_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO artifacts
        (artifact_id, task_id, tenant_id, kind, filename, content_type, byte_size, sha256, storage_backend, s3_bucket, s3_key, local_path, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::timestamptz)
       ON CONFLICT (artifact_id) DO UPDATE SET
        storage_backend = EXCLUDED.storage_backend,
        s3_bucket = EXCLUDED.s3_bucket,
        s3_key = EXCLUDED.s3_key,
        local_path = EXCLUDED.local_path,
        metadata = EXCLUDED.metadata`,
      [
        art.artifact_id,
        art.task_id || null,
        art.tenant_id,
        art.kind,
        art.filename,
        art.content_type,
        art.byte_size,
        art.sha256,
        art.storage_backend,
        art.s3_bucket || null,
        art.s3_key || null,
        art.local_path || null,
        JSON.stringify(art.metadata || {}),
        art.created_at,
      ]
    );
  }

  async insertModelTelemetry(rec: {
    telemetry_id: string;
    model_id: string;
    node_id: string;
    task_id?: string | null;
    provider: string;
    latency_ms: number;
    prompt_tokens: number;
    completion_tokens: number;
    estimated_cost_usd: number;
    success: boolean;
    error?: string | null;
    created_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO model_telemetry
        (telemetry_id, model_id, node_id, task_id, provider, latency_ms, prompt_tokens, completion_tokens, estimated_cost_usd, success, error, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz)
       ON CONFLICT (telemetry_id) DO NOTHING`,
      [
        rec.telemetry_id,
        rec.model_id,
        rec.node_id,
        rec.task_id || null,
        rec.provider,
        rec.latency_ms,
        rec.prompt_tokens,
        rec.completion_tokens,
        rec.estimated_cost_usd,
        rec.success,
        rec.error || null,
        rec.created_at,
      ]
    );
  }

  // ---------- Stage E4: Federated UICP Keys, Multi-Source NLI & Retention ----------

  async upsertNodeSigningKey(row: {
    key_id: string;
    node_id: string;
    tenant_id: string;
    algorithm: string;
    public_key_pem: string;
    private_key_wrapped: string | null;
    fingerprint_sha256: string;
    status: string;
    version: number;
    expires_at: string | null;
    rotated_from_key_id: string | null;
    created_at: string;
    revoked_at: string | null;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO node_signing_keys
        (key_id, node_id, tenant_id, algorithm, public_key_pem, private_key_wrapped, fingerprint_sha256, status, version, expires_at, rotated_from_key_id, created_at, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11, $12::timestamptz, $13::timestamptz)
       ON CONFLICT (key_id) DO UPDATE SET
        status = EXCLUDED.status,
        expires_at = EXCLUDED.expires_at,
        revoked_at = EXCLUDED.revoked_at`,
      [
        row.key_id,
        row.node_id,
        row.tenant_id,
        row.algorithm,
        row.public_key_pem,
        row.private_key_wrapped,
        row.fingerprint_sha256,
        row.status,
        row.version,
        row.expires_at,
        row.rotated_from_key_id,
        row.created_at,
        row.revoked_at,
      ]
    );
  }

  async insertNliMultiVerification(rec: {
    multi_id: string;
    claim_id?: string | null;
    record_id?: string | null;
    tenant_id: string;
    claim_text: string;
    consensus_label: string;
    aggregate_confidence: number;
    average_citation_quality: number;
    has_conflict: boolean;
    recommended_status: string;
    sources: any[];
    created_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO nli_multi_verifications
        (multi_id, claim_id, record_id, tenant_id, claim_text, consensus_label, aggregate_confidence, average_citation_quality, has_conflict, recommended_status, sources_count, sources_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::timestamptz)
       ON CONFLICT (multi_id) DO NOTHING`,
      [
        rec.multi_id,
        rec.claim_id || null,
        rec.record_id || null,
        rec.tenant_id,
        rec.claim_text,
        rec.consensus_label,
        rec.aggregate_confidence,
        rec.average_citation_quality,
        rec.has_conflict,
        rec.recommended_status,
        rec.sources.length,
        JSON.stringify(rec.sources),
        rec.created_at,
      ]
    );
  }

  async upsertRetentionPolicy(policy: {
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
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO retention_policies
        (policy_id, tenant_id, tasks_ttl_days, audit_ttl_days, nli_ttl_days, memory_ttl_days, artifacts_ttl_days, sandbox_ttl_days, auto_purge_enabled, last_run_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz)
       ON CONFLICT (tenant_id) DO UPDATE SET
        tasks_ttl_days = EXCLUDED.tasks_ttl_days,
        audit_ttl_days = EXCLUDED.audit_ttl_days,
        nli_ttl_days = EXCLUDED.nli_ttl_days,
        memory_ttl_days = EXCLUDED.memory_ttl_days,
        artifacts_ttl_days = EXCLUDED.artifacts_ttl_days,
        sandbox_ttl_days = EXCLUDED.sandbox_ttl_days,
        auto_purge_enabled = EXCLUDED.auto_purge_enabled,
        last_run_at = EXCLUDED.last_run_at,
        updated_at = EXCLUDED.updated_at`,
      [
        policy.policy_id,
        policy.tenant_id,
        policy.tasks_ttl_days,
        policy.audit_ttl_days,
        policy.nli_ttl_days,
        policy.memory_ttl_days,
        policy.artifacts_ttl_days,
        policy.sandbox_ttl_days,
        policy.auto_purge_enabled,
        policy.last_run_at,
        policy.updated_at,
      ]
    );
  }

  async insertRetentionRun(run: {
    run_id: string;
    tenant_id: string | null;
    actor_id: string;
    dry_run: boolean;
    deleted_counts: Record<string, number>;
    started_at: string;
    completed_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO retention_runs (run_id, tenant_id, actor_id, dry_run, deleted_counts_json, started_at, completed_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, $7::timestamptz)
       ON CONFLICT (run_id) DO NOTHING`,
      [
        run.run_id,
        run.tenant_id,
        run.actor_id,
        run.dry_run,
        JSON.stringify(run.deleted_counts),
        run.started_at,
        run.completed_at,
      ]
    );
  }

  async upsertMarketplaceListing(item: {
    listing_id: string;
    listing_type: string;
    status: string;
    security_review: string;
    publisher: string;
    metadata?: Record<string, any>;
  }, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    const sigStatus = String(item.metadata?.signature_status || 'unsigned');
    await this.pool.query(
      `INSERT INTO marketplace_listings
        (listing_id, tenant_id, listing_type, status, security_review, publisher, signature_status, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())
       ON CONFLICT (listing_id) DO UPDATE SET
        status = EXCLUDED.status,
        security_review = EXCLUDED.security_review,
        signature_status = EXCLUDED.signature_status,
        data_json = EXCLUDED.data_json,
        updated_at = NOW()`,
      [item.listing_id, tenantId, item.listing_type, item.status, item.security_review, item.publisher, sigStatus, JSON.stringify(item)]
    );
  }

  async listMarketplaceListings<T = any>(): Promise<T[]> {
    if (!this.isActive() || !this.pool) return [];
    const res = await this.pool.query('SELECT data_json FROM marketplace_listings ORDER BY updated_at DESC');
    return res.rows.map((r: any) => r.data_json as T);
  }

  async upsertMarketplacePublisherKey(row: {
    pub_key_id: string;
    publisher_id: string;
    tenant_id: string;
    algorithm: string;
    public_key_pem: string;
    fingerprint_sha256: string;
    status: string;
    created_at: string;
    revoked_at: string | null;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO marketplace_publisher_keys
        (pub_key_id, publisher_id, tenant_id, algorithm, public_key_pem, fingerprint_sha256, status, created_at, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz)
       ON CONFLICT (pub_key_id) DO UPDATE SET
        status = EXCLUDED.status,
        revoked_at = EXCLUDED.revoked_at`,
      [
        row.pub_key_id,
        row.publisher_id,
        row.tenant_id,
        row.algorithm,
        row.public_key_pem,
        row.fingerprint_sha256,
        row.status,
        row.created_at,
        row.revoked_at,
      ]
    );
  }

  async listMarketplacePublisherKeys<T = any>(publisherId?: string): Promise<T[]> {
    if (!this.isActive() || !this.pool) return [];
    const res = publisherId
      ? await this.pool.query('SELECT * FROM marketplace_publisher_keys WHERE publisher_id = $1 ORDER BY created_at DESC', [publisherId])
      : await this.pool.query('SELECT * FROM marketplace_publisher_keys ORDER BY created_at DESC');
    return res.rows as T[];
  }

  async upsertMemoryEntry(entry: {
    memory_id: string;
    scope: string;
    owner_id: string;
    key_name: string;
    expires_at: string | null;
    created_at: string;
  }, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO memory_entries (memory_id, tenant_id, scope, owner_id, key_name, expires_at, data_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb, $8::timestamptz)
       ON CONFLICT (memory_id) DO UPDATE SET data_json = EXCLUDED.data_json, expires_at = EXCLUDED.expires_at`,
      [entry.memory_id, tenantId, entry.scope, entry.owner_id, entry.key_name, entry.expires_at, JSON.stringify(entry), entry.created_at]
    );
  }

  async listMemoryEntries<T = any>(tenantId?: string): Promise<T[]> {
    if (!this.isActive() || !this.pool) return [];
    const nowIso = new Date().toISOString();
    await this.pool.query('DELETE FROM memory_entries WHERE expires_at IS NOT NULL AND expires_at < $1::timestamptz', [nowIso]);
    const res = tenantId
      ? await this.pool.query('SELECT data_json FROM memory_entries WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId])
      : await this.pool.query('SELECT data_json FROM memory_entries ORDER BY created_at DESC');
    return res.rows.map((r: any) => r.data_json as T);
  }

  async deleteMemoryEntry(memoryId: string): Promise<boolean> {
    if (!this.isActive() || !this.pool) return false;
    const res = await this.pool.query('DELETE FROM memory_entries WHERE memory_id = $1', [memoryId]);
    return (res.rowCount ?? 0) > 0;
  }

  async upsertCustomDomain(domainKey: string, cfg: Record<string, any>, tenantId: string = 'default'): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO custom_domains (domain_key, tenant_id, data_json, created_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (domain_key) DO UPDATE SET data_json = EXCLUDED.data_json`,
      [domainKey, tenantId, JSON.stringify(cfg)]
    );
  }

  async listCustomDomains<T = any>(): Promise<T[]> {
    if (!this.isActive() || !this.pool) return [];
    const res = await this.pool.query('SELECT data_json FROM custom_domains ORDER BY created_at ASC');
    return res.rows.map((r: any) => r.data_json as T);
  }

  async upsertCritiqueSession(session: {
    session_id: string;
    task_id?: string | null;
    tenant_id?: string;
    title: string;
    status: string;
    current_round: number;
    final_consensus_score: number;
    created_at: string;
    updated_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO critique_sessions
        (session_id, task_id, tenant_id, title, status, current_round, final_consensus_score, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::timestamptz, $10::timestamptz)
       ON CONFLICT (session_id) DO UPDATE SET
        status = EXCLUDED.status,
        current_round = EXCLUDED.current_round,
        final_consensus_score = EXCLUDED.final_consensus_score,
        data_json = EXCLUDED.data_json,
        updated_at = EXCLUDED.updated_at`,
      [
        session.session_id,
        session.task_id || null,
        session.tenant_id || 'default',
        session.title,
        session.status,
        session.current_round,
        session.final_consensus_score,
        JSON.stringify(session),
        session.created_at,
        session.updated_at,
      ]
    );
  }

  async getCritiqueSession<T = any>(sessionId: string, tenantId?: string): Promise<T | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = tenantId
      ? await this.pool.query(
          'SELECT data_json FROM critique_sessions WHERE session_id = $1 AND tenant_id = $2 LIMIT 1',
          [sessionId, tenantId]
        )
      : await this.pool.query(
          'SELECT data_json FROM critique_sessions WHERE session_id = $1 LIMIT 1',
          [sessionId]
        );
    return (res.rows[0]?.data_json as T) || null;
  }

  async listCritiqueSessions<T = any>(tenantId?: string, limit: number = 100): Promise<T[]> {
    if (!this.isActive() || !this.pool) return [];
    const safeLimit = Math.max(1, Math.min(200, limit));
    const res = tenantId
      ? await this.pool.query(
          'SELECT data_json FROM critique_sessions WHERE tenant_id = $1 ORDER BY updated_at DESC LIMIT $2',
          [tenantId, safeLimit]
        )
      : await this.pool.query(
          'SELECT data_json FROM critique_sessions ORDER BY updated_at DESC LIMIT $1',
          [safeLimit]
        );
    return res.rows.map((r: any) => r.data_json as T);
  }

  // ---------- v1.4: Knowledge Lineage & Re-Verification ----------

  async upsertKnowledgeLineageEdge(edge: {
    edge_id: string;
    tenant_id: string;
    source_record_id: string;
    source_claim_id?: string | null;
    source_claim_text: string;
    target_record_id?: string | null;
    target_claim_id?: string | null;
    target_uri?: string | null;
    target_claim_text: string;
    relation_type: string;
    confidence: number;
    rationale: string;
    verification_id?: string | null;
    version: number;
    created_by: string;
    created_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO knowledge_lineage_edges
        (edge_id, tenant_id, source_record_id, source_claim_id, source_claim_text, target_record_id, target_claim_id, target_uri, target_claim_text, relation_type, confidence, rationale, verification_id, version, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::timestamptz)
       ON CONFLICT (edge_id) DO UPDATE SET
        confidence = EXCLUDED.confidence,
        rationale = EXCLUDED.rationale,
        verification_id = EXCLUDED.verification_id`,
      [
        edge.edge_id,
        edge.tenant_id,
        edge.source_record_id,
        edge.source_claim_id || null,
        edge.source_claim_text,
        edge.target_record_id || null,
        edge.target_claim_id || null,
        edge.target_uri || null,
        edge.target_claim_text,
        edge.relation_type,
        edge.confidence,
        edge.rationale,
        edge.verification_id || null,
        edge.version,
        edge.created_by,
        edge.created_at,
      ]
    );
  }

  async upsertReverificationPolicy(policy: {
    policy_id: string;
    tenant_id: string;
    stale_after_hours: number;
    reverify_interval_minutes: number;
    max_records_per_run: number;
    auto_reverify_enabled: boolean;
    ground_scholarly: boolean;
    last_run_at: string | null;
    updated_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO reverification_policies
        (policy_id, tenant_id, stale_after_hours, reverify_interval_minutes, max_records_per_run, auto_reverify_enabled, ground_scholarly, last_run_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz)
       ON CONFLICT (tenant_id) DO UPDATE SET
        stale_after_hours = EXCLUDED.stale_after_hours,
        reverify_interval_minutes = EXCLUDED.reverify_interval_minutes,
        max_records_per_run = EXCLUDED.max_records_per_run,
        auto_reverify_enabled = EXCLUDED.auto_reverify_enabled,
        ground_scholarly = EXCLUDED.ground_scholarly,
        last_run_at = EXCLUDED.last_run_at,
        updated_at = EXCLUDED.updated_at`,
      [
        policy.policy_id,
        policy.tenant_id,
        policy.stale_after_hours,
        policy.reverify_interval_minutes,
        policy.max_records_per_run,
        policy.auto_reverify_enabled,
        policy.ground_scholarly,
        policy.last_run_at,
        policy.updated_at,
      ]
    );
  }

  async insertReverificationRun(run: {
    run_id: string;
    tenant_id: string | null;
    actor_id: string;
    dry_run: boolean;
    checked_count: number;
    updated_count: number;
    contradicted_count: number;
    superseded_count: number;
    edges_created: number;
    details: any[];
    started_at: string;
    completed_at: string;
  }): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO reverification_runs
        (run_id, tenant_id, actor_id, dry_run, checked_count, updated_count, contradicted_count, superseded_count, edges_created, details_json, started_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::timestamptz, $12::timestamptz)
       ON CONFLICT (run_id) DO NOTHING`,
      [
        run.run_id,
        run.tenant_id,
        run.actor_id,
        run.dry_run,
        run.checked_count,
        run.updated_count,
        run.contradicted_count,
        run.superseded_count,
        run.edges_created,
        JSON.stringify(run.details || []),
        run.started_at,
        run.completed_at,
      ]
    );
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    this.active = false;
  }
}

let pgAdapterInstance: PostgresStorageAdapter | null = null;

export function getPostgresAdapter(): PostgresStorageAdapter {
  if (!pgAdapterInstance) {
    pgAdapterInstance = new PostgresStorageAdapter();
  }
  return pgAdapterInstance;
}

export function isPostgresActive(): boolean {
  return pgAdapterInstance?.isActive() ?? false;
}

export async function resetPostgresForTests(): Promise<void> {
  if (pgAdapterInstance) {
    await pgAdapterInstance.close();
    pgAdapterInstance = null;
  }
}

registerPostgresStatusHook(() => {
  if (!pgAdapterInstance) return { active: false, pool_ready: false };
  const s = pgAdapterInstance.getStatus();
  return { active: s.active, pool_ready: s.pool_ready };
});
