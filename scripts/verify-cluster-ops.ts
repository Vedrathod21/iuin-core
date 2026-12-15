import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function assertFileExists(relPath: string): string {
  const full = path.resolve(process.cwd(), relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required cluster ops artifact: ${relPath}`);
  }
  return fs.readFileSync(full, 'utf-8');
}

function runCheck(name: string, fn: () => string): CheckResult {
  try {
    const detail = fn();
    return { name, ok: true, detail };
  } catch (err: any) {
    return { name, ok: false, detail: err?.message || String(err) };
  }
}

async function main() {
  const results: CheckResult[] = [];

  results.push(
    runCheck('docker-compose.cluster.yml services', () => {
      const yml = assertFileExists('docker-compose.cluster.yml');
      for (const svc of ['postgres:', 'redis:', 'neo4j:', 'minio:', 'sandbox-runner:', 'iuin-core:']) {
        if (!yml.includes(svc)) throw new Error(`Missing service ${svc} in docker-compose.cluster.yml`);
      }
      for (const envKey of ['DATABASE_URL=', 'REDIS_URL=', 'NEO4J_URI=', 'S3_ENDPOINT=', 'S3_BUCKET=', 'SANDBOX_RUNNER_URL=']) {
        if (!yml.includes(envKey)) throw new Error(`Missing ${envKey} in iuin-core environment`);
      }
      return 'Verified postgres, redis, neo4j, minio, sandbox-runner, and iuin-core cluster topology';
    })
  );

  results.push(
    runCheck('PostgreSQL migrations 001..009', () => {
      const expected = [
        '001_postgres_pgvector.sql',
        '002_runtime_cluster_tables.sql',
        '003_auth_tenants_dlq_sandbox.sql',
        '004_neural_rag_s3_neo4j.sql',
        '005_evolution_e1_e2_e3.sql',
        '006_evolution_e4_e5.sql',
        '007_v1_hardening.sql',
        '008_v1_scholarly_grounding.sql',
        '009_v1_1_rag_hardening.sql',
      ];
      for (const file of expected) {
        const sql = assertFileExists(path.join('database', 'migrations', file));
        if (!/CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+EXTENSION|CREATE\s+INDEX/i.test(sql)) {
          throw new Error(`Migration ${file} contains no DDL statements`);
        }
      }
      return `Verified ${expected.length} PostgreSQL/pgvector migration scripts`;
    })
  );

  results.push(
    runCheck('Helm chart structure & templates', () => {
      const chart = assertFileExists('ops/helm/iuin-core/Chart.yaml');
      if (!chart.includes('name: iuin-core')) throw new Error('Chart.yaml missing name: iuin-core');
      assertFileExists('ops/helm/iuin-core/values.yaml');
      assertFileExists('ops/helm/iuin-core/values-multi-region.yaml');
      const tplDir = path.resolve(process.cwd(), 'ops/helm/iuin-core/templates');
      const tplFiles = fs.readdirSync(tplDir).filter((f) => f.endsWith('.yaml') || f.endsWith('.tpl'));
      if (tplFiles.length < 4) throw new Error('Expected at least 4 Helm template files');
      for (const f of tplFiles) {
        const raw = fs.readFileSync(path.join(tplDir, f), 'utf-8');
        if (!raw.trim()) throw new Error(`Empty Helm template: ${f}`);
      }

      let helmCliDetail = 'helm CLI not present on PATH (validated chart/values/templates offline)';
      try {
        execSync('command -v helm', { stdio: 'ignore' });
        execSync('helm lint ops/helm/iuin-core', { stdio: 'pipe' });
        execSync('helm template iuin-core ops/helm/iuin-core -f ops/helm/iuin-core/values-multi-region.yaml > /dev/null', {
          stdio: 'pipe',
        });
        helmCliDetail = 'helm lint + helm template multi-region passed via live helm CLI';
      } catch (err: any) {
        if (String(err?.message || '').includes('helm lint') || String(err?.message || '').includes('helm template')) {
          throw err;
        }
      }
      return `${tplFiles.length} Helm templates verified; ${helmCliDetail}`;
    })
  );

  results.push(
    runCheck('Prometheus & Grafana observability configs', () => {
      const prom = assertFileExists('ops/prometheus/prometheus.yml');
      if (!prom.includes('metrics_path: /metrics') || !prom.includes('iuin-core')) {
        throw new Error('Prometheus scrape config missing iuin-core /metrics target');
      }
      assertFileExists('ops/grafana/provisioning/datasources/prometheus.yml');
      assertFileExists('ops/grafana/provisioning/dashboards/dashboards.yml');
      const dashRaw = assertFileExists('ops/grafana/iuin-core-dashboard.json');
      const dash = JSON.parse(dashRaw);
      const panels = Array.isArray(dash.panels) ? dash.panels : [];
      if (panels.length === 0) throw new Error('Grafana dashboard has no panels');
      return `Verified Prometheus config and Grafana dashboard (${panels.length} panels)`;
    })
  );

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name}: ${r.detail}`);
  }
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
