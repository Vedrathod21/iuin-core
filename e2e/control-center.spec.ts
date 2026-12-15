import { test, expect, Page } from '@playwright/test';

async function attachErrorCollectors(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore external font/CDN fetch noise if offline, keep app errors
      if (!txt.includes('fonts.googleapis.com') && !txt.includes('fonts.gstatic.com') && !txt.includes('cdn.tailwindcss.com')) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  return {
    assertClean: () => {
      expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(serverErrors, `HTTP 5xx responses: ${serverErrors.join(' | ')}`).toEqual([]);
    },
  };
}

test.describe('IUIN Core Control Center — All 15 Views E2E', () => {
  test('Loads health status and exercises every view 01 through 15 cleanly', async ({ page }) => {
    const errors = await attachErrorCollectors(page);

    // Deterministic mock for external Crossref/arXiv network calls inside View 04 Scholarly UI
    await page.route('**/v1/verification/scholarly/resolve', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          identifier: '1706.03762v7',
          provider: 'arxiv',
          title: 'Attention Is All You Need',
          authors: ['Ashish Vaswani', 'Noam Shazeer'],
          abstract:
            'The Transformer architecture relies entirely on attention mechanisms to draw global dependencies and enable parallel sequence modeling without recurrence.',
          venue: 'NeurIPS 2017',
          published_at: '2017-06-12T17:57:34Z',
          canonical_uri: 'https://arxiv.org/abs/1706.03762v7',
          doi: null,
          arxiv_id: '1706.03762v7',
          citation_count: null,
          categories: ['cs.CL', 'cs.LG'],
          reachable: true,
          status_code: 200,
          fetched_at: new Date().toISOString(),
        }),
      });
    });

    await page.route('**/v1/verification/nli/ground', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          claim_text: 'Attention mechanisms enable parallel sequence modeling without recurrence.',
          scholarly_references: [
            {
              identifier: '1706.03762v7',
              provider: 'arxiv',
              title: 'Attention Is All You Need',
              authors: ['Ashish Vaswani', 'Noam Shazeer'],
              abstract:
                'The Transformer architecture enables parallel sequence modeling using attention mechanisms without recurrence.',
              venue: 'NeurIPS 2017',
              published_at: '2017-06-12T17:57:34Z',
              canonical_uri: 'https://arxiv.org/abs/1706.03762v7',
              doi: null,
              arxiv_id: '1706.03762v7',
              citation_count: null,
              categories: ['cs.CL'],
              reachable: true,
              status_code: 200,
              fetched_at: new Date().toISOString(),
            },
          ],
          multi_nli: {
            multi_id: 'mnli-e2e-01',
            consensus_label: 'entailed',
            aggregate_confidence: 0.91,
            recommended_status: 'SUPPORTED',
            average_citation_quality: 0.86,
            source_verdicts: [
              {
                source_id: 'arxiv:1706.03762v7',
                label: 'entailed',
                confidence: 0.91,
              },
            ],
          },
        }),
      });
    });

    // Desktop viewport so left sidebar is visible
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page).toHaveTitle(/IUIN Core/);
    await expect(page.locator('#systemHealthText')).toContainText('15-View Control Center');

    // ---------------- VIEW 01: COLLABORATIVE RESEARCH ----------------
    await expect(page.locator('#view-research')).toBeVisible();
    await expect(page.locator('#taskDomainSelector input[name="taskTargetDomain"]').first()).toBeAttached();
    await page.selectOption('#taskExecutionMode', 'mock');
    await page.click('#btnSubmitTask');
    await expect(page.locator('#reportMetaLine')).toContainText('COMPLETED', { timeout: 15_000 });
    await expect(page.locator('#reportContainer')).toContainText('Final Desired Outcome');
    await page.click('#rtab-team');
    await expect(page.locator('#reportContainer')).toContainText('Central Intelligence Office');
    await page.click('#rtab-labs');
    await expect(page.locator('#reportContainer')).toContainText('Innovation Lab');
    await page.click('#rtab-audit');
    await expect(page.locator('#reportContainer')).toContainText('Transparent Decision Trail');
    await page.click('#rtab-overview');

    // Archive task artifact to populate View 12 too
    await page.click('#btnArchiveArtifact');
    await expect(page.locator('#btnDownloadArchivedArtifact')).toBeVisible();

    // ---------------- VIEW 02: INTERACTIVE NODE MESH ----------------
    await page.click('#nav-network');
    await expect(page.locator('#view-network')).toBeVisible();
    await expect(page.locator('#view-research')).toBeHidden();
    await expect(page.locator('#networkSvgContainer svg')).toBeVisible();
    await expect(page.locator('#nodeTableBody tr').first()).toBeVisible();
    await page.locator('#networkSvgContainer svg g').first().click();
    await expect(page.locator('#selectedNodeInspector')).toBeVisible();

    // ---------------- VIEW 03: KNOWLEDGE GRAPH & VECTOR RAG ----------------
    await page.click('#nav-knowledge-graph');
    await expect(page.locator('#view-knowledge-graph')).toBeVisible();
    await expect(page.locator('#kgGraphMeta')).toContainText('entities');
    await page.fill('#kgIngestTitle', 'Playwright Solar Telemetry Brief');
    await page.fill('#kgIngestText', 'LoRaWAN edge telemetry paired with solar microgrids preserves hospital uptime.');
    await page.click('button:has-text("Chunk & Vector-Index")');
    await expect(page.locator('#kgIngestStatus')).toContainText('Indexed');
    await page.click('#view-knowledge-graph button:has-text("Search")');
    await expect(page.locator('#kgSemanticResults')).toContainText('sim=');
    await page.selectOption('#kgSearchMode', 'hybrid');
    await page.click('#view-knowledge-graph button:has-text("Search")');
    await expect(page.locator('#kgSemanticResults')).toContainText('hybrid=');

    // ---------------- VIEW 04: EXPERT VERIFICATION, MULTI-NLI & SCHOLARLY ----------------
    await page.click('#nav-verification');
    await expect(page.locator('#view-verification')).toBeVisible();
    await page.click('button:has-text("Run Multi-Source NLI")');
    await expect(page.locator('#multiNliOutput')).toContainText('Consensus:');

    // Test new v1.0-D Scholarly & DOI Grounding Panel
    await page.fill('#scholarlyIdentifierInput', '1706.03762');
    await page.click('button:has-text("Resolve Identifier")');
    await expect(page.locator('#scholarlyGroundingOutput')).toContainText('Attention Is All You Need');
    await page.click('button:has-text("Ground & Verify Claim")');
    await expect(page.locator('#scholarlyGroundingOutput')).toContainText('Grounded Consensus: ENTAILED');

    // ---------------- VIEW 05: DEPARTMENTS & 20 DOMAINS ----------------
    await page.click('#nav-domains');
    await expect(page.locator('#view-domains')).toBeVisible();
    await expect(page.locator('#departmentsGrid > div')).toHaveCount(5);
    await expect(page.locator('#domainsGrid > div')).toHaveCount(20);
    await page.click('button:has-text("Run Domain")');
    await expect(page.locator('#domainRunOutput')).toBeVisible();

    // ---------------- VIEW 06: UICP 0.2 & ED25519 KEYS ----------------
    await page.click('#nav-uicp');
    await expect(page.locator('#view-uicp')).toBeVisible();
    await page.click('button:has-text("Provision")');
    await expect(page.locator('#uicpKeysList')).toContainText('federated-node-01');
    await page.click('button:has-text("Sign Ed25519")');
    await expect(page.locator('#uicpValidationResult')).toContainText('Signed UICP/0.2 envelope');
    await page.click('button:has-text("Validate Envelope")');
    await expect(page.locator('#uicpValidationResult')).toContainText('Valid UICP/0.2 envelope');
    await page.click('button:has-text("Verify Audit Chain Integrity")');
    await expect(page.locator('#auditVerifyBanner')).toContainText('valid=true');

    // ---------------- VIEW 07: VISUAL DAG WORKFLOW BUILDER ----------------
    await page.click('#nav-workflows');
    await expect(page.locator('#view-workflows')).toBeVisible();
    await expect(page.locator('#dagSvgContainer svg')).toBeVisible();
    await page.fill('#dagStepName', 'E2E Verification Audit');
    await page.click('button:has-text("+ Add Step")');
    await expect(page.locator('#dagStepsList')).toContainText('E2E Verification Audit');
    await page.click('button:has-text("Launch DAG Workflow")');
    await expect(page.locator('#workflowsList')).toContainText('Custom Federated Verification DAG');

    // ---------------- VIEW 08: SANDBOXED TOOLS & WASM RUNNER ----------------
    await page.click('#nav-tools');
    await expect(page.locator('#view-tools')).toBeVisible();
    await page.click('#view-tools button:has-text("Run")');
    await expect(page.locator('#toolOutputBox')).toContainText('144');
    await page.click('button:has-text("Validate Plugin Policy")');
    await expect(page.locator('#sandboxOutputBox')).toContainText('"clean": true');
    await page.click('button:has-text("Execute JS")');
    await expect(page.locator('#sandboxOutputBox')).toContainText('"sum": 42');
    await page.click('button:has-text("Run Sample WASM")');
    await expect(page.locator('#sandboxOutputBox')).toContainText('42');
    await expect(page.locator('#sandboxExecutionsList')).toContainText('direct-wasm');

    // ---------------- VIEW 09: UNIVERSAL AI MODEL HUB & TELEMETRY ----------------
    await page.click('#nav-models');
    await expect(page.locator('#view-models')).toBeVisible();
    await expect(page.locator('#modelHubList > div').first()).toBeVisible();
    await page.click('button:has-text("Route Top 3")');
    await expect(page.locator('#modelSelectResult')).toContainText('Selected (balanced)');

    // ---------------- VIEW 10: MULTI-AGENT ECOSYSTEM ----------------
    await page.click('#nav-agents');
    await expect(page.locator('#view-agents')).toBeVisible();
    await expect(page.locator('#agentEcosystemList > div').first()).toBeVisible();
    await page.click('button:has-text("Execute Agent")');
    await expect(page.locator('#agentExecOutput')).toContainText('"status": "completed"');
    await page.click('button:has-text("Start Cross-Critique")');
    await expect(page.locator('#critiqueSessionsList')).toContainText('Edge Telemetry Isolation Review');

    // ---------------- VIEW 11: DISTRIBUTED COMPUTE, DLQ & MARKETPLACE 2.0 ----------------
    await page.click('#nav-marketplace');
    await expect(page.locator('#view-marketplace')).toBeVisible();
    await expect(page.locator('#workersTableBody tr').first()).toBeVisible();
    await expect(page.locator('#marketplaceGrid > div').first()).toBeVisible();

    // ---------------- VIEW 12: DELIVERABLES & S3 ARTIFACTS ----------------
    await page.click('#nav-artifacts');
    await expect(page.locator('#view-artifacts')).toBeVisible();
    await expect(page.locator('#s3StatusBanner')).toContainText('Object Storage Backend:');
    await page.click('button:has-text("Upload Artifact")');
    await expect(page.locator('#artifactsList')).toContainText('verification-bundle.json');

    // ---------------- VIEW 13: MEMORY & RETENTION GOVERNANCE ----------------
    await page.click('#nav-memory');
    await expect(page.locator('#view-memory')).toBeVisible();
    await page.fill('#memKey', 'e2e_retention_key');
    await page.fill('#memValue', 'verified_e2e_value');
    await page.click('button:has-text("Store")');
    await expect(page.locator('#memoryEntriesList')).toContainText('e2e_retention_key');
    await page.click('button:has-text("Dry-Run Sweep")');
    await expect(page.locator('#retentionSweepOutput')).toBeVisible();

    // ---------------- VIEW 14: RBAC, ORGANIZATIONS & PROMPT DEFENSE ----------------
    await page.click('#nav-security');
    await expect(page.locator('#view-security')).toBeVisible();
    await page.click('button:has-text("Scan Input")');
    await expect(page.locator('#promptScanOutput')).toContainText('"flagged": true');

    // ---------------- VIEW 15: MULTI-REGION CLUSTER, OTEL & LIVE OPS ----------------
    await page.click('#nav-developer');
    await expect(page.locator('#view-developer')).toBeVisible();
    await expect(page.locator('#opsMetricsGrid > div')).toHaveCount(4);
    await expect(page.locator('#clusterBackendsList')).toContainText('sqlite_wal');
    await expect(page.locator('#clusterBackendsList')).toContainText('sandbox_sidecar');
    await expect(page.locator('#view-developer')).toContainText('migrations 001–009');
    await expect(page.locator('#sseStatusText')).toContainText('Connected (SSE Live)', { timeout: 10_000 });
    await page.click('button:has-text("Inspect PostgreSQL + pgvector DDL")');
    await expect(page.locator('#pgSchemaPreviewBox')).toContainText('CREATE TABLE');

    // Disconnect SSE cleanly before ending test
    await page.click('#sseToggleBtn');
    await expect(page.locator('#sseStatusText')).toContainText('Paused');

    errors.assertClean();
  });
});
