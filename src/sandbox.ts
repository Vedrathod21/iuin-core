import { Worker } from 'worker_threads';
import { isProductionEnvironment } from './config.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId } from './security.js';

export const SANDBOX_MAX_PAYLOAD_BYTES = 262_144; // 256 KB
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_OPEN_MS = 15_000;

export interface StaticScanResult {
  clean: boolean;
  findings: string[];
}

export interface SandboxExecutionResult {
  exec_id: string;
  sandbox_mode: 'wasm' | 'isolated_js';
  status: 'completed' | 'timeout' | 'error' | 'blocked';
  output: any;
  logs: string[];
  duration_ms: number;
  error?: string | null;
}

const DISALLOWED_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'child_process_access', regex: /\bchild_process\b/i },
  {
    label: 'fs_module_access',
    regex: /\brequire\s*\(\s*['"`](?:node:)?(?:fs|fs\/promises|net|http|https|dgram|tls|dns|os|cluster|vm|worker_threads|child_process)['"`]\s*\)/i,
  },
  { label: 'dynamic_import', regex: /\bimport\s*\(/i },
  { label: 'process_access', regex: /\bprocess\s*\.\s*(?:env|exit|kill|binding|dlopen|mainModule|cwd)/i },
  { label: 'global_process_access', regex: /\b(?:globalThis|global|window|self)\s*(?:\.\s*process|\[)/i },
  { label: 'dynamic_eval', regex: /\beval\s*\(/i },
  { label: 'dynamic_function_ctor', regex: /\bnew\s+Function\b|\bFunction\s*\(/i },
  {
    label: 'prototype_escape',
    regex: /\.\s*constructor\s*\(|\[\s*['"`](?:constructor|__proto__|prototype|env|mainModule|binding|dlopen)['"`]\s*\]|__proto__|\bObject\s*\.\s*getPrototypeOf\b/i,
  },
  { label: 'network_fetch', regex: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bimportScripts\b/i },
  { label: 'reflect_proxy_access', regex: /\b(?:Reflect|Proxy)\b/ },
  { label: 'wasm_in_js_disallowed', regex: /\bWebAssembly\b/ },
  { label: 'shared_memory_disallowed', regex: /\b(?:SharedArrayBuffer|Atomics|WeakRef|FinalizationRegistry)\b/ },
  { label: 'timer_access', regex: /\b(?:setTimeout|setInterval|setImmediate|queueMicrotask)\b/ },
];

export function validatePluginSource(code: string): StaticScanResult {
  if (!code || typeof code !== 'string') {
    return { clean: false, findings: ['Empty or non-string plugin source'] };
  }
  if (Buffer.byteLength(code, 'utf8') > 64_000) {
    return { clean: false, findings: ['Plugin source exceeds 64KB limit'] };
  }
  const findings: string[] = [];
  for (const p of DISALLOWED_PATTERNS) {
    if (p.regex.test(code)) {
      findings.push(p.label);
    }
  }
  return { clean: findings.length === 0, findings };
}

interface SidecarCircuitState {
  targetUrl: string;
  consecutiveFailures: number;
  circuitOpenUntil: number;
  totalCalls: number;
  totalFailures: number;
  lastError: string | null;
  lastSuccessAt: string | null;
}

const sidecarCircuit: SidecarCircuitState = {
  targetUrl: '',
  consecutiveFailures: 0,
  circuitOpenUntil: 0,
  totalCalls: 0,
  totalFailures: 0,
  lastError: null,
  lastSuccessAt: null,
};

export function resetSandboxRunnerCircuitForTests(): void {
  sidecarCircuit.targetUrl = '';
  sidecarCircuit.consecutiveFailures = 0;
  sidecarCircuit.circuitOpenUntil = 0;
  sidecarCircuit.totalCalls = 0;
  sidecarCircuit.totalFailures = 0;
  sidecarCircuit.lastError = null;
  sidecarCircuit.lastSuccessAt = null;
}

export function getSandboxRunnerStatus() {
  const rawUrl = process.env.SANDBOX_RUNNER_URL?.trim() || '';
  if (rawUrl !== sidecarCircuit.targetUrl) {
    sidecarCircuit.targetUrl = rawUrl;
    sidecarCircuit.consecutiveFailures = 0;
    sidecarCircuit.circuitOpenUntil = 0;
    sidecarCircuit.lastError = null;
  }
  const now = Date.now();
  const isOpen = Boolean(rawUrl) && sidecarCircuit.circuitOpenUntil > now;
  let circuitState: 'unconfigured' | 'closed' | 'open' | 'half_open' = 'unconfigured';
  if (rawUrl) {
    if (isOpen) circuitState = 'open';
    else if (sidecarCircuit.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) circuitState = 'half_open';
    else circuitState = 'closed';
  }
  return {
    configured: Boolean(rawUrl),
    token_configured: Boolean(process.env.SANDBOX_RUNNER_TOKEN?.trim()),
    circuit_state: circuitState,
    consecutive_failures: sidecarCircuit.consecutiveFailures,
    failure_threshold: CIRCUIT_FAILURE_THRESHOLD,
    open_until: isOpen ? new Date(sidecarCircuit.circuitOpenUntil).toISOString() : null,
    total_calls: sidecarCircuit.totalCalls,
    total_failures: sidecarCircuit.totalFailures,
    last_error: sidecarCircuit.lastError,
    last_success_at: sidecarCircuit.lastSuccessAt,
    max_payload_bytes: SANDBOX_MAX_PAYLOAD_BYTES,
    fallback_on_open: process.env.SANDBOX_SIDECAR_FALLBACK === 'true',
  };
}

function isBlockedMetadataHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'metadata.google.internal' ||
    lower === 'metadata.goog' ||
    lower === '169.254.169.254' ||
    lower.startsWith('169.254.') ||
    lower.startsWith('fe80:') ||
    lower === 'fd00:ec2::254'
  ) {
    return true;
  }
  return false;
}

function resolveSidecarExecuteUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported sidecar protocol: ${parsed.protocol}`);
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    throw new Error(`Metadata/link-local target blocked: ${parsed.hostname}`);
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    parsed.pathname = '/execute';
  }
  return parsed;
}

async function callRemoteSandboxSidecar(
  rawUrl: string,
  payload: Record<string, any>,
  timeoutMs: number
): Promise<{
  usedSidecar: boolean;
  circuitOpenFallback?: boolean;
  status: SandboxExecutionResult['status'];
  output: any;
  logs: string[];
  error: string | null;
}> {
  if (rawUrl !== sidecarCircuit.targetUrl) {
    sidecarCircuit.targetUrl = rawUrl;
    sidecarCircuit.consecutiveFailures = 0;
    sidecarCircuit.circuitOpenUntil = 0;
    sidecarCircuit.lastError = null;
  }

  const now = Date.now();
  if (sidecarCircuit.circuitOpenUntil > now) {
    if (process.env.SANDBOX_SIDECAR_FALLBACK === 'true') {
      return {
        usedSidecar: false,
        circuitOpenFallback: true,
        status: 'completed',
        output: null,
        logs: [],
        error: null,
      };
    }
    const waitMs = sidecarCircuit.circuitOpenUntil - now;
    throw new Error(`circuit breaker open (${waitMs}ms remaining)`);
  }

  sidecarCircuit.totalCalls += 1;
  try {
    const endpoint = resolveSidecarExecuteUrl(rawUrl);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = process.env.SANDBOX_RUNNER_TOKEN?.trim();
    if (token) {
      headers['X-Sandbox-Token'] = token;
    }

    const resp = await fetch(endpoint.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs + 1500),
      redirect: 'error',
    });

    const rawText = await resp.text();
    if (Buffer.byteLength(rawText, 'utf8') > SANDBOX_MAX_PAYLOAD_BYTES + 16_384) {
      throw new Error('Sidecar response exceeded 256KB limit');
    }

    let parsed: any = {};
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      throw new Error(`Invalid JSON from sandbox sidecar (HTTP ${resp.status})`);
    }

    if (resp.status >= 500) {
      throw new Error(parsed?.error || `Sandbox sidecar HTTP ${resp.status}`);
    }

    sidecarCircuit.consecutiveFailures = 0;
    sidecarCircuit.circuitOpenUntil = 0;
    sidecarCircuit.lastError = null;
    sidecarCircuit.lastSuccessAt = new Date().toISOString();

    const status = (parsed.status || (resp.ok ? 'completed' : 'error')) as SandboxExecutionResult['status'];
    return {
      usedSidecar: true,
      status,
      output: parsed.output ?? null,
      logs: Array.isArray(parsed.logs) ? parsed.logs : ['[remote-container-runner]'],
      error: parsed.error ?? (resp.ok ? null : `HTTP ${resp.status}`),
    };
  } catch (err: any) {
    sidecarCircuit.consecutiveFailures += 1;
    sidecarCircuit.totalFailures += 1;
    sidecarCircuit.lastError = err?.message || String(err);
    if (sidecarCircuit.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
      sidecarCircuit.circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
    }
    throw err;
  }
}

function recordPluginExecution(rec: {
  exec_id: string;
  listing_id: string;
  tenant_id: string;
  actor_id: string;
  sandbox_mode: 'wasm' | 'isolated_js';
  status: string;
  duration_ms: number;
  result?: any;
  error?: string | null;
}) {
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO plugin_executions
        (exec_id, listing_id, tenant_id, actor_id, sandbox_mode, status, duration_ms, result_json, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      rec.exec_id,
      rec.listing_id,
      rec.tenant_id,
      rec.actor_id,
      rec.sandbox_mode,
      rec.status,
      rec.duration_ms,
      rec.result !== undefined ? JSON.stringify(rec.result) : null,
      rec.error || null,
      createdAt
    );

  if (isPostgresActive()) {
    getPostgresAdapter()
      .insertPluginExecution({
        ...rec,
        created_at: createdAt,
      })
      .catch(() => {});
  }
}

export function listPluginExecutions(tenantId?: string, limit: number = 50): Array<{
  exec_id: string;
  listing_id: string;
  tenant_id: string;
  actor_id: string;
  sandbox_mode: string;
  status: string;
  duration_ms: number;
  result: any;
  error: string | null;
  created_at: string;
}> {
  const safeLimit = Math.max(1, Math.min(200, limit));
  const rows = tenantId
    ? (getDb()
        .prepare('SELECT * FROM plugin_executions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(tenantId, safeLimit) as any[])
    : (getDb()
        .prepare('SELECT * FROM plugin_executions ORDER BY created_at DESC LIMIT ?')
        .all(safeLimit) as any[]);

  return rows.map((r) => ({
    exec_id: r.exec_id,
    listing_id: r.listing_id,
    tenant_id: r.tenant_id || 'default',
    actor_id: r.actor_id,
    sandbox_mode: r.sandbox_mode,
    status: r.status,
    duration_ms: r.duration_ms,
    result: r.result_json ? JSON.parse(r.result_json) : null,
    error: r.error || null,
    created_at: r.created_at,
  }));
}

const WASM_WORKER_CODE = `
const { parentPort, workerData } = require('worker_threads');
(async () => {
  const logs = [];
  try {
    const bytes = new Uint8Array(workerData.wasmBytes);
    const memory = new WebAssembly.Memory({ initial: 1, maximum: workerData.maxPages || 16 });
    const compiled = await WebAssembly.compile(bytes);
    const imports = WebAssembly.Module.imports(compiled);
    const importObj = {};
    for (const imp of imports) {
      if (!importObj[imp.module]) importObj[imp.module] = {};
      if (imp.module === 'env' && imp.name === 'memory' && imp.kind === 'memory') {
        importObj.env.memory = memory;
      } else if (imp.kind === 'function') {
        if (imp.name === 'log') {
          importObj[imp.module][imp.name] = (val) => { if (logs.length < 100) logs.push(String(val).slice(0, 512)); };
        } else if (imp.name === 'abort') {
          importObj[imp.module][imp.name] = () => { throw new Error('WASM guest aborted'); };
        } else {
          importObj[imp.module][imp.name] = () => { throw new Error('Disallowed host import: ' + imp.module + '.' + imp.name); };
        }
      }
    }
    const instance = await WebAssembly.instantiate(compiled, importObj);
    const fnName = workerData.exportFn || 'run';
    const fn = instance.exports[fnName];
    if (typeof fn !== 'function') {
      throw new Error("Exported WASM function '" + fnName + "' not found");
    }
    const args = Array.isArray(workerData.args) ? workerData.args.map(Number) : [];
    const output = fn(...args);
    const payload = { ok: true, output: output === undefined ? null : output, logs };
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 262144) {
      throw new Error('Sandbox output exceeded 256KB limit');
    }
    parentPort.postMessage(payload);
  } catch (err) {
    parentPort.postMessage({ ok: false, error: err && err.message ? err.message : String(err), logs });
  }
})();
`;

const ISOLATED_JS_WORKER_CODE = `
const { parentPort, workerData } = require('worker_threads');
const vm = require('node:vm');
(async () => {
  const logs = [];
  const safeConsole = Object.freeze({
    log: (...a) => { if (logs.length < 100) logs.push(a.map((x) => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' ').slice(0, 512)); },
    warn: (...a) => { if (logs.length < 100) logs.push(('[warn] ' + a.map(String).join(' ')).slice(0, 512)); },
    error: (...a) => { if (logs.length < 100) logs.push(('[error] ' + a.map(String).join(' ')).slice(0, 512)); },
  });
  try {
    const frozenInput = Object.freeze(JSON.parse(JSON.stringify(workerData.input || {})));
    const sandboxGlobals = Object.create(null);
    sandboxGlobals.input = frozenInput;
    sandboxGlobals.console = safeConsole;
    const context = vm.createContext(sandboxGlobals, {
      name: 'iuin-isolated-plugin',
      codeGeneration: { strings: false, wasm: false },
    });
    const timeoutMs = Math.max(50, Math.min(5000, Number(workerData.timeoutMs) || 1000));
    const wrapped = "'use strict';\\n(async function(input, console) {\\n" + workerData.code + "\\n;if (typeof run === 'function') { return await run(input, console); }\\n})(input, console);";
    const script = new vm.Script(wrapped, { filename: 'marketplace-plugin.vm.js' });
    const output = await script.runInContext(context, { timeout: timeoutMs });
    const cloned = output === undefined ? null : JSON.parse(JSON.stringify(output));
    const payload = { ok: true, output: cloned, logs };
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 262144) {
      throw new Error('Sandbox output exceeded 256KB limit');
    }
    parentPort.postMessage(payload);
  } catch (err) {
    parentPort.postMessage({ ok: false, error: err && err.message ? err.message : String(err), logs });
  }
})();
`;

function runWorkerWithLimits(
  workerScript: string,
  workerData: Record<string, any>,
  timeoutMs: number,
  maxMemoryMb: number
): Promise<{ status: 'completed' | 'timeout' | 'error'; output?: any; logs: string[]; error?: string | null; duration_ms: number }> {
  const start = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(workerScript, {
      eval: true,
      workerData,
      env: {},
      resourceLimits: {
        maxOldGenerationSizeMb: Math.max(16, Math.min(128, maxMemoryMb)),
        maxYoungGenerationSizeMb: 16,
      },
    });

    const finish = (res: {
      status: 'completed' | 'timeout' | 'error';
      output?: any;
      logs: string[];
      error?: string | null;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ...res,
        duration_ms: Date.now() - start,
      });
    };

    const timer = setTimeout(() => {
      finish({
        status: 'timeout',
        logs: [],
        error: `Sandbox execution exceeded ${timeoutMs}ms time budget and was terminated`,
      });
      worker.terminate().catch(() => {});
    }, timeoutMs);

    worker.on('message', (msg: { ok: boolean; output?: any; logs?: string[]; error?: string }) => {
      worker.terminate().catch(() => {});
      if (msg.ok) {
        finish({
          status: 'completed',
          output: msg.output ?? null,
          logs: Array.isArray(msg.logs) ? msg.logs : [],
          error: null,
        });
      } else {
        finish({
          status: 'error',
          logs: Array.isArray(msg.logs) ? msg.logs : [],
          error: msg.error || 'Sandbox execution failed',
        });
      }
    });

    worker.on('error', (err) => {
      finish({
        status: 'error',
        logs: [],
        error: err?.message || String(err),
      });
    });

    worker.on('exit', (code) => {
      if (!settled && code !== 0) {
        finish({
          status: 'error',
          logs: [],
          error: `Sandbox worker exited abnormally with code ${code}`,
        });
      }
    });
  });
}

export class PluginSandbox {
  async executeWasm(params: {
    wasm_base64: string;
    export_fn?: string;
    args?: number[];
    timeout_ms?: number;
    max_memory_pages?: number;
    listing_id?: string;
    tenant_id?: string;
    actor_id?: string;
  }): Promise<SandboxExecutionResult> {
    const execId = secureId('sbx');
    const listingId = params.listing_id || 'direct-wasm';
    const tenantId = params.tenant_id || 'default';
    const actorId = params.actor_id || 'sandbox-caller';
    const timeoutMs = Math.max(50, Math.min(5000, params.timeout_ms ?? 1000));
    const maxPages = Math.max(1, Math.min(32, params.max_memory_pages ?? 16));

    let buf: Buffer;
    try {
      buf = Buffer.from(params.wasm_base64, 'base64');
    } catch {
      recordPluginExecution({
        exec_id: execId,
        listing_id: listingId,
        tenant_id: tenantId,
        actor_id: actorId,
        sandbox_mode: 'wasm',
        status: 'blocked',
        duration_ms: 0,
        error: 'Invalid base64 WASM payload',
      });
      return {
        exec_id: execId,
        sandbox_mode: 'wasm',
        status: 'blocked',
        output: null,
        logs: [],
        duration_ms: 0,
        error: 'Invalid base64 WASM payload',
      };
    }

    if (buf.length > SANDBOX_MAX_PAYLOAD_BYTES) {
      const err = 'WASM binary exceeds 256KB payload limit';
      recordPluginExecution({
        exec_id: execId,
        listing_id: listingId,
        tenant_id: tenantId,
        actor_id: actorId,
        sandbox_mode: 'wasm',
        status: 'blocked',
        duration_ms: 0,
        error: err,
      });
      return {
        exec_id: execId,
        sandbox_mode: 'wasm',
        status: 'blocked',
        output: null,
        logs: [],
        duration_ms: 0,
        error: err,
      };
    }

    if (buf.length < 8 || buf[0] !== 0x00 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) {
      const err = 'Invalid WebAssembly binary: missing \\0asm magic header';
      recordPluginExecution({
        exec_id: execId,
        listing_id: listingId,
        tenant_id: tenantId,
        actor_id: actorId,
        sandbox_mode: 'wasm',
        status: 'blocked',
        duration_ms: 0,
        error: err,
      });
      return {
        exec_id: execId,
        sandbox_mode: 'wasm',
        status: 'blocked',
        output: null,
        logs: [],
        duration_ms: 0,
        error: err,
      };
    }

    const remoteRunnerUrl = process.env.SANDBOX_RUNNER_URL?.trim();
    let fallbackNotice: string | null = null;
    if (remoteRunnerUrl) {
      const startRemote = Date.now();
      try {
        const remote = await callRemoteSandboxSidecar(
          remoteRunnerUrl,
          {
            runtime: 'wasm',
            wasm_base64: params.wasm_base64,
            export_fn: params.export_fn || 'run',
            args: Array.isArray(params.args) ? params.args : [],
            timeout_ms: timeoutMs,
            max_memory_pages: maxPages,
          },
          timeoutMs
        );
        if (remote.usedSidecar) {
          const duration = Date.now() - startRemote;
          recordPluginExecution({
            exec_id: execId,
            listing_id: listingId,
            tenant_id: tenantId,
            actor_id: actorId,
            sandbox_mode: 'wasm',
            status: remote.status,
            duration_ms: duration,
            result: remote.output,
            error: remote.error,
          });
          return {
            exec_id: execId,
            sandbox_mode: 'wasm',
            status: remote.status,
            output: remote.output,
            logs: remote.logs,
            duration_ms: duration,
            error: remote.error,
          };
        }
        if (remote.circuitOpenFallback) {
          fallbackNotice = '[sidecar-circuit-open-local-fallback]';
        }
      } catch (err: any) {
        const duration = Date.now() - startRemote;
        const msg = `Remote sandbox runner failed: ${err?.message || String(err)}`;
        recordPluginExecution({
          exec_id: execId,
          listing_id: listingId,
          tenant_id: tenantId,
          actor_id: actorId,
          sandbox_mode: 'wasm',
          status: 'error',
          duration_ms: duration,
          error: msg,
        });
        return {
          exec_id: execId,
          sandbox_mode: 'wasm',
          status: 'error',
          output: null,
          logs: [],
          duration_ms: duration,
          error: msg,
        };
      }
    }

    const res = await runWorkerWithLimits(
      WASM_WORKER_CODE,
      {
        wasmBytes: Array.from(buf),
        exportFn: params.export_fn || 'run',
        args: Array.isArray(params.args) ? params.args : [],
        maxPages,
      },
      timeoutMs,
      32
    );

    const logs = fallbackNotice ? [fallbackNotice, ...res.logs] : res.logs;
    recordPluginExecution({
      exec_id: execId,
      listing_id: listingId,
      tenant_id: tenantId,
      actor_id: actorId,
      sandbox_mode: 'wasm',
      status: res.status,
      duration_ms: res.duration_ms,
      result: res.output,
      error: res.error,
    });

    return {
      exec_id: execId,
      sandbox_mode: 'wasm',
      status: res.status,
      output: res.output ?? null,
      logs,
      duration_ms: res.duration_ms,
      error: res.error || null,
    };
  }

  async executeIsolatedJs(params: {
    code: string;
    input?: Record<string, any>;
    timeout_ms?: number;
    max_memory_mb?: number;
    listing_id?: string;
    tenant_id?: string;
    actor_id?: string;
    strict_wasm_only?: boolean;
  }): Promise<SandboxExecutionResult> {
    const execId = secureId('sbx');
    const listingId = params.listing_id || 'direct-js';
    const tenantId = params.tenant_id || 'default';
    const actorId = params.actor_id || 'sandbox-caller';
    const timeoutMs = Math.max(50, Math.min(5000, params.timeout_ms ?? 1000));
    const maxMemoryMb = Math.max(16, Math.min(64, params.max_memory_mb ?? 32));

    const strictWasm =
      params.strict_wasm_only ??
      (process.env.STRICT_WASM_SANDBOX === 'true' ||
        (isProductionEnvironment() && process.env.STRICT_WASM_SANDBOX !== 'false'));
    if (strictWasm) {
      const err = 'STRICT_WASM_SANDBOX policy enabled: only WebAssembly (wasm) plugins are permitted';
      recordPluginExecution({
        exec_id: execId,
        listing_id: listingId,
        tenant_id: tenantId,
        actor_id: actorId,
        sandbox_mode: 'isolated_js',
        status: 'blocked',
        duration_ms: 0,
        error: err,
      });
      return {
        exec_id: execId,
        sandbox_mode: 'isolated_js',
        status: 'blocked',
        output: null,
        logs: [],
        duration_ms: 0,
        error: err,
      };
    }

    const inputBytes = Buffer.byteLength(JSON.stringify(params.input || {}), 'utf8');
    const codeBytes = Buffer.byteLength(String(params.code || ''), 'utf8');
    if (inputBytes + codeBytes > SANDBOX_MAX_PAYLOAD_BYTES) {
      const err = 'Plugin payload (code + input) exceeds 256KB limit';
      recordPluginExecution({
        exec_id: execId,
        listing_id: listingId,
        tenant_id: tenantId,
        actor_id: actorId,
        sandbox_mode: 'isolated_js',
        status: 'blocked',
        duration_ms: 0,
        error: err,
      });
      return {
        exec_id: execId,
        sandbox_mode: 'isolated_js',
        status: 'blocked',
        output: null,
        logs: [],
        duration_ms: 0,
        error: err,
      };
    }

    const scan = validatePluginSource(params.code);
    if (!scan.clean) {
      const err = `Plugin blocked by static security policy: ${scan.findings.join(', ')}`;
      recordPluginExecution({
        exec_id: execId,
        listing_id: listingId,
        tenant_id: tenantId,
        actor_id: actorId,
        sandbox_mode: 'isolated_js',
        status: 'blocked',
        duration_ms: 0,
        error: err,
      });
      return {
        exec_id: execId,
        sandbox_mode: 'isolated_js',
        status: 'blocked',
        output: null,
        logs: [],
        duration_ms: 0,
        error: err,
      };
    }

    const remoteRunnerUrl = process.env.SANDBOX_RUNNER_URL?.trim();
    let fallbackNotice: string | null = null;
    if (remoteRunnerUrl) {
      const startRemote = Date.now();
      try {
        const remote = await callRemoteSandboxSidecar(
          remoteRunnerUrl,
          {
            runtime: 'js',
            code: params.code,
            input: params.input || {},
            timeout_ms: timeoutMs,
            max_memory_mb: maxMemoryMb,
          },
          timeoutMs
        );
        if (remote.usedSidecar) {
          const duration = Date.now() - startRemote;
          recordPluginExecution({
            exec_id: execId,
            listing_id: listingId,
            tenant_id: tenantId,
            actor_id: actorId,
            sandbox_mode: 'isolated_js',
            status: remote.status,
            duration_ms: duration,
            result: remote.output,
            error: remote.error,
          });
          return {
            exec_id: execId,
            sandbox_mode: 'isolated_js',
            status: remote.status,
            output: remote.output,
            logs: remote.logs,
            duration_ms: duration,
            error: remote.error,
          };
        }
        if (remote.circuitOpenFallback) {
          fallbackNotice = '[sidecar-circuit-open-local-fallback]';
        }
      } catch (err: any) {
        const duration = Date.now() - startRemote;
        const msg = `Remote sandbox runner failed: ${err?.message || String(err)}`;
        recordPluginExecution({
          exec_id: execId,
          listing_id: listingId,
          tenant_id: tenantId,
          actor_id: actorId,
          sandbox_mode: 'isolated_js',
          status: 'error',
          duration_ms: duration,
          error: msg,
        });
        return {
          exec_id: execId,
          sandbox_mode: 'isolated_js',
          status: 'error',
          output: null,
          logs: [],
          duration_ms: duration,
          error: msg,
        };
      }
    }

    const res = await runWorkerWithLimits(
      ISOLATED_JS_WORKER_CODE,
      {
        code: params.code,
        input: params.input || {},
        timeoutMs,
      },
      timeoutMs,
      maxMemoryMb
    );

    const logs = fallbackNotice ? [fallbackNotice, ...res.logs] : res.logs;
    recordPluginExecution({
      exec_id: execId,
      listing_id: listingId,
      tenant_id: tenantId,
      actor_id: actorId,
      sandbox_mode: 'isolated_js',
      status: res.status,
      duration_ms: res.duration_ms,
      result: res.output,
      error: res.error,
    });

    return {
      exec_id: execId,
      sandbox_mode: 'isolated_js',
      status: res.status,
      output: res.output ?? null,
      logs,
      duration_ms: res.duration_ms,
      error: res.error || null,
    };
  }
}

let sandboxInstance: PluginSandbox | null = null;
export function getPluginSandbox(): PluginSandbox {
  if (!sandboxInstance) {
    sandboxInstance = new PluginSandbox();
  }
  return sandboxInstance;
}
