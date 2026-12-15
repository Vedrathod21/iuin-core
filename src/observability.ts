import { Request, Response, NextFunction } from 'express';
import { sanitizeTraceId } from './security.js';
import { getStorageStatus } from './storage.js';
import {
  parseTraceparent,
  newTraceId,
  newSpanId,
  formatTraceparent,
  recordSpan,
  getOtelStatus,
} from './otel.js';
import { getEmbeddingProviderStatus } from './embeddings.js';
import { getNliMetrics } from './nli.js';
import { getScholarlyStats } from './scholarly.js';

interface RouteCounter {
  requests: number;
  errors: number;
  total_latency_ms: number;
}

const LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

function escapePromLabel(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

class ObservabilityStore {
  private startedAt = Date.now();
  private totalRequests = 0;
  private totalErrors = 0;
  private totalLatencyMs = 0;
  private statusCodes = new Map<number, number>();
  private routes = new Map<string, RouteCounter>();
  private latencyBucketCounts = new Array<number>(LATENCY_BUCKETS_MS.length).fill(0);

  record(routeKey: string, statusCode: number, latencyMs: number) {
    this.totalRequests += 1;
    this.totalLatencyMs += latencyMs;
    if (statusCode >= 400) this.totalErrors += 1;
    this.statusCodes.set(statusCode, (this.statusCodes.get(statusCode) || 0) + 1);

    for (let i = 0; i < LATENCY_BUCKETS_MS.length; i++) {
      if (latencyMs <= LATENCY_BUCKETS_MS[i]) {
        this.latencyBucketCounts[i] += 1;
      }
    }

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
      otel: getOtelStatus(),
      embeddings: getEmbeddingProviderStatus(),
      nli: getNliMetrics(),
      scholarly: getScholarlyStats(),
      timestamp: new Date().toISOString(),
    };
  }

  renderPrometheusMetrics(): string {
    const uptimeSeconds = Math.max(0, Math.round((Date.now() - this.startedAt) / 1000));
    const mem = process.memoryUsage();
    const storage = getStorageStatus();
    const otel = getOtelStatus();
    const emb = getEmbeddingProviderStatus();
    const nli = getNliMetrics();
    const region = escapePromLabel(process.env.MULTI_REGION_ID?.trim() || 'us-central1');

    const lines: string[] = [
      '# HELP iuin_uptime_seconds Total uptime of the IUIN Core process in seconds.',
      '# TYPE iuin_uptime_seconds gauge',
      `iuin_uptime_seconds{region="${region}"} ${uptimeSeconds}`,
      '',
      '# HELP iuin_http_requests_total Total HTTP requests handled.',
      '# TYPE iuin_http_requests_total counter',
      `iuin_http_requests_total{region="${region}"} ${this.totalRequests}`,
      '',
      '# HELP iuin_http_errors_total Total HTTP responses with status >= 400.',
      '# TYPE iuin_http_errors_total counter',
      `iuin_http_errors_total{region="${region}"} ${this.totalErrors}`,
      '',
      '# HELP iuin_http_responses_total HTTP responses partitioned by status code.',
      '# TYPE iuin_http_responses_total counter',
    ];

    for (const [code, cnt] of this.statusCodes.entries()) {
      lines.push(`iuin_http_responses_total{status="${code}",region="${region}"} ${cnt}`);
    }

    lines.push(
      '',
      '# HELP iuin_http_route_requests_total HTTP requests partitioned by route.',
      '# TYPE iuin_http_route_requests_total counter'
    );
    for (const [route, stats] of this.routes.entries()) {
      lines.push(
        `iuin_http_route_requests_total{route="${escapePromLabel(route)}",region="${region}"} ${stats.requests}`
      );
    }

    lines.push(
      '',
      '# HELP iuin_http_request_duration_ms HTTP request duration histogram in milliseconds.',
      '# TYPE iuin_http_request_duration_ms histogram'
    );
    for (let i = 0; i < LATENCY_BUCKETS_MS.length; i++) {
      lines.push(
        `iuin_http_request_duration_ms_bucket{le="${LATENCY_BUCKETS_MS[i]}",region="${region}"} ${this.latencyBucketCounts[i]}`
      );
    }
    lines.push(
      `iuin_http_request_duration_ms_bucket{le="+Inf",region="${region}"} ${this.totalRequests}`,
      `iuin_http_request_duration_ms_sum{region="${region}"} ${Math.round(this.totalLatencyMs * 100) / 100}`,
      `iuin_http_request_duration_ms_count{region="${region}"} ${this.totalRequests}`,
      '',
      '# HELP iuin_process_memory_rss_bytes Resident set size in bytes.',
      '# TYPE iuin_process_memory_rss_bytes gauge',
      `iuin_process_memory_rss_bytes{region="${region}"} ${mem.rss}`,
      '',
      '# HELP iuin_process_memory_heap_used_bytes V8 heap used in bytes.',
      '# TYPE iuin_process_memory_heap_used_bytes gauge',
      `iuin_process_memory_heap_used_bytes{region="${region}"} ${mem.heapUsed}`,
      '',
      '# HELP iuin_storage_records_total Current stored record counts by entity table.',
      '# TYPE iuin_storage_records_total gauge',
      `iuin_storage_records_total{entity="tasks",region="${region}"} ${storage.record_counts.tasks}`,
      `iuin_storage_records_total{entity="knowledge_records",region="${region}"} ${storage.record_counts.knowledge_records}`,
      `iuin_storage_records_total{entity="nli_verifications",region="${region}"} ${storage.record_counts.nli_verifications}`,
      `iuin_storage_records_total{entity="artifacts",region="${region}"} ${storage.record_counts.artifacts}`,
      `iuin_storage_records_total{entity="worker_dlq",region="${region}"} ${storage.record_counts.worker_dlq}`,
      `iuin_storage_records_total{entity="plugin_executions",region="${region}"} ${storage.record_counts.plugin_executions}`,
      '',
      '# HELP iuin_embeddings_total Embedding requests processed by provider.',
      '# TYPE iuin_embeddings_total counter',
      `iuin_embeddings_total{provider="gemini",region="${region}"} ${emb.counters.gemini}`,
      `iuin_embeddings_total{provider="ollama",region="${region}"} ${emb.counters.ollama}`,
      `iuin_embeddings_total{provider="openai_compatible",region="${region}"} ${emb.counters.openai_compatible}`,
      `iuin_embeddings_total{provider="local_hash",region="${region}"} ${emb.counters.local_hash}`,
      '',
      '# HELP iuin_nli_verifications_total NLI verification classifications by label.',
      '# TYPE iuin_nli_verifications_total counter',
      `iuin_nli_verifications_total{label="entailed",region="${region}"} ${nli.entailed}`,
      `iuin_nli_verifications_total{label="neutral",region="${region}"} ${nli.neutral}`,
      `iuin_nli_verifications_total{label="contradicted",region="${region}"} ${nli.contradicted}`,
      '',
      '# HELP iuin_scholarly_cache_events_total Crossref & arXiv cache hits/misses and rate-limit backoffs.',
      '# TYPE iuin_scholarly_cache_events_total counter',
      `iuin_scholarly_cache_events_total{event="hit",region="${region}"} ${getScholarlyStats().cache_hits}`,
      `iuin_scholarly_cache_events_total{event="miss",region="${region}"} ${getScholarlyStats().cache_misses}`,
      `iuin_scholarly_cache_events_total{event="stale_fallback",region="${region}"} ${getScholarlyStats().stale_fallbacks}`,
      `iuin_scholarly_cache_events_total{event="rate_limit_backoff",region="${region}"} ${getScholarlyStats().rate_limit_backoffs}`,
      '',
      '# HELP iuin_otel_spans_exported_total Total spans exported via OTLP HTTP.',
      '# TYPE iuin_otel_spans_exported_total counter',
      `iuin_otel_spans_exported_total{region="${region}"} ${otel.exported_total}`
    );

    return lines.join('\n') + '\n';
  }
}

const obsInstance = new ObservabilityStore();

export function observabilityMiddleware(req: Request, res: Response, next: NextFunction) {
  const traceIdHeader = sanitizeTraceId(req.headers['x-trace-id']);
  const incomingTrace = parseTraceparent(req.headers['traceparent']);
  const traceId = incomingTrace?.traceId || newTraceId();
  const spanId = newSpanId();

  res.setHeader('x-trace-id', traceIdHeader);
  res.setHeader('traceparent', formatTraceparent(traceId, spanId));

  const startMs = Date.now();

  res.on('finish', () => {
    const endMs = Date.now();
    const routeKey = `${req.method} ${req.route?.path || req.path}`;
    obsInstance.record(routeKey, res.statusCode, endMs - startMs);
    recordSpan({
      traceId,
      spanId,
      parentSpanId: incomingTrace?.parentSpanId,
      name: routeKey,
      startTimeMs: startMs,
      endTimeMs: endMs,
      statusCode: res.statusCode,
      method: req.method,
      path: req.path,
      tenantId: req.auth?.tenant_id || 'default',
    });
  });

  next();
}

export function getMetricsSnapshot() {
  return obsInstance.getMetricsSnapshot();
}

export function renderPrometheusMetrics(): string {
  return obsInstance.renderPrometheusMetrics();
}
