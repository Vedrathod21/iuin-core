import { Redis } from 'ioredis';
import type { IncrementResponse, Store } from 'express-rate-limit';

interface MemoryBucket {
  hits: number;
  resetTime: number;
}

/**
 * Dual-mode rate-limit store for express-rate-limit v8:
 * uses Redis (INCR + PEXPIRE) when REDIS_URL is configured and reachable,
 * falling back cleanly to per-process fixed-window counters otherwise.
 */
export class RedisRateLimitStore implements Store {
  private windowMs = 60_000;
  public prefix: string;
  private client: Redis | null = null;
  private connected = false;
  private memory = new Map<string, MemoryBucket>();

  constructor(prefix: string = 'iuin:rl:') {
    this.prefix = prefix;
  }

  init(options: { windowMs: number }): void {
    this.windowMs = Math.max(1000, options.windowMs || 60_000);
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl || this.client) return;

    try {
      this.client = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        enableOfflineQueue: false,
      });
      this.client.on('ready', () => {
        this.connected = true;
      });
      this.client.on('error', () => {
        this.connected = false;
      });
      this.client.on('close', () => {
        this.connected = false;
      });
      this.client.connect().then(
        () => {
          this.connected = true;
        },
        () => {
          this.connected = false;
        }
      );
    } catch {
      this.connected = false;
    }
  }

  async increment(key: string): Promise<IncrementResponse> {
    if (this.client && this.connected) {
      try {
        const redisKey = `${this.prefix}${key}`;
        const hits = await this.client.incr(redisKey);
        let ttlMs = await this.client.pttl(redisKey);
        if (hits === 1 || ttlMs < 0) {
          await this.client.pexpire(redisKey, this.windowMs);
          ttlMs = this.windowMs;
        }
        return {
          totalHits: hits,
          resetTime: new Date(Date.now() + Math.max(1, ttlMs)),
        };
      } catch {
        this.connected = false;
      }
    }

    const now = Date.now();
    const existing = this.memory.get(key);
    if (!existing || existing.resetTime <= now) {
      const bucket: MemoryBucket = { hits: 1, resetTime: now + this.windowMs };
      this.memory.set(key, bucket);
      if (this.memory.size > 10_000) {
        for (const [k, b] of this.memory.entries()) {
          if (b.resetTime <= now) this.memory.delete(k);
        }
      }
      return { totalHits: 1, resetTime: new Date(bucket.resetTime) };
    }
    existing.hits += 1;
    return { totalHits: existing.hits, resetTime: new Date(existing.resetTime) };
  }

  async decrement(key: string): Promise<void> {
    if (this.client && this.connected) {
      try {
        await this.client.decr(`${this.prefix}${key}`);
        return;
      } catch {
        this.connected = false;
      }
    }
    const existing = this.memory.get(key);
    if (existing && existing.hits > 0) existing.hits -= 1;
  }

  async resetKey(key: string): Promise<void> {
    if (this.client && this.connected) {
      try {
        await this.client.del(`${this.prefix}${key}`);
      } catch {
        // ignore
      }
    }
    this.memory.delete(key);
  }

  isRedisActive(): boolean {
    return this.connected;
  }

  async shutdown(): Promise<void> {
    this.connected = false;
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        try {
          this.client.disconnect();
        } catch {
          // ignore
        }
      }
      this.client = null;
    }
  }
}

let limiterCounter = 0;
export function createRateLimitStore(prefix?: string): RedisRateLimitStore {
  limiterCounter += 1;
  const resolved = prefix || `iuin:rl:${limiterCounter}:`;
  return new RedisRateLimitStore(resolved);
}

let sharedStore: RedisRateLimitStore | null = null;
export function getSharedRateLimitStore(): RedisRateLimitStore {
  if (!sharedStore) {
    sharedStore = new RedisRateLimitStore();
  }
  return sharedStore;
}
