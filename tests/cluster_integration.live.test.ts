import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getPostgresAdapter, resetPostgresForTests } from '../src/postgresStorage.js';
import { getEventBus } from '../src/events.js';
import { RedisRateLimitStore } from '../src/rateLimitStore.js';
import { getNeo4jSync } from '../src/neo4j.js';
import { putArtifact, downloadArtifactBuffer } from '../src/s3.js';
import { getMarketplace } from '../src/marketplace.js';
import { getMemoryManager } from '../src/memory.js';
import { getDomainRouter } from '../src/domains.js';
import { computeDeterministicHashEmbedding } from '../src/embeddings.js';
import { resetDbForTests } from '../src/storage.js';
import { CritiqueSessionRecord, VerificationStatus } from '../src/types.js';

const runLive = process.env.RUN_CLUSTER_INTEGRATION === 'true';

describe.skipIf(!runLive)('Live Cluster Integration (Postgres/pgvector, Redis, Neo4j, MinIO S3)', () => {
  let rlStore: RedisRateLimitStore | null = null;

  beforeAll(async () => {
    process.env.IUIN_DB_PATH = ':memory:';
    resetDbForTests();
    const pg = getPostgresAdapter();
    const pgOk = await pg.init();
    expect(pgOk, pg.getStatus().last_error || 'Postgres initialization failed').toBe(true);
    await getEventBus().initRedisBridge();
  });

  afterAll(async () => {
    if (rlStore) await rlStore.shutdown();
    await getEventBus().closeRedisBridge();
    await getNeo4jSync().close();
    await resetPostgresForTests();
  });

  it('Persists and reads Marketplace, Memory, and Custom Domains via PostgreSQL repositories', async () => {
    const mkt = getMarketplace();
    const mem = getMemoryManager();
    const dom = getDomainRouter();

    const storedMem = await mem.putAsync({
      scope: 'organizational',
      owner_id: 'cluster-ci',
      key_name: 'ci_cluster_check',
      value: { live: true },
      tenant_id: 'default',
    });
    const memList = await mem.listAsync({ tenant_id: 'default', q: 'ci_cluster_check' });
    expect(memList.some((m) => m.memory_id === storedMem.memory_id)).toBe(true);

    dom.registerDomain({
      key: 'cluster_qa_domain',
      name: 'Cluster QA Domain',
      department: 'Testing, Safety & Quality Department',
      specializations: ['integration_testing'],
      keywords: ['cluster', 'qa'],
    });
    const domains = await dom.listDomainsAsync();
    expect(domains.some((d) => d.key === 'cluster_qa_domain')).toBe(true);

    const listings = await mkt.listAsync();
    expect(listings.length).toBeGreaterThan(0);
  });

  it('Enforces shared fixed-window counters in RedisRateLimitStore', async () => {
    rlStore = new RedisRateLimitStore('iuin:ci-rl:');
    rlStore.init({ windowMs: 15_000 });
    for (let i = 0; i < 40 && !rlStore.isRedisActive(); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(rlStore.isRedisActive()).toBe(true);

    const k = `ci-key-${Date.now()}`;
    const first = await rlStore.increment(k);
    const second = await rlStore.increment(k);
    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    await rlStore.resetKey(k);
  });

  it('Syncs Knowledge & Evidence graph into live Neo4j Bolt instance', async () => {
    const neo = getNeo4jSync();
    const connected = await neo.init();
    expect(connected).toBe(true);

    const syncRes = await neo.syncKnowledgeRecords(
      [
        {
          record_id: 'rec-ci-neo4j-1',
          task_id: null,
          title: 'Cluster Integration Fact',
          content: 'Live Neo4j graph sync verification',
          domain: 'software_engineering',
          claims: ['Live Neo4j graph sync verification'],
          verification_status: VerificationStatus.SUPPORTED,
          evidence_ids: [],
          source_node_id: 'ci-runner',
          reviewed_by: null,
          review_notes: null,
          created_at: new Date().toISOString(),
          metadata: { epistemic_class: 'VERIFIED' },
        },
      ],
      () => []
    );
    expect(syncRes.synced).toBe(true);
    expect(syncRes.mode).toBe('neo4j_bolt');
  });

  it('Uploads and downloads artifacts via live MinIO S3-compatible endpoint', async () => {
    const payload = Buffer.from('IUIN-LIVE-MINIO-S3-ARTIFACT', 'utf-8');
    const artifact = await putArtifact({
      task_id: 'task-ci-s3-1',
      tenant_id: 'default',
      kind: 'ci_verification',
      filename: 'ci-check.txt',
      content_type: 'text/plain',
      data: payload,
    });
    expect(artifact.storage_backend).toBe('s3');

    const downloaded = await downloadArtifactBuffer(artifact.artifact_id, 'default');
    expect(downloaded).not.toBeNull();
    expect(downloaded!.buffer.toString('utf-8')).toBe('IUIN-LIVE-MINIO-S3-ARTIFACT');
  });

  it('Executes live PostgreSQL tsvector/pgvector hybrid search and persists critique sessions', async () => {
    const pg = getPostgresAdapter();
    const recId = `know-ci-hybrid-${Date.now()}`;
    const record = {
      record_id: recId,
      task_id: null,
      title: 'Live Hybrid Postgres Telemetry Fact',
      content: 'FPGA low-power microgrid telemetry uses hybrid tsvector and pgvector RRF retrieval.',
      domain: 'engineering',
      claims: ['Hybrid RRF combines tsvector with pgvector cosine similarity.'],
      evidence_ids: [],
      verification_status: VerificationStatus.SUPPORTED,
      source_node_id: 'ci-runner',
      reviewed_by: null,
      review_notes: null,
      created_at: new Date().toISOString(),
      metadata: { tenant_id: 'default', content_hash: `hash-${recId}` },
    };
    const recordEmbedding = computeDeterministicHashEmbedding(
      `${record.title} ${record.content} ${record.claims.join(' ')}`
    );
    await pg.upsertKnowledgeRecord(record, recordEmbedding, 'default');

    const query = 'FPGA microgrid telemetry hybrid';
    const hybridHits = await pg.hybridSearchKnowledge(
      query,
      computeDeterministicHashEmbedding(query),
      { tenantId: 'default', topK: 5 }
    );
    expect(hybridHits.some((h) => h.record.record_id === recId)).toBe(true);

    const critId = `crit-ci-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const session: CritiqueSessionRecord = {
      session_id: critId,
      task_id: null,
      tenant_id: 'default',
      title: 'CI Live Critique Persistence',
      question: 'Verify PostgreSQL critique_sessions persistence',
      status: 'converged',
      max_rounds: 3,
      current_round: 1,
      consensus_threshold: 0.85,
      final_consensus_score: 0.92,
      require_human_gate: false,
      proposer_agent_id: 'agent-planning-001',
      critic_agent_ids: ['agent-security-001', 'agent-verification-001', 'agent-skeptic-001'],
      prior_knowledge_matches: [],
      rounds: [],
      final_proposal: 'Verified live critique proposal',
      approved_by: null,
      review_notes: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    await pg.upsertCritiqueSession(session);
    const critRows = await pg.listCritiqueSessions<CritiqueSessionRecord>('default', 20);
    expect(critRows.some((r) => r.session_id === critId)).toBe(true);
  });
});
