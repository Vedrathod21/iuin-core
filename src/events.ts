import { EventEmitter } from 'events';
import { Redis } from 'ioredis';
import { secureId } from './security.js';

export interface IUINStreamEvent {
  event_id: string;
  type: string;
  actor: string;
  target_id: string;
  summary: string;
  timestamp: string;
  origin_instance?: string;
}

const REDIS_CHANNEL = 'iuin:events';

class IUINEventBus extends EventEmitter {
  private recent: IUINStreamEvent[] = [];
  private readonly maxRecent = 100;
  private readonly instanceId = secureId('inst');
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private redisConnected = false;

  async initRedisBridge(redisUrl?: string): Promise<boolean> {
    const url = (redisUrl ?? process.env.REDIS_URL)?.trim();
    if (!url) return false;
    if (this.pubClient && this.redisConnected) return true;

    try {
      this.pubClient = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 2500 });
      this.subClient = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 2500 });

      this.pubClient.on('error', () => {
        this.redisConnected = false;
      });
      this.subClient.on('error', () => {
        this.redisConnected = false;
      });

      await this.pubClient.connect();
      await this.subClient.connect();
      await this.subClient.subscribe(REDIS_CHANNEL);

      this.subClient.on('message', (channel, payload) => {
        if (channel !== REDIS_CHANNEL) return;
        try {
          const evt = JSON.parse(payload) as IUINStreamEvent;
          if (evt.origin_instance === this.instanceId) return;
          this.recordAndEmitLocal(evt);
        } catch {
          // ignore malformed event payload
        }
      });

      this.redisConnected = true;
      return true;
    } catch {
      await this.closeRedisBridge();
      return false;
    }
  }

  async closeRedisBridge(): Promise<void> {
    this.redisConnected = false;
    const closeQuietly = async (c: Redis | null) => {
      if (!c) return;
      try {
        await c.quit();
      } catch {
        try {
          c.disconnect();
        } catch {
          // ignore
        }
      }
    };
    await Promise.all([closeQuietly(this.pubClient), closeQuietly(this.subClient)]);
    this.pubClient = null;
    this.subClient = null;
  }

  getRedisBridgeStatus() {
    return {
      configured: Boolean(process.env.REDIS_URL?.trim()),
      connected: this.redisConnected,
      channel: REDIS_CHANNEL,
      instance_id: this.instanceId,
    };
  }

  private recordAndEmitLocal(evt: IUINStreamEvent) {
    this.recent.unshift(evt);
    if (this.recent.length > this.maxRecent) {
      this.recent.length = this.maxRecent;
    }
    this.emit('iuin_event', evt);
  }

  publish(type: string, actor: string, targetId: string, summary: string): IUINStreamEvent {
    const evt: IUINStreamEvent = {
      event_id: secureId('evt'),
      type,
      actor,
      target_id: targetId,
      summary,
      timestamp: new Date().toISOString(),
      origin_instance: this.instanceId,
    };
    this.recordAndEmitLocal(evt);

    if (this.pubClient && this.redisConnected) {
      this.pubClient.publish(REDIS_CHANNEL, JSON.stringify(evt)).catch(() => {
        // local emission already succeeded; ignore transient Redis publish failure
      });
    }
    return evt;
  }

  getRecent(limit: number = 30): IUINStreamEvent[] {
    return this.recent.slice(0, Math.min(Math.max(1, limit), this.maxRecent));
  }

  clearForTests(): void {
    this.recent = [];
  }
}

let busInstance: IUINEventBus | null = null;

export function getEventBus(): IUINEventBus {
  if (!busInstance) {
    busInstance = new IUINEventBus();
    busInstance.setMaxListeners(100);
  }
  return busInstance;
}

export function resetEventBusForTests(): void {
  if (busInstance) {
    busInstance.clearForTests();
    busInstance.removeAllListeners();
  }
}
