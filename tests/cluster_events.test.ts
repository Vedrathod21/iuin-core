import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import http from 'http';
import { createApp } from '../src/app.js';
import { resetDbForTests } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetModelHubForTests } from '../src/modelHub.js';
import { resetAgentRouterForTests } from '../src/agents.js';
import { resetWorkflowEngineForTests } from '../src/workflows.js';
import { resetKnowledgeStoreForTests } from '../src/knowledge.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetDistributedForTests } from '../src/distributed.js';
import { resetMarketplaceForTests } from '../src/marketplace.js';
import { resetEventBusForTests } from '../src/events.js';

function resetAll() {
  process.env.IUIN_DB_PATH = ':memory:';
  process.env.NODE_ENV = 'test';
  process.env.REQUIRE_API_KEY = 'false';
  delete process.env.DATABASE_URL;
  delete process.env.REDIS_URL;
  delete process.env.NEO4J_URI;
  resetDbForTests();
  resetRegistriesForTests();
  resetModelHubForTests();
  resetAgentRouterForTests();
  resetWorkflowEngineForTests();
  resetKnowledgeStoreForTests();
  resetDomainRouterForTests();
  resetDistributedForTests();
  resetMarketplaceForTests();
  resetEventBusForTests();
}

describe('Cluster Readiness Adapter & Live SSE Event Stream', () => {
  beforeEach(() => {
    resetAll();
  });

  it('Reports SQLite WAL active and honest unconfigured external backends by default', async () => {
    const app = createApp();
    const res = await request(app).get('/v1/cluster/status');
    expect(res.status).toBe(200);
    expect(res.body.deployment_stage).toBe('single-node-sqlite-wal');
    expect(res.body.sql_migration_available).toBe(true);
    expect(Array.isArray(res.body.external_backends)).toBe(true);
    expect(res.body.external_backends).toHaveLength(3);
    expect(res.body.external_backends.every((b: any) => b.status === 'unconfigured')).toBe(true);
    expect(typeof res.body.environment_flags.api_key_configured).toBe('boolean');
    expect(typeof res.body.environment_flags.gemini_configured).toBe('boolean');
  });

  it('Probes configured unreachable backend safely without exposing connection credentials', async () => {
    process.env.DATABASE_URL = 'postgresql://iuin_user:super_secret_pw@127.0.0.1:59999/iuin';
    try {
      const app = createApp();
      const res = await request(app).get('/v1/cluster/status');
      expect(res.status).toBe(200);
      const pg = res.body.external_backends.find((b: any) => b.backend === 'postgresql_pgvector');
      expect(pg).toBeTruthy();
      expect(pg.configured).toBe(true);
      expect(pg.status).toBe('unreachable');
      expect(pg.host).toBe('127.0.0.1');
      expect(pg.port).toBe(59999);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('super_secret_pw');
      expect(serialized).not.toContain('iuin_user');
    } finally {
      delete process.env.DATABASE_URL;
    }
  });

  it('Serves PostgreSQL 16 + pgvector migration SQL schema', async () => {
    const app = createApp();
    const res = await request(app).get('/v1/cluster/schema');
    expect(res.status).toBe(200);
    expect(res.body.engine).toBe('postgresql-pgvector');
    expect(res.body.sql).toContain('CREATE EXTENSION IF NOT EXISTS "vector"');
    expect(res.body.sql).toContain('knowledge_embeddings');
    expect(res.body.sql).toContain('vector(128)');
  });

  it('Records recent audit and workflow events into /v1/events/recent', async () => {
    const app = createApp();
    const taskRes = await request(app).post('/v1/tasks').send({
      title: 'Event Bus Task',
      question: 'Verify real-time event emission for collaborative tasks.',
      execution_mode: 'mock',
    });
    expect(taskRes.status).toBe(200);

    const wfRes = await request(app).post('/v1/workflows').send({
      title: 'Event Bus Workflow',
      objective: 'Verify workflow.awaiting_approval emission',
      require_human_approval: true,
    });
    expect(wfRes.status).toBe(200);

    const eventsRes = await request(app).get('/v1/events/recent?limit=30');
    expect(eventsRes.status).toBe(200);
    expect(eventsRes.body.some((e: any) => e.type === 'audit.task_executed')).toBe(true);
    expect(eventsRes.body.some((e: any) => e.type === 'workflow.awaiting_approval')).toBe(true);
  });

  it('Streams real-time SSE connected and iuin_event frames over HTTP', async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };

    try {
      const received = await new Promise<string>((resolve, reject) => {
        let buffer = '';
        let triggered = false;
        const req = http.get(`http://127.0.0.1:${addr.port}/v1/events/stream`, (res) => {
          expect(res.statusCode).toBe(200);
          expect(res.headers['content-type']).toContain('text/event-stream');
          res.setEncoding('utf8');
          res.on('data', async (chunk: string) => {
            buffer += chunk;
            if (!triggered && buffer.includes('event: connected')) {
              triggered = true;
              await request(app).post('/v1/tasks').send({
                title: 'SSE Live Trigger',
                question: 'Confirm live SSE event streaming over HTTP.',
                execution_mode: 'mock',
              });
            }
            if (buffer.includes('event: iuin_event') && buffer.includes('audit.task_executed')) {
              req.destroy();
              resolve(buffer);
            }
          });
          res.on('error', () => {
            if (buffer.includes('event: iuin_event')) resolve(buffer);
          });
        });
        req.on('error', (err) => {
          if (!buffer.includes('event: iuin_event')) reject(err);
        });
      });

      expect(received).toContain('event: connected');
      expect(received).toContain('event: iuin_event');
      expect(received).toContain('audit.task_executed');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Serves Developer, Cluster & Live Events view in Control Center UI', async () => {
    const app = createApp();
    const html = await request(app).get('/').set('Accept', 'text/html');
    expect(html.status).toBe(200);
    expect(html.text).toContain('Developer & Cluster');
    expect(html.text).toContain('view-developer');
    expect(html.text).toContain('/v1/events/stream');
  });
});
