import { Request, Response, NextFunction } from 'express';
import { secureId } from './security.js';
import { getStorageStatus } from './storage.js';

interface RouteCounter {
  requests: number;
  errors: number;
  total_latency_ms: number;
}

class ObservabilityStore {
  private startedAt = Date.now();
  private totalRequests = 0;
  private totalErrors = 0;
  private statusCodes = new Map<number, number>();
  private routes = new Map<string, RouteCounter>();

  record(routeKey: string, statusCode: number, latencyMs: number) {
    this.totalRequests += 1;
    if (statusCode >= 400) this.totalErrors += 1;
    this.statusCodes.set(statusCode, (this.statusCodes.get(statusCode) || 0) + 1);

    const existing = this.routes.get(routeKey) || { requests: 0, errors: 0, total_latency_ms: 0 };
    existing.requests += 1;
    if (statusCode >= 400) existing.errors += 1;
    existing.total_latency_ms += latencyMs;
    this.routes.set(routeKey, existing);
  }

  getMetricsSnapshot() {
    const uptimeSeconds = Math.round((Date.now() - this.startedAt) / 1000);
    const mem = process.memoryUsage();
    const byRoute: Record<string, { requests: number; errors: number; avg_latency_ms: number }> = {};
    for (const [k, v] of this.routes.entries()) {
      byRoute[k] = {
        requests: v.requests,
        errors: v.errors,
        avg_latency_ms: Math.round((v.total_latency_ms / Math.max(1, v.requests)) * 100) / 100,
      };
    }

    const byStatus: Record<string, number> = {};
    for (const [code, cnt] of this.statusCodes.entries()) {
      byStatus[String(code)] = cnt;
    }

    return {
      uptime_seconds: uptimeSeconds,
      total_requests: this.totalRequests,
      total_errors: this.totalErrors,
      error_rate:
        this.totalRequests > 0
          ? Math.round((this.totalErrors / this.totalRequests) * 10000) / 10000
          : 0,
      status_codes: byStatus,
      routes: byRoute,
      process_memory_mb: {
        rss: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heap_used: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      },
      storage: getStorageStatus(),
      timestamp: new Date().toISOString(),
    };
  }
}

const obsInstance = new ObservabilityStore();

export function observabilityMiddleware(req: Request, res: Response, next: NextFunction) {
  const traceId = (req.headers['x-trace-id'] as string | undefined) || secureId('trace');
  res.setHeader('x-trace-id', traceId);
  const start = Date.now();

  res.on('finish', () => {
    const routeKey = `${req.method} ${req.route?.path || req.path}`;
    obsInstance.record(routeKey, res.statusCode, Date.now() - start);
  });

  next();
}

export function getMetricsSnapshot() {
  return obsInstance.getMetricsSnapshot();
}
