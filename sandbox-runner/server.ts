import crypto from 'crypto';
import express, { Express, NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';

const MAX_PAYLOAD_BYTES = 262_144; // 256 KB
const SANDBOX_PORT = parseInt(process.env.SANDBOX_PORT || '4000', 10) || 4000;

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

export function validateSandboxJsSource(code: string): { clean: boolean; findings: string[] } {
  if (!code || typeof code !== 'string') {
    return { clean: false, findings: ['Empty or non-string plugin source'] };
  }
  if (Buffer.byteLength(code, 'utf8') > 64_000) {
    return { clean: false, findings: ['Plugin source exceeds 64KB limit'] };
  }
  const findings: string[] = [];
  for (const p of DISALLOWED_PATTERNS) {
    if (p.regex.test(code)) findings.push(p.label);
  }
  return { clean: findings.length === 0, findings };
}

function sha256Equal(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const WASM_WORKER_SCRIPT = `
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

const JS_WORKER_SCRIPT = `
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
      name: 'iuin-sidecar-isolated-plugin',
      codeGeneration: { strings: false, wasm: false },
    });
    const timeoutMs = Math.max(50, Math.min(5000, Number(workerData.timeoutMs) || 1000));
    const wrapped = "'use strict';\\n(async function(input, console) {\\n" + workerData.code + "\\n;if (typeof run === 'function') { return await run(input, console); }\\n})(input, console);";
    const script = new vm.Script(wrapped, { filename: 'sidecar-plugin.vm.js' });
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

function runIsolatedWorker(
  script: string,
  workerData: Record<string, any>,
  timeoutMs: number,
  maxMemoryMb: number
): Promise<{ status: 'completed' | 'timeout' | 'error'; output: any; logs: string[]; error: string | null; duration_ms: number }> {
  const start = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(script, {
      eval: true,
      workerData,
      env: {},
      resourceLimits: {
        maxOldGenerationSizeMb: Math.max(16, Math.min(64, maxMemoryMb)),
        maxYoungGenerationSizeMb: 16,
      },
    });

    const finish = (res: {
      status: 'completed' | 'timeout' | 'error';
      output: any;
      logs: string[];
      error: string | null;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...res, duration_ms: Date.now() - start });
    };

    const timer = setTimeout(() => {
      finish({
        status: 'timeout',
        output: null,
        logs: [],
        error: `Sandbox sidecar exceeded ${timeoutMs}ms time budget and was terminated`,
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
          output: null,
          logs: Array.isArray(msg.logs) ? msg.logs : [],
          error: msg.error || 'Sidecar execution error',
        });
      }
    });

    worker.on('error', (err) => {
      finish({
        status: 'error',
        output: null,
        logs: [],
        error: err?.message || String(err),
      });
    });

    worker.on('exit', (code) => {
      if (!settled && code !== 0) {
        finish({
          status: 'error',
          output: null,
          logs: [],
          error: `Sidecar worker exited with code ${code}`,
        });
      }
    });
  });
}

export function createSandboxRunnerApp(options?: { token?: string }): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      return res.status(400).json({ status: 'blocked', error: 'Malformed JSON payload' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ status: 'blocked', error: 'Payload exceeds 512KB transport limit' });
    }
    return next(err);
  });

  const configuredToken = (options?.token ?? process.env.SANDBOX_RUNNER_TOKEN ?? '').trim();

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'healthy',
      service: 'iuin-sandbox-runner',
      runtime: 'isolated-worker-threads',
      token_protected: Boolean(configuredToken),
      max_payload_bytes: MAX_PAYLOAD_BYTES,
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/execute', async (req: Request, res: Response) => {
    if (configuredToken) {
      const provided = String(req.headers['x-sandbox-token'] || '');
      if (!provided || !sha256Equal(provided, configuredToken)) {
        return res.status(401).json({ status: 'blocked', output: null, logs: [], error: 'Invalid or missing X-Sandbox-Token' });
      }
    }

    const body = req.body || {};
    const runtime = body.runtime === 'js' || body.runtime === 'isolated_js' ? 'js' : 'wasm';
    const timeoutMs = Math.max(50, Math.min(5000, Number(body.timeout_ms) || 1000));

    if (runtime === 'wasm') {
      const wasmB64 = typeof body.wasm_base64 === 'string' ? body.wasm_base64 : '';
      if (!wasmB64) {
        return res.status(400).json({ status: 'blocked', output: null, logs: [], error: 'wasm_base64 is required' });
      }
      const buf = Buffer.from(wasmB64, 'base64');
      if (buf.length > MAX_PAYLOAD_BYTES) {
        return res.status(400).json({ status: 'blocked', output: null, logs: [], error: 'WASM payload exceeds 256KB limit' });
      }
      if (buf.length < 8 || buf[0] !== 0x00 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) {
        return res.status(400).json({ status: 'blocked', output: null, logs: [], error: 'Invalid WebAssembly magic header' });
      }
      const maxPages = Math.max(1, Math.min(32, Number(body.max_memory_pages) || 16));
      const result = await runIsolatedWorker(
        WASM_WORKER_SCRIPT,
        {
          wasmBytes: Array.from(buf),
          exportFn: typeof body.export_fn === 'string' ? body.export_fn : 'run',
          args: Array.isArray(body.args) ? body.args.slice(0, 16).map(Number) : [],
          maxPages,
        },
        timeoutMs,
        32
      );
      return res.json({ ...result, logs: ['[sandbox-runner-sidecar]', ...result.logs] });
    }

    const code = typeof body.code === 'string' ? body.code : '';
    const input = body.input && typeof body.input === 'object' ? body.input : {};
    const payloadBytes = Buffer.byteLength(code, 'utf8') + Buffer.byteLength(JSON.stringify(input), 'utf8');
    if (payloadBytes > MAX_PAYLOAD_BYTES) {
      return res.status(400).json({ status: 'blocked', output: null, logs: [], error: 'JS payload exceeds 256KB limit' });
    }
    const scan = validateSandboxJsSource(code);
    if (!scan.clean) {
      return res.status(403).json({
        status: 'blocked',
        output: null,
        logs: [],
        error: `Plugin blocked by sidecar static policy: ${scan.findings.join(', ')}`,
      });
    }
    const maxMemoryMb = Math.max(16, Math.min(64, Number(body.max_memory_mb) || 32));
    const result = await runIsolatedWorker(
      JS_WORKER_SCRIPT,
      { code, input, timeoutMs },
      timeoutMs,
      maxMemoryMb
    );
    return res.json({ ...result, logs: ['[sandbox-runner-sidecar]', ...result.logs] });
  });

  return app;
}

const isMainEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainEntry) {
  const app = createSandboxRunnerApp();
  const server = app.listen(SANDBOX_PORT, '0.0.0.0', () => {
    console.log(`[IUIN Sandbox Sidecar] Listening on http://0.0.0.0:${SANDBOX_PORT}`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
