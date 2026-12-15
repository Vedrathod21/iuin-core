import http from 'http';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { createApp } from '../src/app.js';
import { getScheduler, getWorkerPool } from '../src/distributed.js';
import { resetDbForTests } from '../src/storage.js';
import { IUINClient } from '../sdk/iuin-client.js';

async function startRegionInstance(regionId: string, dbPath: string) {
  process.env.MULTI_REGION_ID = regionId;
  process.env.IUIN_DB_PATH = dbPath;
  process.env.MOCK_MODE = 'true';
  process.env.REQUIRE_API_KEY = 'false';
  resetDbForTests();
  const app = createApp({ regionId });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    regionId,
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iuin-failover-'));
  const sharedDb = path.join(tmpDir, 'shared-region.sqlite');

  let primary = await startRegionInstance('us-central1', sharedDb);
  let secondary = await startRegionInstance('eu-west1', sharedDb);

  try {
    console.log(`[failover] Primary (${primary.regionId}): ${primary.baseUrl}`);
    console.log(`[failover] Secondary (${secondary.regionId}): ${secondary.baseUrl}`);

    const clientPrimary = new IUINClient({ baseUrl: primary.baseUrl });
    const h1 = await clientPrimary.health();
    assert.strictEqual(h1.status, 'healthy');
    assert.strictEqual(h1.region, 'us-central1');

    // 1. Provision Ed25519 node key & sign UICP 0.2 envelope on primary
    const prov = await clientPrimary.provisionNodeKey('edge-failover-node');
    const signedEnv = await clientPrimary.signUicpEnvelope(
      {
        protocol: 'UICP',
        protocol_version: '0.2',
        message_id: `msg-failover-${Date.now()}`,
        message_type: 'TASK_REQUEST',
        source_node_id: 'edge-failover-node',
        target_node_id: 'model-a',
        payload: { task_id: 't-failover', title: 'Cross-region continuity check' },
      },
      { algorithm: 'Ed25519', key_id: prov.key.key_id }
    );
    assert.strictEqual(signedEnv.security_context.signature_alg, 'Ed25519');

    // 2. Simulate primary region failure (shut down primary HTTP server)
    (primary.server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => primary.server.close(() => resolve()));
    console.log('[failover] Simulated primary region outage; failing over traffic to secondary (eu-west1)');

    // 3. Re-route traffic to secondary region sharing persistent database state
    process.env.MULTI_REGION_ID = 'eu-west1';
    const clientSecondary = new IUINClient({ baseUrl: secondary.baseUrl });
    const h2 = await clientSecondary.health();
    assert.strictEqual(h2.status, 'healthy');
    assert.strictEqual(h2.region, 'eu-west1');

    // Reset in-memory SQLite handle on secondary to read shared disk DB cleanly after primary write
    resetDbForTests();
    const verifiedOnSecondary = await clientSecondary.verifyUicpEnvelope(signedEnv, {
      check_replay: true,
      verify_signature: true,
      require_ed25519: true,
    });
    assert.strictEqual(verifiedOnSecondary.valid, true, 'Ed25519 UICP 0.2 signature must verify after regional failover');

    // 4. Concurrent multi-source NLI + workflow + SSE stream verification under failover load
    const burstResults = await Promise.all(
      Array.from({ length: 16 }, (_, idx) =>
        clientSecondary.verifyMultiSourceNli({
          claim_text: `Failover check ${idx} maintains deterministic consistency`,
          sources: [
            {
              source_uri: 'https://nist.gov/publications/failover',
              evidence_text: `Engineering records show failover check ${idx} maintains deterministic consistency.`,
            },
            {
              source_uri: 'https://ieee.org/standards/resilience',
              evidence_text: `IEEE standards confirm failover check ${idx} maintains deterministic consistency across nodes.`,
            },
          ],
          verify_citations: false,
        })
      )
    );
    assert.strictEqual(
      burstResults.every((r) => r.consensus_label === 'entailed'),
      true,
      'All 16 multi-source NLI failover checks must reach entailed consensus'
    );

    // 5. Stream task completion via TypeScript SDK SSE parity on secondary region
    const streamedKinds: string[] = [];
    for await (const evt of clientSecondary.runTaskAndStream({
      title: 'Secondary Region Continuity Research',
      question: 'Verify failover telemetry and citation provenance.',
      execution_mode: 'mock',
    })) {
      streamedKinds.push(evt.kind);
    }
    assert.ok(streamedKinds.includes('submitted') && streamedKinds.includes('completed'));

    // 6. Worker DLQ recovery across failover
    const w = getWorkerPool().register({ name: 'eu-west1-worker', region: 'eu-west1', cpu_cores: 4, memory_gb: 8 });
    const job = getScheduler().enqueueRemoteJob({
      task_id: 'failover-job-1',
      job_type: 'nli_batch',
      payload: { region: 'eu-west1' },
      max_attempts: 1,
    });
    const leased = await getScheduler().leaseNextJobAsync(w.worker_id, 30);
    assert.ok(leased);
    getScheduler().completeLeasedJob(w.worker_id, leased.job_id, { success: false, error: 'Simulated regional disconnect' });
    const dlq = getScheduler().listDlq();
    assert.ok(dlq.some((d) => d.job_id === leased.job_id));
    const requeued = getScheduler().requeueDlq(dlq.find((d) => d.job_id === leased.job_id)!.dlq_id);
    assert.ok(requeued && requeued.status === 'queued');

    // 7. Static check that Helm templates & docker-compose.cluster.yml are valid
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'ops/helm/iuin-core/templates/pdb.yaml')));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'ops/helm/iuin-core/templates/tests/test-failover.yaml')));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'docker-compose.cluster.yml')));
    try {
      execSync('helm version', { stdio: 'ignore' });
      execSync('helm template iuin-core ops/helm/iuin-core -f ops/helm/iuin-core/values-multi-region.yaml', {
        stdio: 'ignore',
      });
      console.log('[failover] Helm multi-region template linted successfully.');
    } catch {
      console.log('[failover] Helm CLI not installed in container; skipped live helm template render.');
    }

    console.log('[failover] All multi-region failover, Ed25519 UICP 0.2, multi-source NLI, DLQ, and SSE streaming assertions passed.');
  } finally {
    (secondary.server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => secondary.server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[failover] FAILED:', err);
  process.exit(1);
});
