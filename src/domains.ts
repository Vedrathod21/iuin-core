import { DomainResult, NodeType, NodeStatus } from './types.js';
import { getNodeRegistry, getAuditLog, DEPARTMENT_ID_BY_NAME, UNIVERSAL_DOMAIN_NODE_TEMPLATE } from './registry.js';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { domainRepository } from './repositories.js';
import { secureId } from './security.js';

export interface DomainNode {
  domain_id: string;
  key: string;
  name: string;
  team_tier: 'specialized_team' | 'universal_network';
  department: string;
  specializations: string[];
  capabilities: string[];
  keywords: string[];
  related_domains?: string[];
  template_modules?: string[];
  requires_human_oversight?: boolean;
  execute(task: Record<string, any>): Promise<DomainResult>;
}

const HIGH_IMPACT_DOMAINS = new Set([
  'medical_research',
  'biotechnology',
  'civil_engineering',
  'electrical_engineering',
  'space_aerospace',
  'robotics_automation',
]);

export class InteriorDesignDomain implements DomainNode {
  domain_id = 'domain-interior-001';
  key = 'interior_design';
  name = 'Advanced Master Interior Design Team';
  team_tier: 'specialized_team' = 'specialized_team';
  department = 'Concept & Creative Design Department';
  specializations = [
    'interior_architecture',
    'interior_design',
    'space_planning',
    '3d_visualization',
    'furniture_design',
    'lighting_design',
    'color_and_material_consultation',
    'kitchen_and_bathroom_design',
    'residential_interior_design',
    'commercial_interior_design',
    'hospitality_interior_design',
    'acoustic_design',
    'hvac_coordination',
    'smart_home_integration',
    'cad_and_autocad',
    'revit_and_bim',
    'sketchup_and_3ds_max',
    'interior_project_management',
  ];
  capabilities = ['interior_design', 'space_planning', 'lighting_design'];
  keywords = ['interior', 'furniture', 'lighting', 'space plan', 'material', 'acoustic', 'room', 'bim', 'revit'];
  related_domains = ['cafe_design', 'electrical_engineering', 'civil_engineering'];
  template_modules = UNIVERSAL_DOMAIN_NODE_TEMPLATE;
  requires_human_oversight = false;

  async execute(task: Record<string, any>): Promise<DomainResult> {
    const title = task.title || '';
    const question = task.question || task.description || '';
    const context = task.context || '';

    const output = {
      domain: 'interior_design',
      team: this.name,
      department: this.department,
      space_planning: {
        approach: 'Zoning by activity + circulation clarity',
        primary_zones: ['entry', 'work/focus', 'social', 'service'],
        circulation: 'Clear axial paths, minimal dead ends',
      },
      materials: {
        palette: ['Matte mineral stone', 'Brushed anodized aluminum', 'Natural acoustic timber'],
        principle: 'Low-VOC, tactile contrast, zero visual clutter',
      },
      lighting: {
        layers: ['ambient', 'task', 'accent'],
        recommendation: 'Warm-neutral task illumination (3000K-3500K) paired with indirect architectural washes',
      },
    };

    const cross: Array<{ target_domain: string; reason: string }> = [];
    const combined = (question + ' ' + context + ' ' + title).toLowerCase();
    if (combined.includes('cafe') || combined.includes('hospitality')) {
      cross.push({
        target_domain: 'cafe_design',
        reason: 'Hospitality space requires cafe operations and kitchen workflow coordination',
      });
    }
    if (combined.includes('electrical') || combined.includes('power') || combined.includes('lighting')) {
      cross.push({
        target_domain: 'electrical_engineering',
        reason: 'Power distribution and dimming circuit coordination required',
      });
    }

    return {
      domain_id: this.domain_id,
      domain_name: this.name,
      status: 'completed',
      output,
      recommendations: [
        'Prioritize acoustic isolation in focus zones and verify ADA clearances.',
        'Coordinate lighting control scenes with electrical load calculations.',
      ],
      cross_domain_requests: cross,
      notes: [
        'Conceptual spatial specification — licensed interior architect review required before construction.',
      ],
    };
  }
}

export class CafeDesignDomain implements DomainNode {
  domain_id = 'domain-cafe-001';
  key = 'cafe_design';
  name = 'Advanced Master Cafe Design Team';
  team_tier: 'specialized_team' = 'specialized_team';
  department = 'Concept & Creative Design Department';
  specializations = [
    'cafe_concept_design',
    'hospitality_architecture',
    'cafe_interior_design',
    'commercial_space_planning',
    'cafe_furniture_design',
    'lighting_design',
    'branding_and_identity',
    'graphic_design',
    'menu_design',
    'kitchen_layout',
    'commercial_kitchen_equipment',
    'food_service_consulting',
    'hvac_and_ventilation',
    'plumbing_and_electrical_design',
    'acoustic_design',
    '3d_visualization',
    'customer_experience_design',
    'cafe_operations',
    'cost_and_procurement',
    'cafe_project_management',
  ];
  capabilities = ['cafe_design', 'kitchen_layout', 'hospitality_planning'];
  keywords = ['cafe', 'coffee', 'kitchen', 'hospitality', 'menu', 'barista', 'espresso', 'procurement'];
  related_domains = ['interior_design', 'mechanical_engineering', 'business_economics'];
  template_modules = UNIVERSAL_DOMAIN_NODE_TEMPLATE;
  requires_human_oversight = false;

  async execute(_task: Record<string, any>): Promise<DomainResult> {
    const output = {
      domain: 'cafe_design',
      team: this.name,
      department: this.department,
      customer_journey: ['Arrival / threshold', 'Order / queue', 'Dwell / focus', 'Takeaway exit'],
      kitchen_layout: {
        zones: ['prep', 'brew/bar', 'pass', 'wash', 'cold_storage'],
        principle: 'Short ergonomic travel paths with strict clean/dirty separation',
      },
      operations_notes: [
        'Queue path must remain clear of primary seating circulation',
        'Dedicated service pass prevents guest/staff bottlenecks',
      ],
    };

    const cross = [
      { target_domain: 'interior_design', reason: 'Spatial zoning, acoustics, and material finishes' },
      { target_domain: 'mechanical_engineering', reason: 'Commercial kitchen exhaust hood and HVAC airflow balance' },
    ];

    return {
      domain_id: this.domain_id,
      domain_name: this.name,
      status: 'completed',
      output,
      recommendations: [
        'Separate guest and service circulation early in floorplan design.',
        'Coordinate kitchen extract ventilation and grease traps prior to ceiling framing.',
      ],
      cross_domain_requests: cross,
      notes: ['Hospitality layout prototype — local health department and MEP engineering sign-off required.'],
    };
  }
}

export class LogicDesignDomain implements DomainNode {
  domain_id = 'domain-logic-001';
  key = 'logic_design';
  name = 'Advanced Master Logic Design Team';
  team_tier: 'specialized_team' = 'specialized_team';
  department = 'Technical Engineering Department';
  specializations = [
    'logic_design_engineering',
    'digital_electronics',
    'digital_systems_architecture',
    'boolean_algebra',
    'combinational_logic',
    'sequential_logic',
    'vlsi_design',
    'rtl_design',
    'fpga_design',
    'asic_design',
    'microarchitecture',
    'computer_architecture',
    'verification_and_validation',
    'formal_verification',
    'hardware_simulation',
    'embedded_systems',
    'pcb_design',
    'hardware_testing',
    'electronics_research',
  ];
  capabilities = ['logic_design', 'digital_systems', 'rtl_analysis'];
  keywords = ['logic', 'rtl', 'fpga', 'verilog', 'vhdl', 'digital', 'combinational', 'sequential', 'asic', 'vlsi'];
  related_domains = ['electronics_engineering', 'software_engineering', 'physics_mathematics'];
  template_modules = UNIVERSAL_DOMAIN_NODE_TEMPLATE;
  requires_human_oversight = false;

  async execute(task: Record<string, any>): Promise<DomainResult> {
    const question = (task.question || task.description || '').toLowerCase();

    const output = {
      domain: 'logic_design',
      team: this.name,
      department: this.department,
      recommended_flow: [
        'Specify requirements and interface timing',
        'Partition combinational vs sequential blocks',
        'Author RTL with synchronous reset discipline',
        'Run property assertions and constrained-random simulation',
        'Synthesize and verify static timing closure',
      ],
      design_principles: [
        'Single clock domain where practical; explicit CDC synchronizers otherwise',
        'Registered module boundary outputs to prevent combinational timing loops',
      ],
    };

    const cross: Array<{ target_domain: string; reason: string }> = [];
    if (['pcb', 'board', 'hardware', 'fpga', 'signal'].some((k) => question.includes(k))) {
      cross.push({ target_domain: 'electronics_engineering', reason: 'Board-level signal integrity and power rails' });
    }
    if (question.includes('ai') || question.includes('accelerator') || question.includes('driver')) {
      cross.push({ target_domain: 'software_engineering', reason: 'Kernel driver and runtime co-design' });
    }

    return {
      domain_id: this.domain_id,
      domain_name: this.name,
      status: 'completed',
      output,
      recommendations: [
        'Keep module interfaces narrow and explicitly versioned.',
        'Treat formal verification and testbench coverage as first-class deliverables.',
      ],
      cross_domain_requests: cross,
      notes: ['Architectural logic guidance — requires RTL simulation and formal sign-off before tape-out or bitstream release.'],
    };
  }
}

class UniversalNetworkDomain implements DomainNode {
  domain_id: string;
  key: string;
  name: string;
  team_tier: 'universal_network' = 'universal_network';
  department: string;
  specializations: string[];
  capabilities: string[];
  keywords: string[];
  requires_human_oversight: boolean;
  related_domains: string[];
  template_modules: string[] = UNIVERSAL_DOMAIN_NODE_TEMPLATE;

  constructor(cfg: {
    id: string;
    key: string;
    name: string;
    department: string;
    specializations: string[];
    keywords: string[];
    relatedDomains?: string[];
    requires_human_oversight?: boolean;
  }) {
    this.domain_id = cfg.id;
    this.key = cfg.key;
    this.name = cfg.name;
    this.department = cfg.department;
    this.specializations = cfg.specializations;
    this.capabilities = [cfg.key, ...cfg.specializations.slice(0, 2)];
    this.keywords = cfg.keywords;
    this.related_domains = cfg.relatedDomains || [];
    this.requires_human_oversight =
      cfg.requires_human_oversight ?? HIGH_IMPACT_DOMAINS.has(cfg.key);
  }

  async execute(task: Record<string, any>): Promise<DomainResult> {
    const title = task.title || 'Research Task';
    const question = task.question || task.description || '';

    return {
      domain_id: this.domain_id,
      domain_name: this.name,
      status: 'completed',
      output: {
        domain: this.key,
        department: this.department,
        task_focus: title,
        analytical_scope: this.specializations,
        requires_human_oversight: this.requires_human_oversight,
        methodology: `Cross-disciplinary evaluation across ${this.specializations.join(', ')}`,
        evidence_requirement: this.requires_human_oversight
          ? 'MANDATORY licensed human domain expert review required prior to any real-world action'
          : 'Peer-reviewed or experimental validation required before deployment',
      },
      recommendations: [
        `Apply ${this.name} safety tolerances and quantitative boundary checks to: ${question.slice(0, 90)}`,
        'Route empirical assumptions through Verification Node and Human Expert review.',
      ],
      cross_domain_requests: this.related_domains.map((target) => ({
        target_domain: target,
        reason: `Interdisciplinary dependency from ${this.name}`,
      })),
      notes: [
        this.requires_human_oversight
          ? `High-impact domain (${this.name}) — human oversight gate enforced.`
          : `Conceptual domain synthesis by ${this.name} (${this.department}).`,
      ],
    };
  }
}

const UNIVERSAL_DOMAIN_CONFIGS = [
  {
    id: 'domain-mech-001',
    key: 'mechanical_engineering',
    name: 'Mechanical Engineering',
    department: 'Technical Engineering Department',
    specializations: ['thermodynamics', 'structural_mechanics', 'hvac_airflow', 'cad_modeling'],
    keywords: ['mechanical', 'thermal', 'hvac', 'airflow', 'stress', 'torque', 'ventilation'],
    relatedDomains: ['physics_mathematics', 'chemistry_materials'],
  },
  {
    id: 'domain-civil-001',
    key: 'civil_engineering',
    name: 'Civil Engineering',
    department: 'Technical Engineering Department',
    specializations: ['structural_loads', 'geotechnical', 'urban_infrastructure', 'ada_compliance'],
    keywords: ['civil', 'structural', 'concrete', 'foundation', 'bridge', 'building', 'zoning', 'ada'],
    relatedDomains: ['environmental_science', 'interior_design'],
  },
  {
    id: 'domain-elec-001',
    key: 'electrical_engineering',
    name: 'Electrical Engineering',
    department: 'Technical Engineering Department',
    specializations: ['power_distribution', 'grid_integration', 'load_balancing', 'high_voltage'],
    keywords: ['electrical', 'power', 'grid', 'voltage', 'transformer', 'circuit'],
    relatedDomains: ['renewable_energy', 'electronics_engineering'],
  },
  {
    id: 'domain-ectr-001',
    key: 'electronics_engineering',
    name: 'Electronics Engineering',
    department: 'Technical Engineering Department',
    specializations: ['pcb_design', 'embedded_systems', 'signal_integrity', 'sensors'],
    keywords: ['electronics', 'pcb', 'sensor', 'microcontroller', 'embedded', 'hardware'],
    relatedDomains: ['logic_design', 'robotics_automation'],
  },
  {
    id: 'domain-soft-001',
    key: 'software_engineering',
    name: 'Software Engineering',
    department: 'Technical Engineering Department',
    specializations: ['distributed_systems', 'api_architecture', 'security_hardening', 'testing'],
    keywords: ['software', 'api', 'distributed', 'consensus', 'protocol', 'microservice', 'code'],
    relatedDomains: ['scientific_research'],
  },
  {
    id: 'domain-robo-001',
    key: 'robotics_automation',
    name: 'Robotics & Automation',
    department: 'Technical Engineering Department',
    specializations: ['kinematics', 'control_loops', 'autonomous_navigation', 'actuators'],
    keywords: ['robot', 'robotics', 'automation', 'actuator', 'autonomous', 'control'],
    relatedDomains: ['electronics_engineering', 'software_engineering'],
  },
  {
    id: 'domain-med-001',
    key: 'medical_research',
    name: 'Medical Research',
    department: 'Research & Innovation Department',
    specializations: ['clinical_trials', 'epidemiology', 'diagnostics', 'patient_safety'],
    keywords: ['medical', 'clinical', 'patient', 'disease', 'therapy', 'diagnostic', 'health'],
    relatedDomains: ['biotechnology', 'chemistry_materials'],
  },
  {
    id: 'domain-bio-001',
    key: 'biotechnology',
    name: 'Biotechnology',
    department: 'Research & Innovation Department',
    specializations: ['genomics', 'synthetic_biology', 'bioprocessing', 'bioinformatics'],
    keywords: ['biotech', 'biotechnology', 'gene', 'protein', 'cell', 'enzyme', 'genome'],
    relatedDomains: ['medical_research', 'agriculture_food'],
  },
  {
    id: 'domain-phys-001',
    key: 'physics_mathematics',
    name: 'Physics & Mathematics',
    department: 'Research & Innovation Department',
    specializations: ['applied_math', 'optimization', 'quantum_mechanics', 'simulation'],
    keywords: ['physics', 'math', 'mathematics', 'quantum', 'equation', 'optimization', 'entropy'],
    relatedDomains: ['scientific_research'],
  },
  {
    id: 'domain-chem-001',
    key: 'chemistry_materials',
    name: 'Chemistry & Materials Science',
    department: 'Research & Innovation Department',
    specializations: ['polymers', 'composites', 'low_voc_materials', 'electrochemistry'],
    keywords: ['chemistry', 'material', 'materials', 'polymer', 'voc', 'alloy', 'battery', 'catalyst'],
    relatedDomains: ['environmental_science', 'renewable_energy'],
  },
  {
    id: 'domain-space-001',
    key: 'space_aerospace',
    name: 'Space & Aerospace',
    department: 'Technical Engineering Department',
    specializations: ['orbital_mechanics', 'propulsion', 'avionics', 'thermal_shielding'],
    keywords: ['space', 'aerospace', 'orbital', 'satellite', 'propulsion', 'rocket', 'avionics'],
    relatedDomains: ['physics_mathematics', 'mechanical_engineering'],
  },
  {
    id: 'domain-energy-001',
    key: 'renewable_energy',
    name: 'Renewable Energy',
    department: 'Research & Innovation Department',
    specializations: ['solar_pv', 'wind_turbines', 'energy_storage', 'microgrids'],
    keywords: ['renewable', 'solar', 'wind', 'energy', 'storage', 'sustainable', 'carbon', 'eco'],
    relatedDomains: ['electrical_engineering', 'environmental_science'],
  },
  {
    id: 'domain-agri-001',
    key: 'agriculture_food',
    name: 'Agriculture & Food Technology',
    department: 'Production & Project Management Department',
    specializations: ['precision_agriculture', 'food_safety', 'supply_chain', 'soil_health'],
    keywords: ['agriculture', 'food', 'crop', 'soil', 'nutrition', 'farm'],
    relatedDomains: ['biotechnology', 'environmental_science'],
  },
  {
    id: 'domain-env-001',
    key: 'environmental_science',
    name: 'Environmental Science',
    department: 'Testing, Safety & Quality Department',
    specializations: ['climate_modeling', 'emissions_accounting', 'water_quality', 'sustainability'],
    keywords: ['environment', 'environmental', 'climate', 'emission', 'water', 'sustainable', 'eco'],
    relatedDomains: ['renewable_energy', 'chemistry_materials'],
  },
  {
    id: 'domain-biz-001',
    key: 'business_economics',
    name: 'Business & Economics',
    department: 'Production & Project Management Department',
    specializations: ['cost_modeling', 'market_dynamics', 'unit_economics', 'risk_governance'],
    keywords: ['business', 'economics', 'budget', 'cost', 'market', 'roi', 'pricing'],
    relatedDomains: ['education_learning'],
  },
  {
    id: 'domain-edu-001',
    key: 'education_learning',
    name: 'Education & Learning',
    department: 'Concept & Creative Design Department',
    specializations: ['curriculum_design', 'cognitive_scaffolding', 'open_knowledge', 'assessment'],
    keywords: ['education', 'learning', 'curriculum', 'student', 'teaching', 'training'],
    relatedDomains: ['scientific_research'],
  },
  {
    id: 'domain-sci-001',
    key: 'scientific_research',
    name: 'Scientific Research',
    department: 'Research & Innovation Department',
    specializations: ['hypothesis_testing', 'experimental_design', 'meta_analysis', 'reproducibility'],
    keywords: ['science', 'scientific', 'research', 'hypothesis', 'experiment', 'reproducibility'],
    relatedDomains: ['physics_mathematics'],
  },
];

export class DomainRouter {
  private domains: Map<string, DomainNode> = new Map();

  constructor() {
    const specialized = [
      new InteriorDesignDomain(),
      new CafeDesignDomain(),
      new LogicDesignDomain(),
    ];
    for (const d of specialized) {
      this.domains.set(d.key, d);
    }
    for (const cfg of UNIVERSAL_DOMAIN_CONFIGS) {
      this.domains.set(cfg.key, new UniversalNetworkDomain(cfg));
    }
    this.loadPersistedCustomDomains();
    this.ensureNodesRegistered();
  }

  private loadPersistedCustomDomains() {
    const rows = getDb()
      .prepare('SELECT data_json FROM domains')
      .all() as Array<{ data_json: string }>;
    for (const r of rows) {
      const cfg = JSON.parse(r.data_json);
      if (!this.domains.has(cfg.key)) {
        this.domains.set(cfg.key, new UniversalNetworkDomain(cfg));
      }
    }
  }

  private ensureNodesRegistered() {
    const reg = getNodeRegistry();
    for (const domain of this.domains.values()) {
      if (!reg.get(domain.domain_id)) {
        reg.register({
          node_id: domain.domain_id,
          name: domain.name,
          node_type: NodeType.DOMAIN,
          status: NodeStatus.ACTIVE,
          capabilities: domain.capabilities,
          description: `${domain.team_tier === 'specialized_team' ? 'Specialized Team' : 'Universal Domain'}: ${domain.name}`,
          metadata: {
            key: domain.key,
            team_tier: domain.team_tier,
            department: domain.department,
            specializations: domain.specializations,
            requires_human_oversight: Boolean(domain.requires_human_oversight),
          },
        });
      }
    }
    this.ensureDomainGraphConnections();
  }

  ensureDomainGraphConnections() {
    const reg = getNodeRegistry();
    for (const domain of this.domains.values()) {
      const deptNodeId = DEPARTMENT_ID_BY_NAME[domain.department];
      if (deptNodeId && reg.get(deptNodeId)) {
        reg.connect(deptNodeId, domain.domain_id, 'governs_domain');
      }
      for (const relKey of domain.related_domains || []) {
        const target = this.domains.get(relKey);
        if (target) {
          reg.connect(domain.domain_id, target.domain_id, 'cross_domain_dependency');
        }
      }
    }
  }

  registerDomain(input: {
    key: string;
    name: string;
    department: string;
    specializations: string[];
    keywords: string[];
    related_domains?: string[];
    requires_human_oversight?: boolean;
  }): DomainNode {
    const cleanKey = input.key.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const cfg = {
      id: secureId('domain'),
      key: cleanKey,
      name: input.name,
      department: input.department,
      specializations: input.specializations,
      keywords: input.keywords,
      relatedDomains: input.related_domains || [],
      requires_human_oversight: input.requires_human_oversight,
    };
    getDb()
      .prepare('INSERT OR REPLACE INTO domains (domain_key, data_json) VALUES (?, ?)')
      .run(cleanKey, JSON.stringify(cfg));
    if (isPostgresActive()) {
      getPostgresAdapter().upsertCustomDomain(cleanKey, cfg).catch(() => {});
    }
    const node = new UniversalNetworkDomain(cfg);
    this.domains.set(cleanKey, node);
    this.ensureNodesRegistered();
    getAuditLog().record('domain-router', 'DOMAIN_REGISTERED', node.domain_id, `Registered custom domain '${cleanKey}'`);
    return node;
  }

  async listDomainsAsync(): Promise<DomainNode[]> {
    if (isPostgresActive()) {
      const custom = await domainRepository.listCustomAsync();
      for (const cfg of custom) {
        if (cfg.key && !this.domains.has(cfg.key)) {
          this.domains.set(cfg.key, new UniversalNetworkDomain(cfg as any));
        }
      }
    }
    return this.listDomains();
  }

  listDomains(): DomainNode[] {
    return Array.from(this.domains.values());
  }

  get(key: string): DomainNode | undefined {
    return this.domains.get(key);
  }

  /**
   * Weighted relevance scoring across keywords and specializations.
   */
  detectDomains(text: string): string[] {
    const t = text.toLowerCase();
    const scored: Array<{ key: string; score: number }> = [];

    for (const domain of this.domains.values()) {
      let score = 0;
      for (const kw of domain.keywords) {
        if (t.includes(kw)) score += domain.team_tier === 'specialized_team' ? 3 : 2;
      }
      for (const spec of domain.specializations) {
        const readable = spec.replace(/_/g, ' ');
        if (t.includes(readable)) score += 2;
      }
      if (score > 0) {
        scored.push({ key: domain.key, score });
      }
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((s) => s.key);
  }

  async runDomain(key: string, task: Record<string, any>): Promise<DomainResult> {
    const domain = this.domains.get(key);
    if (!domain) {
      return {
        domain_id: 'unknown',
        domain_name: key,
        status: 'failed',
        output: {},
        recommendations: [],
        cross_domain_requests: [],
        notes: [],
        error: `Unknown domain: ${key}`,
      };
    }
    return domain.execute(task);
  }

  async runDetected(task: Record<string, any>): Promise<DomainResult[]> {
    const text = [
      String(task.title || ''),
      String(task.question || ''),
      String(task.description || ''),
      String(task.context || ''),
    ].join(' ');

    const explicitDomains: string[] = Array.isArray(task.target_domains)
      ? task.target_domains.filter((k: string) => this.domains.has(k))
      : [];

    const targetDepartments: string[] = Array.isArray(task.target_departments)
      ? task.target_departments
      : [];
    const deptDomains = targetDepartments.length
      ? Array.from(this.domains.values())
          .filter((d) => targetDepartments.includes(d.department) || targetDepartments.includes(DEPARTMENT_ID_BY_NAME[d.department]))
          .map((d) => d.key)
      : [];

    const detected = this.detectDomains(text);
    const keys = Array.from(new Set([...explicitDomains, ...deptDomains, ...detected])).slice(0, 8);
    if (keys.length === 0) {
      return [];
    }

    const results: DomainResult[] = [];
    for (const k of keys) {
      results.push(await this.runDomain(k, task));
    }

    const extraKeys = new Set<string>();
    for (const r of results) {
      for (const req of r.cross_domain_requests) {
        const target = req.target_domain;
        if (this.domains.has(target) && !keys.includes(target) && extraKeys.size < 2) {
          extraKeys.add(target);
        }
      }
    }

    for (const k of extraKeys) {
      results.push(await this.runDomain(k, task));
    }

    return results;
  }
}

let domainRouterInstance: DomainRouter | null = null;

export function getDomainRouter(): DomainRouter {
  if (!domainRouterInstance) {
    domainRouterInstance = new DomainRouter();
  }
  return domainRouterInstance;
}

export function resetDomainRouterForTests(): void {
  domainRouterInstance = null;
}
