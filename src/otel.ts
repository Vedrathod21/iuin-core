import crypto from 'crypto';

export interface OtelSpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  durationMs: number;
  attributes: Array<{ key: string; value: { stringValue?: string; intValue?: string; boolValue?: boolean } }>;
  status: { code: number; message?: string };
}

const MAX_RECENT_SPANS = 300;
const MAX_PENDING_SPANS = 500;

const recentSpans: OtelSpanRecord[] = [];
let pendingExportSpans: OtelSpanRecord[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let exportedTotal = 0;
let exportFailures = 0;
let lastExportError: string | null = null;

export function parseTraceparent(header: string | string[] | undefined): {
  traceId: string;
  parentSpanId: string;
} | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i);
  if (!match) return null;
  return {
    traceId: match[1].toLowerCase(),
    parentSpanId: match[2].toLowerCase(),
  };
}

export function newTraceId(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function newSpanId(): string {
  return crypto.randomBytes(8).toString('hex');
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`;
}

function getOtlpTracesEndpoint(): string | null {
  const raw = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!raw) return null;
  const clean = raw.replace(/\/$/, '');
  return clean.endsWith('/v1/traces') ? clean : `${clean}/v1/traces`;
}

function parseOtlpHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const raw = process.env.OTEL_EXPORTER_OTLP_HEADERS?.trim();
  if (!raw) return headers;
  for (const part of raw.split(',')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) headers[k] = v;
    }
  }
  return headers;
}

export function recordSpan(params: {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeMs: number;
  endTimeMs: number;
  statusCode: number;
  method: string;
  path: string;
  tenantId?: string;
  region?: string;
}): OtelSpanRecord {
  const startNs = (BigInt(Math.floor(params.startTimeMs)) * 1_000_000n).toString();
  const endNs = (BigInt(Math.floor(Math.max(params.endTimeMs, params.startTimeMs))) * 1_000_000n).toString();
  const span: OtelSpanRecord = {
    traceId: params.traceId,
    spanId: params.spanId,
    parentSpanId: params.parentSpanId,
    name: params.name,
    kind: 2, // SPAN_KIND_SERVER
    startTimeUnixNano: startNs,
    endTimeUnixNano: endNs,
    durationMs: Math.max(0, params.endTimeMs - params.startTimeMs),
    attributes: [
      { key: 'http.request.method', value: { stringValue: params.method } },
      { key: 'url.path', value: { stringValue: params.path } },
      { key: 'http.response.status_code', value: { intValue: String(params.statusCode) } },
      { key: 'iuin.tenant_id', value: { stringValue: params.tenantId || 'default' } },
      { key: 'cloud.region', value: { stringValue: params.region || process.env.MULTI_REGION_ID || 'us-central1' } },
    ],
    status: {
      code: params.statusCode >= 500 ? 2 : 1,
      message: params.statusCode >= 500 ? `HTTP ${params.statusCode}` : undefined,
    },
  };

  recentSpans.unshift(span);
  if (recentSpans.length > MAX_RECENT_SPANS) {
    recentSpans.length = MAX_RECENT_SPANS;
  }

  if (getOtlpTracesEndpoint()) {
    pendingExportSpans.push(span);
    if (pendingExportSpans.length > MAX_PENDING_SPANS) {
      pendingExportSpans = pendingExportSpans.slice(-MAX_PENDING_SPANS);
    }
    scheduleFlush();
  }

  return span;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushOtelSpans().catch(() => {});
  }, 1500);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

export async function flushOtelSpans(): Promise<{
  exported: number;
  endpoint: string | null;
  error?: string;
}> {
  const endpoint = getOtlpTracesEndpoint();
  if (!endpoint || pendingExportSpans.length === 0) {
    return { exported: 0, endpoint };
  }

  const batch = pendingExportSpans.splice(0, 100);
  const serviceName = process.env.OTEL_SERVICE_NAME?.trim() || 'iuin-core';
  const region = process.env.MULTI_REGION_ID?.trim() || 'us-central1';

  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: serviceName } },
            { key: 'service.version', value: { stringValue: '0.3.0' } },
            { key: 'deployment.environment', value: { stringValue: process.env.ENVIRONMENT || 'development' } },
            { key: 'cloud.region', value: { stringValue: region } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: 'iuin-core-tracer', version: '1.0.0' },
            spans: batch.map((s) => ({
              traceId: s.traceId,
              spanId: s.spanId,
              parentSpanId: s.parentSpanId,
              name: s.name,
              kind: s.kind,
              startTimeUnixNano: s.startTimeUnixNano,
              endTimeUnixNano: s.endTimeUnixNano,
              attributes: s.attributes,
              status: s.status,
            })),
          },
        ],
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: parseOtlpHeaders(),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`OTLP endpoint returned HTTP ${resp.status}`);
    }
    exportedTotal += batch.length;
    lastExportError = null;
    return { exported: batch.length, endpoint };
  } catch (err: any) {
    exportFailures += 1;
    lastExportError = err?.message || String(err);
    return { exported: 0, endpoint, error: lastExportError || undefined };
  } finally {
    clearTimeout(timer);
  }
}

export function getRecentSpans(limit: number = 50): OtelSpanRecord[] {
  return recentSpans.slice(0, Math.max(1, Math.min(200, limit)));
}

export function getOtelStatus() {
  return {
    configured: Boolean(getOtlpTracesEndpoint()),
    endpoint: getOtlpTracesEndpoint(),
    service_name: process.env.OTEL_SERVICE_NAME?.trim() || 'iuin-core',
    region: process.env.MULTI_REGION_ID?.trim() || 'us-central1',
    buffered_spans: recentSpans.length,
    pending_export: pendingExportSpans.length,
    exported_total: exportedTotal,
    export_failures: exportFailures,
    last_error: lastExportError,
  };
}
