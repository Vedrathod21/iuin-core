import crypto from 'crypto';
import { MarketplaceListing, ListingType, ListingStatus, NodeType } from './types.js';
import { getDb } from './storage.js';
import { secureId } from './security.js';
import { getAuditLog, getNodeRegistry } from './registry.js';
import { getPluginSandbox, validatePluginSource, SandboxExecutionResult } from './sandbox.js';

export interface MarketplacePluginBundle {
  runtime: 'wasm' | 'isolated_js';
  wasm_base64?: string;
  code?: string;
  export_fn?: string;
  permissions?: string[];
  timeout_ms?: number;
  max_memory_mb?: number;
}

export interface MarketplaceReview {
  review_id: string;
  listing_id: string;
  author: string;
  rating: number;
  comment: string;
  created_at: string;
}

export interface MarketplaceInstall {
  listing_id: string;
  installed_by: string;
  version: string;
  manifest_sha256: string;
  installed_at: string;
}

function computeManifestDigest(listing: { name: string; version: string; capabilities: string[] }): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ name: listing.name, version: listing.version, capabilities: listing.capabilities }))
    .digest('hex')
    .slice(0, 16);
}

export class MarketplaceCatalog {
  constructor() {
    this.ensureSeeded();
  }

  private ensureSeeded() {
    const db = getDb();
    const count = (db.prepare('SELECT COUNT(*) as c FROM marketplace_listings').get() as { c: number }).c;
    if (count === 0) {
      this.seedDefaults();
    }
  }

  private save(item: MarketplaceListing) {
    getDb()
      .prepare('INSERT OR REPLACE INTO marketplace_listings (listing_id, data_json) VALUES (?, ?)')
      .run(item.listing_id, JSON.stringify(item));
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const seeds: MarketplaceListing[] = [
      {
        listing_id: 'mkt-agent-research-001',
        listing_type: ListingType.AGENT,
        name: 'Research Agent',
        version: '1.0.0',
        description: 'Structured research findings, risks and recommendations',
        capabilities: ['research_agent', 'scientific_research'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        documentation_url: '/docs#agents',
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 4.8,
        created_at: now,
        metadata: { manifest_sha256: computeManifestDigest({ name: 'Research Agent', version: '1.0.0', capabilities: ['research_agent'] }), dependencies: [] },
      },
      {
        listing_id: 'mkt-agent-planning-001',
        listing_type: ListingType.AGENT,
        name: 'Planning Agent',
        version: '1.0.0',
        description: 'Task decomposition into capability-routed DAG subtasks',
        capabilities: ['planning_agent', 'logical_analysis'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 4.7,
        created_at: now,
        metadata: { manifest_sha256: computeManifestDigest({ name: 'Planning Agent', version: '1.0.0', capabilities: ['planning_agent'] }), dependencies: [] },
      },
      {
        listing_id: 'mkt-domain-interior-001',
        listing_type: ListingType.DOMAIN,
        name: 'Interior Design Domain',
        version: '1.0.0',
        description: 'Space planning, materials, lighting under Cloud Dynasty language',
        capabilities: ['interior_design', 'space_planning'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 4.6,
        created_at: now,
        metadata: { manifest_sha256: computeManifestDigest({ name: 'Interior Design Domain', version: '1.0.0', capabilities: ['interior_design'] }), dependencies: [] },
      },
      {
        listing_id: 'mkt-domain-cafe-001',
        listing_type: ListingType.DOMAIN,
        name: 'Cafe Design Domain',
        version: '1.0.0',
        description: 'Cafe concept, kitchen layout and hospitality flow',
        capabilities: ['cafe_design', 'kitchen_layout'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 4.6,
        created_at: now,
        metadata: { manifest_sha256: computeManifestDigest({ name: 'Cafe Design Domain', version: '1.0.0', capabilities: ['cafe_design'] }), dependencies: [] },
      },
      {
        listing_id: 'mkt-domain-logic-001',
        listing_type: ListingType.DOMAIN,
        name: 'Logic Design Domain',
        version: '1.0.0',
        description: 'Digital logic architecture and verification guidance',
        capabilities: ['logic_design', 'digital_systems'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 4.7,
        created_at: now,
        metadata: { manifest_sha256: computeManifestDigest({ name: 'Logic Design Domain', version: '1.0.0', capabilities: ['logic_design'] }), dependencies: [] },
      },
      {
        listing_id: 'mkt-node-gpu-worker',
        listing_type: ListingType.NODE,
        name: 'Remote Worker Lease Agent Template',
        version: '0.2.0',
        description: 'Template for contributing remote HTTP worker compute via IUIN lease protocol',
        capabilities: ['compute', 'worker_lease'],
        license: 'Apache-2.0',
        publisher: 'community',
        security_review: 'pending',
        resource_requirements: { gpu: 'optional', memory: '8GB+' },
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: { manifest_sha256: computeManifestDigest({ name: 'Remote Worker Lease Agent Template', version: '0.2.0', capabilities: ['compute'] }), dependencies: [] },
      },
    ];

    for (const s of seeds) {
      this.save(s);
    }
  }

  list(filters?: { listing_type?: ListingType; status?: ListingStatus }): MarketplaceListing[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM marketplace_listings')
      .all() as Array<{ data_json: string }>;
    let items = rows.map((r) => JSON.parse(r.data_json) as MarketplaceListing);
    if (filters?.listing_type) {
      items = items.filter((x) => x.listing_type === filters.listing_type);
    }
    const status = filters?.status || ListingStatus.PUBLISHED;
    items = items.filter((x) => x.status === status);
    return items;
  }

  get(listingId: string): MarketplaceListing | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM marketplace_listings WHERE listing_id = ?')
      .get(listingId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as MarketplaceListing) : undefined;
  }

  publish(
    listing: Partial<MarketplaceListing> & { name: string; listing_type: ListingType; plugin_bundle?: MarketplacePluginBundle }
  ): MarketplaceListing {
    const lid = listing.listing_id || secureId('mkt');
    const version = listing.version || '0.1.0';
    const capabilities = listing.capabilities || [];
    const pluginBundle = listing.plugin_bundle || (listing.metadata?.plugin_bundle as MarketplacePluginBundle | undefined);

    let staticScan: { clean: boolean; findings: string[] } | null = null;
    let securityReview = listing.security_review || 'pending';
    let status = ListingStatus.PUBLISHED;

    if (pluginBundle?.runtime === 'isolated_js' && pluginBundle.code) {
      staticScan = validatePluginSource(pluginBundle.code);
      if (!staticScan.clean) {
        securityReview = 'rejected';
        status = ListingStatus.SUSPENDED;
      }
    }

    const record: MarketplaceListing = {
      listing_id: lid,
      listing_type: listing.listing_type,
      name: listing.name,
      version,
      description: listing.description || '',
      capabilities,
      license: listing.license || 'Apache-2.0',
      publisher: listing.publisher || 'community',
      security_review: securityReview,
      resource_requirements: listing.resource_requirements || {},
      documentation_url: listing.documentation_url || null,
      status,
      downloads: 0,
      rating: 0.0,
      created_at: new Date().toISOString(),
      metadata: {
        ...(listing.metadata || {}),
        ...(pluginBundle ? { plugin_bundle: pluginBundle } : {}),
        ...(staticScan ? { static_scan: staticScan } : {}),
        manifest_sha256: computeManifestDigest({ name: listing.name, version, capabilities }),
        dependencies: listing.metadata?.dependencies || [],
      },
    };
    this.save(record);
    return record;
  }

  reviewSecurity(listingId: string, decision: 'passed' | 'rejected' | 'pending', reviewerId: string): MarketplaceListing | null {
    const item = this.get(listingId);
    if (!item) return null;
    item.security_review = decision;
    if (decision === 'rejected') {
      item.status = ListingStatus.SUSPENDED;
    }
    item.metadata = { ...item.metadata, reviewed_by: reviewerId, reviewed_at: new Date().toISOString() };
    this.save(item);
    getAuditLog().record(reviewerId, 'MARKETPLACE_SECURITY_REVIEW', listingId, `Security review: ${decision}`);
    return item;
  }

  installListing(listingId: string, actorId: string = 'local-operator'): MarketplaceInstall {
    const item = this.get(listingId);
    if (!item) {
      throw new Error(`Listing not found: ${listingId}`);
    }
    // Never install/activate third-party marketplace bundles without passing security review!
    if (item.security_review !== 'passed') {
      throw new Error(
        `Security Policy Blocked Install: '${item.name}' has security_review='${item.security_review}'. Must pass review first.`
      );
    }

    const deps: string[] = Array.isArray(item.metadata?.dependencies) ? item.metadata.dependencies : [];
    for (const depId of deps) {
      const dep = this.get(depId);
      if (!dep) {
        throw new Error(`Missing dependency '${depId}' required by '${item.name}'`);
      }
    }

    const install: MarketplaceInstall = {
      listing_id: item.listing_id,
      installed_by: actorId,
      version: item.version,
      manifest_sha256: item.metadata?.manifest_sha256 || computeManifestDigest(item),
      installed_at: new Date().toISOString(),
    };
    getDb()
      .prepare('INSERT OR REPLACE INTO marketplace_installs (listing_id, data_json, installed_at) VALUES (?, ?, ?)')
      .run(item.listing_id, JSON.stringify(install), install.installed_at);

    item.downloads += 1;
    this.save(item);
    const reg = getNodeRegistry();
    const mktNodeId = `mkt-node-${item.listing_id}`;
    const mktNodeType =
      item.listing_type === ListingType.DOMAIN
        ? NodeType.DOMAIN
        : item.listing_type === ListingType.NODE
          ? NodeType.COMPUTE
          : item.listing_type === ListingType.TOOL
            ? NodeType.TOOL
            : NodeType.AI_AGENT;
    reg.ensureNode({
      node_id: mktNodeId,
      name: `${item.name} (Marketplace v${item.version})`,
      node_type: mktNodeType,
      owner_id: item.publisher,
      description: item.description,
      capabilities: item.capabilities,
      endpoints: { marketplace: `/v1/marketplace/${item.listing_id}` },
      metadata: { installed_by: actorId, manifest_sha256: install.manifest_sha256, listing_id: item.listing_id },
    });
    reg.connect('marketplace-hub-001', mktNodeId, 'installed_extension');
    reg.connect(mktNodeId, 'agent-planning-001', 'extends_capabilities');
    getAuditLog().record(actorId, 'MARKETPLACE_INSTALLED', listingId, `Installed v${item.version}`);
    return install;
  }

  uninstallListing(listingId: string, actorId: string = 'local-operator'): boolean {
    const res = getDb().prepare('DELETE FROM marketplace_installs WHERE listing_id = ?').run(listingId);
    if (res.changes > 0) {
      getNodeRegistry().remove(`mkt-node-${listingId}`, actorId);
      getAuditLog().record(actorId, 'MARKETPLACE_UNINSTALLED', listingId, 'Uninstalled listing');
      return true;
    }
    return false;
  }

  listInstalls(): MarketplaceInstall[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM marketplace_installs ORDER BY installed_at DESC')
      .all() as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as MarketplaceInstall);
  }

  async executeInstalledPlugin(
    listingId: string,
    input: Record<string, any> = {},
    opts?: { actorId?: string; tenantId?: string; args?: number[]; export_fn?: string }
  ): Promise<SandboxExecutionResult> {
    const item = this.get(listingId);
    if (!item) {
      throw new Error(`Listing not found: ${listingId}`);
    }
    if (item.security_review !== 'passed') {
      throw new Error(`Security Policy Blocked Execution: listing '${item.name}' has security_review='${item.security_review}'`);
    }
    const installed = getDb()
      .prepare('SELECT listing_id FROM marketplace_installs WHERE listing_id = ?')
      .get(listingId);
    if (!installed) {
      throw new Error(`Plugin '${item.name}' must be installed before sandboxed execution`);
    }

    const bundle = item.metadata?.plugin_bundle as MarketplacePluginBundle | undefined;
    if (!bundle || !bundle.runtime) {
      throw new Error(`Listing '${item.name}' has no executable plugin_bundle`);
    }

    const actorId = opts?.actorId || 'plugin-runner';
    const tenantId = opts?.tenantId || 'default';
    const sandbox = getPluginSandbox();

    const result =
      bundle.runtime === 'wasm'
        ? await sandbox.executeWasm({
            wasm_base64: bundle.wasm_base64 || '',
            export_fn: opts?.export_fn || bundle.export_fn || 'run',
            args: opts?.args || (Array.isArray(input.args) ? input.args.map(Number) : []),
            timeout_ms: bundle.timeout_ms || 1000,
            listing_id: listingId,
            tenant_id: tenantId,
            actor_id: actorId,
          })
        : await sandbox.executeIsolatedJs({
            code: bundle.code || '',
            input,
            timeout_ms: bundle.timeout_ms || 1000,
            max_memory_mb: bundle.max_memory_mb || 32,
            listing_id: listingId,
            tenant_id: tenantId,
            actor_id: actorId,
          });

    getAuditLog().record(
      actorId,
      'MARKETPLACE_PLUGIN_EXECUTED',
      listingId,
      `Executed ${bundle.runtime} plugin (${result.status}, ${result.duration_ms}ms)`,
      'public',
      tenantId
    );
    return result;
  }

  addReview(listingId: string, rating: number, comment: string, author: string = 'community-user'): MarketplaceReview {
    const item = this.get(listingId);
    if (!item) throw new Error(`Listing not found: ${listingId}`);

    const cleanRating = Math.min(5, Math.max(1, Math.round(rating * 10) / 10));
    const rev: MarketplaceReview = {
      review_id: secureId('rev'),
      listing_id: listingId,
      author,
      rating: cleanRating,
      comment,
      created_at: new Date().toISOString(),
    };
    getDb()
      .prepare('INSERT INTO marketplace_reviews (review_id, listing_id, data_json, created_at) VALUES (?, ?, ?, ?)')
      .run(rev.review_id, listingId, JSON.stringify(rev), rev.created_at);

    const allReviews = this.listReviews(listingId);
    const avg = allReviews.reduce((s, r) => s + r.rating, 0) / allReviews.length;
    item.rating = Math.round(avg * 100) / 100;
    this.save(item);
    return rev;
  }

  listReviews(listingId: string): MarketplaceReview[] {
    const rows = getDb()
      .prepare('SELECT data_json FROM marketplace_reviews WHERE listing_id = ? ORDER BY created_at DESC')
      .all(listingId) as Array<{ data_json: string }>;
    return rows.map((r) => JSON.parse(r.data_json) as MarketplaceReview);
  }

  search(query: string): MarketplaceListing[] {
    const q = query.toLowerCase();
    return this.list().filter(
      (x) =>
        x.name.toLowerCase().includes(q) ||
        x.description.toLowerCase().includes(q) ||
        x.capabilities.some((c) => c.toLowerCase().includes(q))
    );
  }
}

let marketplaceInstance: MarketplaceCatalog | null = null;

export function getMarketplace(): MarketplaceCatalog {
  if (!marketplaceInstance) {
    marketplaceInstance = new MarketplaceCatalog();
  }
  return marketplaceInstance;
}

export function resetMarketplaceForTests(): void {
  marketplaceInstance = null;
}
