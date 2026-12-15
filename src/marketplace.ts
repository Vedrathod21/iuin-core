import { MarketplaceListing, ListingType, ListingStatus } from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 10)}`;
}

export class MarketplaceCatalog {
  private listings = new Map<string, MarketplaceListing>();

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const seeds: MarketplaceListing[] = [
      {
        listing_id: 'mkt-agent-research-001',
        listing_type: ListingType.AGENT,
        name: 'Research Agent',
        version: '0.2.0',
        description: 'Structured research findings, risks and recommendations',
        capabilities: ['research_agent', 'scientific_research'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        documentation_url: '/docs#agents',
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: {},
      },
      {
        listing_id: 'mkt-agent-planning-001',
        listing_type: ListingType.AGENT,
        name: 'Planning Agent',
        version: '0.2.0',
        description: 'Rule-based task decomposition into capability-routed subtasks',
        capabilities: ['planning_agent', 'logical_analysis'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: {},
      },
      {
        listing_id: 'mkt-domain-interior-001',
        listing_type: ListingType.DOMAIN,
        name: 'Interior Design Domain',
        version: '0.2.0',
        description: 'Space planning, materials, lighting under Cloud Dynasty language',
        capabilities: ['interior_design', 'space_planning'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: {},
      },
      {
        listing_id: 'mkt-domain-cafe-001',
        listing_type: ListingType.DOMAIN,
        name: 'Cafe Design Domain',
        version: '0.2.0',
        description: 'Cafe concept, kitchen layout and hospitality flow',
        capabilities: ['cafe_design', 'kitchen_layout'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: {},
      },
      {
        listing_id: 'mkt-domain-logic-001',
        listing_type: ListingType.DOMAIN,
        name: 'Logic Design Domain',
        version: '0.2.0',
        description: 'Digital logic architecture and verification guidance',
        capabilities: ['logic_design', 'digital_systems'],
        license: 'Apache-2.0',
        publisher: 'iuin-core',
        security_review: 'passed',
        resource_requirements: {},
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: {},
      },
      {
        listing_id: 'mkt-node-gpu-worker',
        listing_type: ListingType.NODE,
        name: 'GPU Worker Node Template',
        version: '0.1.0',
        description: 'Template for contributing GPU compute to IUIN (Phase 6 simulation)',
        capabilities: ['compute'],
        license: 'Apache-2.0',
        publisher: 'community',
        security_review: 'pending',
        resource_requirements: { gpu: 'recommended', memory: '16GB+' },
        status: ListingStatus.PUBLISHED,
        downloads: 0,
        rating: 0.0,
        created_at: now,
        metadata: {},
      },
    ];

    for (const s of seeds) {
      this.listings.set(s.listing_id, s);
    }
  }

  list(filters?: { listing_type?: ListingType; status?: ListingStatus }): MarketplaceListing[] {
    let items = Array.from(this.listings.values());
    if (filters?.listing_type) {
      items = items.filter((x) => x.listing_type === filters.listing_type);
    }
    const status = filters?.status || ListingStatus.PUBLISHED;
    items = items.filter((x) => x.status === status);
    return items;
  }

  get(listingId: string): MarketplaceListing | undefined {
    return this.listings.get(listingId);
  }

  publish(listing: Partial<MarketplaceListing> & { name: string; listing_type: ListingType }): MarketplaceListing {
    const lid = listing.listing_id || generateId('mkt');
    const record: MarketplaceListing = {
      listing_id: lid,
      listing_type: listing.listing_type,
      name: listing.name,
      version: listing.version || '0.1.0',
      description: listing.description || '',
      capabilities: listing.capabilities || [],
      license: listing.license || 'Apache-2.0',
      publisher: listing.publisher || 'community',
      security_review: listing.security_review || 'pending',
      resource_requirements: listing.resource_requirements || {},
      documentation_url: listing.documentation_url || null,
      status: ListingStatus.PUBLISHED,
      downloads: 0,
      rating: 0.0,
      created_at: new Date().toISOString(),
      metadata: listing.metadata || {},
    };
    this.listings.set(lid, record);
    return record;
  }

  search(query: string): MarketplaceListing[] {
    const q = query.toLowerCase();
    return Array.from(this.listings.values()).filter(
      (x) =>
        x.status === ListingStatus.PUBLISHED &&
        (x.name.toLowerCase().includes(q) ||
          x.description.toLowerCase().includes(q) ||
          x.capabilities.some((c) => c.toLowerCase().includes(q)))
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
