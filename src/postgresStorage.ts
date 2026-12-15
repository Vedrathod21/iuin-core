import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { KnowledgeRecord, ExecutionRecord } from './types.js';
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
        for (const file of ['001_postgres_pgvector.sql', '002_runtime_cluster_tables.sql']) {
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

  getStatus() {
    return {
      active: this.active,
      pool_ready: this.pool !== null,
      last_error: this.lastError,
    };
  }

  async upsertKnowledgeRecord(rec: KnowledgeRecord, embedding: number[]): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    const vecLiteral = `[${embedding.join(',')}]`;
    await this.pool.query(
      `INSERT INTO knowledge_embeddings
        (record_id, title, domain, epistemic_class, verification_status, content_hash, embedding, metadata, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::vector, $8::jsonb, $9::jsonb, NOW())
       ON CONFLICT (record_id) DO UPDATE SET
        title = EXCLUDED.title,
        domain = EXCLUDED.domain,
        epistemic_class = EXCLUDED.epistemic_class,
        verification_status = EXCLUDED.verification_status,
        content_hash = EXCLUDED.content_hash,
        embedding = EXCLUDED.embedding,
        metadata = EXCLUDED.metadata,
        data_json = EXCLUDED.data_json,
        updated_at = NOW()`,
      [
        rec.record_id,
        rec.title,
        rec.domain,
        rec.metadata?.epistemic_class || 'UNVERIFIED',
        rec.verification_status,
        rec.metadata?.content_hash || '',
        vecLiteral,
        JSON.stringify(rec.metadata || {}),
        JSON.stringify(rec),
      ]
    );
  }

  async findKnowledgeByContentHash(contentHash: string): Promise<KnowledgeRecord | null> {
    if (!this.isActive() || !this.pool) return null;
    const res = await this.pool.query(
      'SELECT data_json FROM knowledge_embeddings WHERE content_hash = $1 LIMIT 1',
      [contentHash]
    );
    return res.rows[0]?.data_json ? (res.rows[0].data_json as KnowledgeRecord) : null;
  }

  async semanticSearchKnowledge(queryEmbedding: number[], topK: number = 5, domain?: string): Promise<PostgresSemanticHit[]> {
    if (!this.isActive() || !this.pool) return [];
    const vecLiteral = `[${queryEmbedding.join(',')}]`;
    const limit = Math.max(1, Math.min(25, topK));

    const res = domain
      ? await this.pool.query(
          `SELECT data_json, GREATEST(0, 1 - (embedding <=> $1::vector)) AS similarity
           FROM knowledge_embeddings
           WHERE domain = $2
           ORDER BY embedding <=> $1::vector ASC
           LIMIT $3`,
          [vecLiteral, domain, limit]
        )
      : await this.pool.query(
          `SELECT data_json, GREATEST(0, 1 - (embedding <=> $1::vector)) AS similarity
           FROM knowledge_embeddings
           ORDER BY embedding <=> $1::vector ASC
           LIMIT $2`,
          [vecLiteral, limit]
        );

    return res.rows.map((r: any) => ({
      record: r.data_json as KnowledgeRecord,
      similarity_score: Math.round(Number(r.similarity || 0) * 1000) / 1000,
    }));
  }

  async upsertWorkerJob(job: RemoteJobRecord): Promise<void> {
    if (!this.isActive() || !this.pool) return;
    await this.pool.query(
      `INSERT INTO worker_jobs
        (job_id, task_id, status, require_gpu, assigned_worker_id, lease_expires_at, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz, $9::timestamptz)
       ON CONFLICT (job_id) DO UPDATE SET
        status = EXCLUDED.status,
        assigned_worker_id = EXCLUDED.assigned_worker_id,
        lease_expires_at = EXCLUDED.lease_expires_at,
        data_json = EXCLUDED.data_json,
        updated_at = EXCLUDED.updated_at`,
      [
        job.job_id,
        job.task_id,
        job.status,
        job.require_gpu,
        job.assigned_worker_id,
        job.lease_expires_at,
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
      // Reclaim expired leases first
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

registerPostgresStatusHook(() => {
  if (!pgAdapterInstance) return { active: false, pool_ready: false };
  const s = pgAdapterInstance.getStatus();
  return { active: s.active, pool_ready: s.pool_ready };
});
