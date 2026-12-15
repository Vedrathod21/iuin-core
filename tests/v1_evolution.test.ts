import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDbForTests } from '../src/storage.js';
import { resetRegistriesForTests } from '../src/registry.js';
import { resetMarketplaceForTests, signMarketplaceManifest } from '../src/marketplace.js';
import { resetDomainRouterForTests } from '../src/domains.js';
import { resetDistributedForTests } from '../src/distributed.js';
import { resetEventBusForTests } from '../src/events.js';
import { getSettings } from '../src/config.js';
import { renderUiClientScript } from '../src/uiClientScript.js';
import { RedisRateLimitStore } from '../src/rateLimitStore.js';
import { getEventBus } from '../src/events.js';
import { getPluginSandbox, resetSandboxRunnerCircuitForTests } from '../src/sandbox.js';
import { ListingType } from '../src/types.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

// Minimal valid WebAssembly module exporting `add(a: i32, b: i32) -> i32`
const ADD_WASM_BASE64 = 'AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=';

describe('IUIN v1.0 Evolution (v1.0-A Modularity/CSP/RL + v1.0-C Supply Chain/Python Bridge)', () => {
  beforeEach(() => {
    process.env.IUIN_DB_PATH = ':memory:';
    process.env.NODE_ENV = 'test';
    getSettings().require_api_key = false;
    getSettings().api_key = '';
    delete process.env.REQUIRE_SIGNED_PLUGINS;
    delete process.env.SANDBOX_RUNNER_URL;
    resetDbForTests();
    resetRegistriesForTests();
    resetMarketplaceForTests();
    resetDomainRouterForTests();
    resetDistributedForTests();
    resetEventBusForTests();
    resetSandboxRunnerCircuitForTests();
  });

  it('Serves external /ui-app.js and /docs-app.js with strict iframe-safe CSP headers', async () => {
    const scriptText = renderUiClientScript();
    expect(() => new Function(scriptText)).not.toThrow();

    const app = createApp();
    const home = await request(app).get('/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('<script src="/ui-app.js" defer></script>');
    const csp = String(home.headers['content-security-policy'] || '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('frame-ancestors *');
    expect(csp).toContain("script-src 'self' https://cdn.tailwindcss.com");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");

    const jsRes = await request(app).get('/ui-app.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers['content-type']).toContain('application/javascript');
    expect(jsRes.text).toContain('function switchView');

    const docsRes = await request(app).get('/docs');
    expect(docsRes.status).toBe(200);
    expect(docsRes.text).toContain('<script src="/docs-app.js" defer></script>');

    const docsJs = await request(app).get('/docs-app.js');
    expect(docsJs.status).toBe(200);
    expect(docsJs.headers['content-type']).toContain('application/javascript');
  });

  it('Supports RedisRateLimitStore fixed-window fallback & SSE Last-Event-ID resume', async () => {
    const store = new RedisRateLimitStore('test:rl:');
    store.init({ windowMs: 10_000 });
    const a = await store.increment('ip-1');
    const b = await store.increment('ip-1');
    expect(a.totalHits).toBe(1);
    expect(b.totalHits).toBe(2);
    await store.decrement('ip-1');
    const c = await store.increment('ip-1');
    expect(c.totalHits).toBe(2);
    await store.resetKey('ip-1');
    const d = await store.increment('ip-1');
    expect(d.totalHits).toBe(1);

    const bus = getEventBus();
    const firstEvt = bus.publish({ type: 'task.started', actor: 'test', target_id: 'task-sse-1', summary: 'One' });
    const secondEvt = bus.publish({ type: 'task.completed', actor: 'test', target_id: 'task-sse-1', summary: 'Two' });

    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const controller = new AbortController();
      const resp = await fetch(`http://127.0.0.1:${addr.port}/v1/events/stream?last_event_id=${encodeURIComponent(firstEvt.event_id)}`, {
        signal: controller.signal,
      });
      expect(resp.status).toBe(200);
      const reader = resp.body!.getReader();
      const decoder = new TextDecoder();
      let collected = '';
      for (let i = 0; i < 6; i++) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<{ done: true; value: undefined }>((r) => setTimeout(() => r({ done: true, value: undefined }), 1000)),
        ]);
        if (chunk.value) collected += decoder.decode(chunk.value, { stream: true });
        if (collected.includes(secondEvt.event_id)) break;
      }
      controller.abort();
      expect(collected).toContain('retry: 3000');
      expect(collected).toContain(secondEvt.event_id);
      expect(collected).not.toContain(`id: ${firstEvt.event_id}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('Enforces Ed25519 publisher signatures, key revocation, SemVer deps, and SSRF-safe remote sandbox runner', async () => {
    const app = createApp();

    // 1. Async dual-repo routes
    const domainsRes = await request(app).get('/v1/domains');
    expect(domainsRes.status).toBe(200);
    expect(domainsRes.body.length).toBeGreaterThanOrEqual(20);

    const memWrite = await request(app).post('/v1/memory').send({
      scope: 'project',
      owner_id: 'v1-test',
      key_name: 'async_parity',
      value: { ok: true },
    });
    expect(memWrite.status).toBe(200);
    const memRead = await request(app).get('/v1/memory?q=async_parity');
    expect(memRead.status).toBe(200);
    expect(memRead.body.some((m: any) => m.memory_id === memWrite.body.memory_id)).toBe(true);

    // 2. Register Ed25519 publisher key
    const pubKeyRes = await request(app)
      .post('/v1/marketplace/publishers/keys')
      .send({ publisher_id: 'cloud-dynasty-verified' });
    expect(pubKeyRes.status).toBe(201);
    const pubKeyId = pubKeyRes.body.key.pub_key_id;
    const privPem = pubKeyRes.body.private_key_pem;
    expect(pubKeyId).toBeTruthy();
    expect(privPem).toContain('BEGIN PRIVATE KEY');

    // 3. Sign & publish WASM plugin
    const pluginBundle = {
      runtime: 'wasm' as const,
      wasm_base64: ADD_WASM_BASE64,
      export_fn: 'add',
      timeout_ms: 1000,
    };
    const manifestInput = {
      name: 'Signed Adder WASM',
      version: '1.2.0',
      publisher: 'cloud-dynasty-verified',
      capabilities: ['math_add'],
      plugin_bundle: pluginBundle,
    };
    const signature = signMarketplaceManifest(manifestInput, privPem);

    const pubListing = await request(app).post('/v1/marketplace').send({
      ...manifestInput,
      listing_type: ListingType.TOOL,
      publisher_key_id: pubKeyId,
      publisher_signature: signature,
    });
    expect(pubListing.status).toBe(200);
    expect(pubListing.body.metadata.signature_status).toBe('valid');

    // Approve & install with REQUIRE_SIGNED_PLUGINS=true
    process.env.REQUIRE_SIGNED_PLUGINS = 'true';
    const rev = await request(app)
      .post(`/v1/marketplace/${pubListing.body.listing_id}/review`)
      .send({ decision: 'passed' });
    expect(rev.status).toBe(200);

    const inst = await request(app).post(`/v1/marketplace/${pubListing.body.listing_id}/install`).send({});
    expect(inst.status).toBe(200);
    expect(inst.body.signature_status).toBe('valid');

    const execRes = await request(app)
      .post(`/v1/marketplace/${pubListing.body.listing_id}/execute`)
      .send({ args: [19, 23], export_fn: 'add' });
    expect(execRes.status).toBe(200);
    expect(execRes.body.output).toBe(42);

    // 4. Unsigned plugin blocked when REQUIRE_SIGNED_PLUGINS=true
    const unsignedPub = await request(app).post('/v1/marketplace').send({
      name: 'Unsigned Plugin',
      listing_type: ListingType.TOOL,
      version: '1.0.0',
      capabilities: ['test'],
    });
    await request(app).post(`/v1/marketplace/${unsignedPub.body.listing_id}/review`).send({ decision: 'passed' });
    const unsignedInstall = await request(app).post(`/v1/marketplace/${unsignedPub.body.listing_id}/install`).send({});
    expect(unsignedInstall.status).toBe(400);
    expect(unsignedInstall.body.detail).toContain('REQUIRE_SIGNED_PLUGINS=true');

    // 5. Tampered bundle fails signature check immediately
    const tamperedPub = await request(app).post('/v1/marketplace').send({
      ...manifestInput,
      name: 'Tampered Name',
      listing_type: ListingType.TOOL,
      publisher_key_id: pubKeyId,
      publisher_signature: signature,
    });
    expect(tamperedPub.status).toBe(200);
    expect(tamperedPub.body.metadata.signature_status).toBe('invalid');
    expect(tamperedPub.body.security_review).toBe('rejected');

    // 6. Revoking key blocks future execution of previously signed plugin
    const revokeRes = await request(app).delete(`/v1/marketplace/publishers/keys/${pubKeyId}`);
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.status).toBe('revoked');

    const blockedAfterRevoke = await request(app)
      .post(`/v1/marketplace/${pubListing.body.listing_id}/execute`)
      .send({ args: [1, 2] });
    expect(blockedAfterRevoke.status).toBe(403);
    expect(blockedAfterRevoke.body.detail).toContain("signature_status='revoked'");

    // 7. SemVer dependency mismatch rejection
    delete process.env.REQUIRE_SIGNED_PLUGINS;
    const depCheck = await request(app).post('/v1/marketplace').send({
      name: 'Dependent Plugin',
      listing_type: ListingType.AGENT,
      version: '1.0.0',
      capabilities: ['dep_test'],
      dependencies: ['mkt-agent-research-001@^2.0.0'],
    });
    await request(app).post(`/v1/marketplace/${depCheck.body.listing_id}/review`).send({ decision: 'passed' });
    const badDepInstall = await request(app).post(`/v1/marketplace/${depCheck.body.listing_id}/install`).send({});
    expect(badDepInstall.status).toBe(400);
    expect(badDepInstall.body.detail).toContain('Incompatible dependency');

    // 8. Remote sandbox runner SSRF protection
    process.env.SANDBOX_RUNNER_URL = 'http://169.254.169.254/latest/meta-data';
    const ssrfRes = await getPluginSandbox().executeWasm({ wasm_base64: ADD_WASM_BASE64, args: [1, 2] });
    expect(ssrfRes.status).toBe('error');
    expect(ssrfRes.error).toContain('Remote sandbox runner failed');
  });

  it('Executes live Python UICP 0.2 worker bridge against an HTTP IUIN server (--once)', async () => {
    const app = createApp();
    const enqueue = await request(app).post('/v1/workers/jobs').send({
      task_id: 'task-py-bridge-1',
      job_type: 'langgraph_research',
      payload: { title: 'Grid Resilience', question: 'Analyze microgrid failover latency' },
    });
    expect(enqueue.status).toBe(200);
    const enqueuedJobId = enqueue.body.job_id;

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const { stdout } = await execAsync(
        `python3 sdk/python_uicp_worker.py --base-url http://127.0.0.1:${addr.port} --once --no-langgraph`,
        { timeout: 15_000 }
      );
      const parsed = JSON.parse(stdout.trim());
      expect(parsed.bootstrap.node_id).toBeTruthy();
      expect(parsed.bootstrap.key_id).toBeTruthy();
      expect(parsed.bootstrap.worker_id).toBeTruthy();
      expect(parsed.cycle.leased).toBe(true);
      expect(parsed.cycle.job_id).toBe(enqueuedJobId);
      expect(parsed.cycle.heartbeat_receipt.delivered).toBe(true);
      expect(parsed.cycle.heartbeat_receipt.signature_algorithm).toBe('Ed25519');
      expect(parsed.cycle.result_receipt.delivered).toBe(true);
      expect(parsed.cycle.completed.status).toBe('completed');
      expect(parsed.cycle.completed.result.engine).toBe('python-dag-bridge');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20_000);

  it('Surfaces HTTP 400 validation body in IUINClient and verifies local Python Ed25519 signing against /v1/uicp/send', async () => {
    const app = createApp();
    const hitPaths: string[] = [];
    const server = http.createServer((req, res) => {
      hitPaths.push(`${req.method} ${req.url}`);
      app(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

    let shimDir: string | null = null;
    try {
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      // 1. Verify IUINClient surfaces HTTP 400 validation JSON (error_code + errors) cleanly
      const { stdout: errOut } = await execFileAsync(
        'python3',
        [
          '-c',
          [
            'import json, sys, urllib.error',
            'sys.path.insert(0, "sdk")',
            'from iuin_sdk import IUINClient, IUINHTTPError',
            `c = IUINClient(${JSON.stringify(baseUrl)})`,
            'node = c.register_node("err-check-node", node_type="compute")',
            'c.provision_node_key(node["node_id"])',
            'env = c.build_uicp_envelope(source_node_id=node["node_id"], target_node_id=None, message_type="NODE_HEARTBEAT", payload={"probe": 1}, protocol_version="0.2")',
            'try:',
            '    c.send_uicp_message(env, require_ed25519=True)',
            'except IUINHTTPError as e:',
            '    assert isinstance(e, urllib.error.HTTPError)',
            '    print(json.dumps({"code": e.code, "str": str(e), "parsed": e.parsed_body}))',
          ].join('\n'),
        ],
        { timeout: 10_000 }
      );
      const errInfo = JSON.parse(errOut.trim());
      expect(errInfo.code).toBe(400);
      expect(errInfo.str).toContain('INVALID_SIGNATURE');
      expect(errInfo.str).toContain('Missing Ed25519 signature');
      expect(errInfo.parsed.error_code).toBe('INVALID_SIGNATURE');

      // 2. Ensure _sign_locally_ed25519 runs (using system cryptography or OpenSSL Ed25519 shim when absent)
      let hasCryptography = false;
      try {
        await execFileAsync('python3', ['-c', 'import cryptography'], { timeout: 5_000 });
        hasCryptography = true;
      } catch {
        hasCryptography = false;
      }

      const pyEnv: NodeJS.ProcessEnv = { ...process.env };
      if (!hasCryptography) {
        shimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iuin-py-ed25519-'));
        fs.mkdirSync(path.join(shimDir, 'cryptography/hazmat/primitives/asymmetric'), { recursive: true });
        fs.writeFileSync(path.join(shimDir, 'cryptography/__init__.py'), '');
        fs.writeFileSync(path.join(shimDir, 'cryptography/hazmat/__init__.py'), '');
        fs.writeFileSync(path.join(shimDir, 'cryptography/hazmat/primitives/__init__.py'), '');
        fs.writeFileSync(path.join(shimDir, 'cryptography/hazmat/primitives/asymmetric/__init__.py'), '');
        fs.writeFileSync(
          path.join(shimDir, 'cryptography/hazmat/primitives/asymmetric/ed25519.py'),
          [
            'import os, subprocess, tempfile',
            'class Ed25519PrivateKey:',
            '    def __init__(self, pem_bytes: bytes):',
            '        self._pem_bytes = pem_bytes',
            '    def sign(self, data: bytes) -> bytes:',
            '        with tempfile.NamedTemporaryFile(delete=False) as kf, tempfile.NamedTemporaryFile(delete=False) as df:',
            '            kf.write(self._pem_bytes)',
            '            df.write(data)',
            '            kf_path, df_path = kf.name, df.name',
            '        try:',
            "            return subprocess.check_output(['openssl', 'pkeyutl', '-sign', '-inkey', kf_path, '-rawin', '-in', df_path])",
            '        finally:',
            '            os.unlink(kf_path)',
            '            os.unlink(df_path)',
          ].join('\n')
        );
        fs.writeFileSync(
          path.join(shimDir, 'cryptography/hazmat/primitives/serialization.py'),
          [
            'from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey',
            'def load_pem_private_key(data: bytes, password=None):',
            '    return Ed25519PrivateKey(data)',
          ].join('\n')
        );
        pyEnv.PYTHONPATH = pyEnv.PYTHONPATH ? `${shimDir}:${pyEnv.PYTHONPATH}` : shimDir;
      }

      const enqueue = await request(app).post('/v1/workers/jobs').send({
        task_id: 'task-py-local-ed25519',
        job_type: 'langgraph_research',
        payload: { title: 'Local Sign Check', question: 'Verify canonical Ed25519 local signing' },
      });
      expect(enqueue.status).toBe(200);

      hitPaths.length = 0;
      const { stdout: bridgeOut } = await execFileAsync(
        'python3',
        ['sdk/python_uicp_worker.py', '--base-url', baseUrl, '--once', '--no-langgraph'],
        { env: pyEnv, timeout: 15_000 }
      );
      const parsed = JSON.parse(bridgeOut.trim());
      expect(parsed.cycle.heartbeat_receipt.delivered).toBe(true);
      expect(parsed.cycle.heartbeat_receipt.signature_valid).toBe(true);
      expect(parsed.cycle.heartbeat_receipt.signature_algorithm).toBe('Ed25519');
      expect(parsed.cycle.result_receipt.delivered).toBe(true);
      expect(parsed.cycle.result_receipt.signature_valid).toBe(true);
      // Confirm local Ed25519 signing was used without falling back to /v1/uicp/sign
      expect(hitPaths.some((p) => p.includes('/v1/uicp/sign'))).toBe(false);

      // 3. Verify canonical edge cases (null target_node_id, integer-valued float 8.0, non-ASCII text)
      const { stdout: edgeOut } = await execFileAsync(
        'python3',
        [
          '-c',
          [
            'import json, sys',
            'sys.path.insert(0, "sdk")',
            'from iuin_sdk import IUINClient',
            'from python_uicp_worker import _sign_locally_ed25519',
            `c = IUINClient(${JSON.stringify(baseUrl)})`,
            'node = c.register_node("canonical-edge-node", node_type="compute")',
            'prov = c.provision_node_key(node["node_id"])',
            'env = c.build_uicp_envelope(source_node_id=node["node_id"], target_node_id=None, message_type="NODE_HEARTBEAT", payload={"memory_gb": 8.0, "label": "café", "nested": [True, None, 2.5]}, protocol_version="0.2")',
            'signed = _sign_locally_ed25519(env, prov["key"]["key_id"], prov["private_key_pem"])',
            'assert signed is not None',
            'res = c.send_uicp_message(signed, require_ed25519=True)',
            'print(json.dumps(res))',
          ].join('\n'),
        ],
        { env: pyEnv, timeout: 10_000 }
      );
      const edgeRes = JSON.parse(edgeOut.trim());
      expect(edgeRes.delivered).toBe(true);
      expect(edgeRes.signature_valid).toBe(true);
      expect(edgeRes.signature_algorithm).toBe('Ed25519');
    } finally {
      if (shimDir) {
        fs.rmSync(shimDir, { recursive: true, force: true });
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 25_000);
});
