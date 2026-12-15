import { EventEmitter } from 'events';
import { secureId } from './security.js';

export interface IUINStreamEvent {
  event_id: string;
  type: string;
  actor: string;
  target_id: string;
  summary: string;
  timestamp: string;
}

class IUINEventBus extends EventEmitter {
  private recent: IUINStreamEvent[] = [];
  private readonly maxRecent = 100;

  publish(type: string, actor: string, targetId: string, summary: string): IUINStreamEvent {
    const evt: IUINStreamEvent = {
      event_id: secureId('evt'),
      type,
      actor,
      target_id: targetId,
      summary,
      timestamp: new Date().toISOString(),
    };
    this.recent.unshift(evt);
    if (this.recent.length > this.maxRecent) {
      this.recent.length = this.maxRecent;
    }
    this.emit('iuin_event', evt);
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
