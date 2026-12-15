import crypto from 'crypto';
import { MarketplaceListing, ListingType, ListingStatus, NodeType } from './types.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { marketplaceRepository } from './repositories.js';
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

export interface MarketplacePublisherKey {
  pub_key_id: string;
  publisher_id: string;
  tenant_id: string;
  algorithm: 'Ed25519';
  public_key_pem: string;
  fingerprint_sha256: string;
  status: 'active' | 'revoked';
  created_at: string;
  revoked_at: string | null;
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
  signature_status?: string;
  installed_at: string;
}

function computeBundleDigest(bundle?: MarketplacePluginBundle): string | null {
  if (!bundle) return null;
  const material = JSON.stringify({
    runtime: bundle.runtime,
    wasm_base64: bundle.wasm_base64 || null,
    code: bundle.code || null,
    export_fn: bundle.export_fn || null,
  });
  return crypto.createHash('sha256').update(material).digest('hex');
}

export function canonicalMarketplaceManifestPayload(listing: {
  name: string;
  version: string;
  publisher?: string;
  capabilities: string[];
  plugin_bundle?: MarketplacePluginBundle;
}): string {
  return JSON.stringify({
    name: listing.name,
    version: listing.version,
    publisher: listing.publisher || 'community',
    capabilities: [...listing.capabilities].sort(),
    bundle_sha256: computeBundleDigest(listing.plugin_bundle),
  });
}

function computeManifestDigest(listing: {
  name: string;
  version: string;
  publisher?: string;
  capabilities: string[];
  plugin_bundle?: MarketplacePluginBundle;
}): string {
  return crypto
    .createHash('sha256')
    .update(canonicalMarketplaceManifestPayload(listing))
    .digest('hex')
    .slice(0, 16);
}

export function signMarketplaceManifest(
  listing: {
    name: string;
    version: string;
    publisher?: string;
    capabilities: string[];
    plugin_bundle?: MarketplacePluginBundle;
  },
  privateKeyPem: string
): string {
  const payload = canonicalMarketplaceManifestPayload(listing);
  return crypto.sign(null, Buffer.from(payload, 'utf8'), privateKeyPem).toString('base64');
}

function satisfiesSimpleSemver(version: string, constraint?: string): boolean {
  if (!constraint) return true;
  const cleanV = version.replace(/^v/i, '').split('-')[0].split('.').map(Number);
  const c = constraint.trim();
  const opMatch = c.match(/^(\^|~|>=|=)?v?(\d+)\.(\d+)\.(\d+)$/);
  if (!opMatch || cleanV.length < 3 || cleanV.some(Number.isNaN)) return version === c;
  const [, op, majS, minS, patS] = opMatch;
  const req = [Number(majS), Number(minS), Number(patS)];
  const cmp =
    cleanV[0] !== req[0] ? cleanV[0] - req[0] : cleanV[1] !== req[1] ? cleanV[1] - req[1] : cleanV[2] - req[2];
  if (op === '^') return cleanV[0] === req[0] && cmp >= 0;
  if (op === '~') return cleanV[0] === req[0] && cleanV[1] === req[1] && cmp >= 0;
  if (op === '>=') return cmp >= 0;
  return cmp === 0;
}

export class MarketplaceCatalog {
  private pendingPgWrites: Promise<void>[] = [];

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
    if (isPostgresActive()) {
      const p = getPostgresAdapter().upsertMarketplaceListing(item).catch(() => {});
      this.pendingPgWrites.push(p);
      void p.finally(() => {
        this.pendingPgWrites = this.pendingPgWrites.filter((x) => x !== p);
      });
    }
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

  async listAsync(filters?: { listing_type?: ListingType; status?: ListingStatus }): Promise<MarketplaceListing[]> {
    if (this.pendingPgWrites.length > 0) {
      await Promise.all(this.pendingPgWrites);
    }
    let items = await marketplaceRepository.listAsync();
    if (filters?.listing_type) {
      items = items.filter((x) => x.listing_type === filters.listing_type);
    }
    const status = filters?.status || ListingStatus.PUBLISHED;
    return items.filter((x) => x.status === status);
  }

  registerPublisherKey(params: {
    publisher_id: string;
    public_key_pem?: string;
    tenant_id?: string;
    actor_id?: string;
  }): { key: MarketplacePublisherKey; private_key_pem: string | null } {
    let publicKeyPem = params.public_key_pem?.trim() || '';
    let privateKeyPem: string | null = null;
    if (!publicKeyPem) {
      const pair = crypto.generateKeyPairSync('ed25519', {
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      publicKeyPem = pair.publicKey;
      privateKeyPem = pair.privateKey;
    } else {
      const keyObj = crypto.createPublicKey(publicKeyPem);
      if (keyObj.asymmetricKeyType !== 'ed25519') {
        throw new Error('Publisher key must use Ed25519 algorithm');
      }
    }
    const fingerprint = crypto.createHash('sha256').update(publicKeyPem).digest('hex').slice(0, 32);
    const key: MarketplacePublisherKey = {
      pub_key_id: secureId('mpk'),
      publisher_id: params.publisher_id,
      tenant_id: params.tenant_id || 'default',
      algorithm: 'Ed25519',
      public_key_pem: publicKeyPem,
      fingerprint_sha256: fingerprint,
      status: 'active',
      created_at: new Date().toISOString(),
      revoked_at: null,
    };
    getDb()
      .prepare(
        `INSERT INTO marketplace_publisher_keys
          (pub_key_id, publisher_id, tenant_id, algorithm, public_key_pem, fingerprint_sha256, status, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        key.pub_key_id,
        key.publisher_id,
        key.tenant_id,
        key.algorithm,
        key.public_key_pem,
        key.fingerprint_sha256,
        key.status,
        key.created_at,
        key.revoked_at
      );
    if (isPostgresActive()) {
      getPostgresAdapter().upsertMarketplacePublisherKey(key).catch(() => {});
    }
    getAuditLog().record(
      params.actor_id || params.publisher_id,
      'MARKETPLACE_PUBLISHER_KEY_REGISTERED',
      key.pub_key_id,
      `Registered Ed25519 publisher key for ${key.publisher_id}`,
      'public',
      key.tenant_id
    );
    return { key, private_key_pem: privateKeyPem };
  }

  listPublisherKeys(publisherId?: string): MarketplacePublisherKey[] {
    const rows = publisherId
      ? (getDb()
          .prepare('SELECT * FROM marketplace_publisher_keys WHERE publisher_id = ? ORDER BY created_at DESC')
          .all(publisherId) as any[])
      : (getDb().prepare('SELECT * FROM marketplace_publisher_keys ORDER BY created_at DESC').all() as any[]);
    return rows.map((r) => ({
      pub_key_id: r.pub_key_id,
      publisher_id: r.publisher_id,
      tenant_id: r.tenant_id,
      algorithm: 'Ed25519',
      public_key_pem: r.public_key_pem,
      fingerprint_sha256: r.fingerprint_sha256,
      status: r.status,
      created_at: r.created_at,
      revoked_at: r.revoked_at || null,
    }));
  }

  revokePublisherKey(pubKeyId: string, actorId: string = 'admin'): MarketplacePublisherKey | null {
    const row = getDb()
      .prepare('SELECT * FROM marketplace_publisher_keys WHERE pub_key_id = ?')
      .get(pubKeyId) as any;
    if (!row) return null;
    const revokedAt = new Date().toISOString();
    getDb()
      .prepare("UPDATE marketplace_publisher_keys SET status = 'revoked', revoked_at = ? WHERE pub_key_id = ?")
      .run(revokedAt, pubKeyId);
    const updated: MarketplacePublisherKey = {
      pub_key_id: row.pub_key_id,
      publisher_id: row.publisher_id,
      tenant_id: row.tenant_id,
      algorithm: 'Ed25519',
      public_key_pem: row.public_key_pem,
      fingerprint_sha256: row.fingerprint_sha256,
      status: 'revoked',
      created_at: row.created_at,
      revoked_at: revokedAt,
    };
    if (isPostgresActive()) {
      getPostgresAdapter().upsertMarketplacePublisherKey(updated).catch(() => {});
    }
    getAuditLog().record(actorId, 'MARKETPLACE_PUBLISHER_KEY_REVOKED', pubKeyId, `Revoked publisher key ${pubKeyId}`);
    return updated;
  }

  verifyListingSignature(item: MarketplaceListing): {
    signature_status: 'unsigned' | 'valid' | 'invalid' | 'revoked';
    pub_key_id?: string | null;
    reason?: string;
  } {
    const sig = item.metadata?.publisher_signature as string | undefined;
    const pubKeyId = item.metadata?.publisher_key_id as string | undefined;
    if (!sig || !pubKeyId) {
      return { signature_status: 'unsigned', pub_key_id: null };
    }
    const keyRow = getDb()
      .prepare('SELECT * FROM marketplace_publisher_keys WHERE pub_key_id = ?')
      .get(pubKeyId) as any;
    if (!keyRow) {
      return { signature_status: 'invalid', pub_key_id: pubKeyId, reason: 'Publisher key not found' };
    }
    if (keyRow.status === 'revoked') {
      return { signature_status: 'revoked', pub_key_id: pubKeyId, reason: 'Publisher key has been revoked' };
    }
    if (keyRow.publisher_id !== item.publisher) {
      return { signature_status: 'invalid', pub_key_id: pubKeyId, reason: 'Publisher key owner mismatch' };
    }
    const payload = canonicalMarketplaceManifestPayload({
      name: item.name,
      version: item.version,
      publisher: item.publisher,
      capabilities: item.capabilities || [],
      plugin_bundle: item.metadata?.plugin_bundle as MarketplacePluginBundle | undefined,
    });
    try {
      const ok = crypto.verify(null, Buffer.from(payload, 'utf8'), keyRow.public_key_pem, Buffer.from(sig, 'base64'));
      return ok
        ? { signature_status: 'valid', pub_key_id: pubKeyId }
        : { signature_status: 'invalid', pub_key_id: pubKeyId, reason: 'Ed25519 signature verification failed' };
    } catch {
      return { signature_status: 'invalid', pub_key_id: pubKeyId, reason: 'Malformed signature encoding' };
    }
  }

  get(listingId: string): MarketplaceListing | undefined {
    const row = getDb()
      .prepare('SELECT data_json FROM marketplace_listings WHERE listing_id = ?')
      .get(listingId) as { data_json: string } | undefined;
    return row ? (JSON.parse(row.data_json) as MarketplaceListing) : undefined;
  }

  publish(
    listing: Partial<MarketplaceListing> & {
      name: string;
      listing_type: ListingType;
      plugin_bundle?: MarketplacePluginBundle;
      publisher_key_id?: string;
      publisher_signature?: string;
    }
  ): MarketplaceListing {
    const lid = listing.listing_id || secureId('mkt');
    const version = listing.version || '0.1.0';
    const capabilities = listing.capabilities || [];
    const publisher = listing.publisher || 'community';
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

    const tempRecord: MarketplaceListing = {
      listing_id: lid,
      listing_type: listing.listing_type,
      name: listing.name,
      version,
      description: listing.description || '',
      capabilities,
      license: listing.license || 'Apache-2.0',
      publisher,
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
        ...(listing.publisher_key_id ? { publisher_key_id: listing.publisher_key_id } : {}),
        ...(listing.publisher_signature ? { publisher_signature: listing.publisher_signature } : {}),
        manifest_sha256: computeManifestDigest({ name: listing.name, version, publisher, capabilities, plugin_bundle: pluginBundle }),
        bundle_sha256: computeBundleDigest(pluginBundle),
        dependencies: listing.metadata?.dependencies || [],
      },
    };

    const sigCheck = this.verifyListingSignature(tempRecord);
    tempRecord.metadata = {
      ...tempRecord.metadata,
      signature_status: sigCheck.signature_status,
      ...(sigCheck.reason ? { signature_reason: sigCheck.reason } : {}),
    };
    if (sigCheck.signature_status === 'invalid' || sigCheck.signature_status === 'revoked') {
      tempRecord.security_review = 'rejected';
      tempRecord.status = ListingStatus.SUSPENDED;
    }

    this.save(tempRecord);
    return tempRecord;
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

    const sigCheck = this.verifyListingSignature(item);
    if (sigCheck.signature_status === 'invalid' || sigCheck.signature_status === 'revoked') {
      throw new Error(
        `Supply Chain Policy Blocked Install: '${item.name}' signature_status='${sigCheck.signature_status}' (${sigCheck.reason || 'untrusted'}).`
      );
    }
    if (process.env.REQUIRE_SIGNED_PLUGINS === 'true' && sigCheck.signature_status !== 'valid') {
      throw new Error(
        `Supply Chain Policy Blocked Install: REQUIRE_SIGNED_PLUGINS=true requires valid Ed25519 publisher signature for '${item.name}'.`
      );
    }

    const deps: string[] = Array.isArray(item.metadata?.dependencies) ? item.metadata.dependencies : [];
    for (const depSpec of deps) {
      const [depId, semverReq] = String(depSpec).split('@');
      const dep = this.get(depId);
      if (!dep) {
        throw new Error(`Missing dependency '${depId}' required by '${item.name}'`);
      }
      if (semverReq && !satisfiesSimpleSemver(dep.version, semverReq)) {
        throw new Error(`Incompatible dependency '${depId}@${dep.version}'; requires '${semverReq}'`);
      }
    }

    const install: MarketplaceInstall = {
      listing_id: item.listing_id,
      installed_by: actorId,
      version: item.version,
      manifest_sha256: item.metadata?.manifest_sha256 || computeManifestDigest(item),
      signature_status: sigCheck.signature_status,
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

    const sigCheck = this.verifyListingSignature(item);
    if (sigCheck.signature_status === 'invalid' || sigCheck.signature_status === 'revoked') {
      throw new Error(`Supply Chain Policy Blocked Execution: '${item.name}' signature_status='${sigCheck.signature_status}'`);
    }
    if (process.env.REQUIRE_SIGNED_PLUGINS === 'true' && sigCheck.signature_status !== 'valid') {
      throw new Error(`Supply Chain Policy Blocked Execution: REQUIRE_SIGNED_PLUGINS=true requires valid Ed25519 signature`);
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
