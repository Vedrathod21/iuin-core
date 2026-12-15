import type { Request, Response } from 'express';
import { createApp } from '../src/app.js';
import { getPostgresAdapter } from '../src/postgresStorage.js';
import { getEventBus } from '../src/events.js';
import { getRedisQueueBridge } from '../src/workerRuntime.js';
import { getNeo4jSync } from '../src/neo4j.js';
import { syncAllPlatformNodesAndConnections } from '../src/nodeMesh.js';

export const app = createApp();

let initPromise: Promise<void> | null = null;

async function tryInitWithTimeout(label: string, configured: boolean, fn: () => Promise<boolean>, timeoutMs: number = 3000): Promise<void> {
  if (!configured) return;
  try {
    await Promise.race([
      fn(),
      new Promise<boolean>((_, reject) => setTimeout(() => reject(new Error(`${label} init timed out`)), timeoutMs)),
    ]);
  } catch (err: any) {
    console.warn(`[IUIN Core Vercel] ${label} unavailable during cold start (${err?.message || 'error'}); falling back to embedded SQLite WAL.`);
  }
}

export async function ensureVercelInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await Promise.all([
        tryInitWithTimeout('PostgreSQL', Boolean(process.env.DATABASE_URL?.trim()), () => getPostgresAdapter().init()),
        tryInitWithTimeout('Redis Pub/Sub', Boolean(process.env.REDIS_URL?.trim()), () => getEventBus().initRedisBridge()),
        tryInitWithTimeout('Redis WorkerQueue', Boolean(process.env.REDIS_URL?.trim()), () => getRedisQueueBridge().init()),
        tryInitWithTimeout('Neo4j', Boolean(process.env.NEO4J_URI?.trim()), () => getNeo4jSync().init()),
      ]);
      syncAllPlatformNodesAndConnections();
    })();
  }
  return initPromise;
}

export function resetVercelInitForTests(): void {
  initPromise = null;
}

export default async function handler(req: Request, res: Response): Promise<void> {
  await ensureVercelInitialized();
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    res.once('finish', done);
    res.once('close', done);
    app(req, res, done);
  });
}
