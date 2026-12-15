import {
  NodeType,
  NodeStatus,
  UAMIEAnalysis,
  ProfessionProfile,
  MissingProfessionItem,
  KnowledgeGraphTriple,
} from './types.js';
import { getNodeRegistry } from './registry.js';
import { runUamieEngineWithGemini } from './gemini.js';

function slugifyProfession(name: string): string {
  return (
    'prof-' +
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28)
  );
}

function classifyDepartment(profession: string): string {
  const low = profession.toLowerCase();
  if (
    low.includes('design') ||
    low.includes('architect') ||
    low.includes('interior') ||
    low.includes('hospitality') ||
    low.includes('ux') ||
    low.includes('brand') ||
    low.includes('creative')
  ) {
    return 'Concept & Creative Design Department';
  }
  if (
    low.includes('engineer') ||
    low.includes('developer') ||
    low.includes('rtl') ||
    low.includes('fpga') ||
    low.includes('hardware') ||
    low.includes('software') ||
    low.includes('hvac') ||
    low.includes('electrical') ||
    low.includes('mechanical')
  ) {
    return 'Technical Engineering Department';
  }
  if (
    low.includes('safety') ||
    low.includes('qa') ||
    low.includes('quality') ||
    low.includes('audit') ||
    low.includes('security') ||
    low.includes('compliance') ||
    low.includes('test')
  ) {
    return 'Testing, Safety & Quality Department';
  }
  if (
    low.includes('manager') ||
    low.includes('operations') ||
    low.includes('cost') ||
    low.includes('estimator') ||
    low.includes('procurement') ||
    low.includes('product') ||
    low.includes('project')
  ) {
    return 'Production & Project Management Department';
  }
  return 'Research & Innovation Department';
}

function inferMissingProfessions(
  combinedText: string,
  suppliedProfessions: string[]
): MissingProfessionItem[] {
  const lowSupplied = suppliedProfessions.map((p) => p.toLowerCase());
  const hasRole = (keywords: string[]) =>
    lowSupplied.some((p) => keywords.some((kw) => p.includes(kw)));

  const candidates: Array<{
    role: string;
    keywords: string[];
    triggerKeywords: string[];
    priority: MissingProfessionItem['priority'];
    department: string;
    reason: string;
  }> = [
    {
      role: 'Fire Safety & Life-Safety Consultant',
      keywords: ['fire', 'life-safety', 'safety'],
      triggerKeywords: ['cafe', 'building', 'interior', 'kitchen', 'hospitality', 'space'],
      priority: 'Essential',
      department: 'Testing, Safety & Quality Department',
      reason: 'Egress clearances, suppression compliance, and commercial occupancy code sign-off.',
    },
    {
      role: 'HVAC & Thermal Airflow Specialist',
      keywords: ['hvac', 'ventilation', 'thermal', 'mechanical'],
      triggerKeywords: ['cafe', 'kitchen', 'ventilation', 'thermal', 'cooling', 'sensor', 'energy'],
      priority: 'Essential',
      department: 'Technical Engineering Department',
      reason: 'Make-up air balance, kitchen exhaust capture, and low-power sensor thermal envelopes.',
    },
    {
      role: 'Security & Threat Modeling Engineer',
      keywords: ['security', 'cyber', 'threat'],
      triggerKeywords: ['ai', 'network', 'cloud', 'telemetry', 'edge', 'api', 'distributed', 'software'],
      priority: 'Essential',
      department: 'Testing, Safety & Quality Department',
      reason: 'Protects UICP node authentication, telemetry integrity, and multi-agent prompt boundaries.',
    },
    {
      role: 'Cost Estimator & Life-Cycle Economist',
      keywords: ['cost', 'estimator', 'economist', 'finance', 'budget'],
      triggerKeywords: ['budget', 'cafe', 'deployment', 'hardware', 'sustainable', 'project'],
      priority: 'Important',
      department: 'Production & Project Management Department',
      reason: 'Grounds material, hardware, and operational expenditure against stated budget constraints.',
    },
    {
      role: 'Embedded / FPGA Verification Engineer',
      keywords: ['fpga', 'rtl', 'embedded', 'logic', 'verification'],
      triggerKeywords: ['fpga', 'sensor', 'edge', 'telemetry', 'hardware', 'logic', 'low-power'],
      priority: 'Important',
      department: 'Technical Engineering Department',
      reason: 'Validates clock-gating power budgets, timing closure, and sensor protocol reliability.',
    },
    {
      role: 'Sustainability & Life-Cycle Analyst',
      keywords: ['sustainab', 'environment', 'climate', 'lca', 'energy'],
      triggerKeywords: ['sustainable', 'eco', 'low-voc', 'energy', 'carbon', 'green'],
      priority: 'Optional',
      department: 'Research & Innovation Department',
      reason: 'Quantifies embodied carbon, VOC limits, and renewable power offsets across the lifecycle.',
    },
  ];

  const missing: MissingProfessionItem[] = [];
  const textLow = combinedText.toLowerCase();

  for (const c of candidates) {
    const triggered = c.triggerKeywords.some((tk) => textLow.includes(tk));
    if ((triggered || missing.length < 2) && !hasRole(c.keywords)) {
      missing.push({
        role: c.role,
        priority: c.priority,
        department: c.department,
        reason: c.reason,
        handling: 'Simulated perspective only — requires human professional review',
      });
    }
  }

  return missing.slice(0, 5);
}

function buildDeterministicUamie(params: {
  title: string;
  question: string;
  context?: string;
  constraints: string[];
  professions: string[];
  additionalRequirements?: string;
  availableResources?: string;
}): UAMIEAnalysis {
  const effectiveProfessions =
    params.professions.length > 0
      ? params.professions
      : ['Systems Architect', 'Domain Research Lead', 'Verification & Safety Engineer'];

  const team: ProfessionProfile[] = effectiveProfessions.map((prof, idx) => {
    const dept = classifyDepartment(prof);
    const nodeId = slugifyProfession(prof);
    const nextProf = effectiveProfessions[(idx + 1) % effectiveProfessions.length];
    return {
      profession: prof,
      node_id: nodeId,
      department: dept,
      primary_specialization: `${prof} domain synthesis for '${params.title}'`,
      secondary_capabilities: ['Cross-department dependency alignment', 'Constraint validation'],
      technical_responsibilities: [
        `Deliver ${prof} specifications aligned with: ${params.question.slice(0, 90)}`,
        'Surface risks, quantitative assumptions, and acceptance tests',
      ],
      tools_and_technologies: [
        params.availableResources ? `Resources: ${params.availableResources}` : 'UICP/0.1 Traceability Ledger',
        'Structured Verification Checklist',
      ],
      collaboration_connections: [
        `Collaborates with ${nextProf}`,
        'Reports evidence stubs to verification-001 & human-expert-001',
      ],
      deliverables: [`${prof} Technical & Design Brief`, 'Dependency & Interface Contract'],
      quality_criteria:
        params.constraints.length > 0
          ? params.constraints.slice(0, 3)
          : ['Zero unverified claims', 'Traceable assumptions'],
    };
  });

  const combinedText = [
    params.title,
    params.question,
    params.context || '',
    params.additionalRequirements || '',
    params.constraints.join(' '),
  ].join(' ');

  const missing = inferMissingProfessions(combinedText, effectiveProfessions);

  const centralOffice = [
    {
      office_role: 'Global Intelligence Director',
      assigned_to: team[0].profession,
      coordination_scope: 'Overall objective alignment across all 5 IUIN departments',
    },
    {
      office_role: 'Chief Strategy Officer',
      assigned_to: team[0].profession,
      coordination_scope: 'Methodologies, Scenario A–D trade-offs, and resource prioritization',
    },
    {
      office_role: 'Chief Research Officer',
      assigned_to: 'agent-research-001 + Research & Innovation Dept',
      coordination_scope: '3-model evidence synthesis and literature gap tracking',
    },
    {
      office_role: 'Chief Design Architect',
      assigned_to:
        team.find((t) => t.department.includes('Concept'))?.profession || team[0].profession,
      coordination_scope: 'Concept coherence, spatial/UX layout, and visualization specs',
    },
    {
      office_role: 'Chief Technology Officer',
      assigned_to:
        team.find((t) => t.department.includes('Technical'))?.profession || team[0].profession,
      coordination_scope: 'UICP interoperability, tech stack integration, and energy architecture',
    },
    {
      office_role: 'Chief Engineering Officer',
      assigned_to:
        team.find((t) => t.department.includes('Technical'))?.profession || 'agent-coding-001',
      coordination_scope: 'Technical specifications, WBS engineering tracks, and FMEA boundaries',
    },
    {
      office_role: 'Chief Quality and Verification Officer',
      assigned_to: 'verification-001 + human-expert-001',
      coordination_scope: 'Evidence traceability, claim verification, and final quality gate',
    },
    {
      office_role: 'Chief Security and Risk Officer',
      assigned_to: 'verification-audit-001 + agent-security-001',
      coordination_scope: 'Adversarial security audit, prompt defense, and failure-mode mitigations',
    },
    {
      office_role: 'Chief Innovation Officer',
      assigned_to: 'agent-innovation-001',
      coordination_scope: 'Proven vs experimental architecture discovery and Scenario D exploration',
    },
    {
      office_role: 'Chief Operations Officer',
      assigned_to: 'agent-meta-001 + tool-docgen-001',
      coordination_scope: 'Parallel WBS scheduling, Meta-Review, and DOCX/PDF deliverable assembly',
    },
  ];

  const parallelTracks = [
    {
      track_id: 'TRACK-A',
      name: 'Multi-Model Research & Evidence Synthesis',
      professions: [team[0].profession, 'model-a', 'model-b', 'model-c'],
      subtask_ids: ['WBS-01', 'WBS-02'],
      can_run_in_parallel: true,
    },
    {
      track_id: 'TRACK-B',
      name: 'Architecture, Design & Technical Engineering',
      professions: team.slice(0, 3).map((t) => t.profession),
      subtask_ids: ['WBS-03', 'WBS-04'],
      can_run_in_parallel: true,
    },
    {
      track_id: 'TRACK-C',
      name: 'Simulation, Safety Audit & Quality Gate',
      professions: ['verification-audit-001', 'human-expert-001'],
      subtask_ids: ['WBS-05', 'WBS-06'],
      can_run_in_parallel: false,
    },
  ];

  const wbsTasks = [
    {
      task_id: 'WBS-01',
      task_name: 'Objective Framing & Constraint Baseline',
      assigned_profession: team[0].profession,
      department: team[0].department,
      parallel_track: 'TRACK-A',
      objective: `Establish quantitative scope and assumptions for ${params.title}`,
      required_inputs: ['User problem brief', ...(params.constraints.slice(0, 2))],
      dependencies: [],
      execution_method: 'First Principles Analysis + UICP/0.1 ingress validation',
      expected_output: 'Structured baseline specification and boundary constraints',
      verification_method: 'Constraint traceability audit',
      completion_criteria: 'All assumptions explicitly labeled',
    },
    {
      task_id: 'WBS-02',
      task_name: '3-Model Independent Research Execution',
      assigned_profession: 'model-a / model-b / model-c',
      department: 'Research & Innovation Department',
      parallel_track: 'TRACK-A',
      objective: 'Run 3 independent model perspectives and extract agreements vs contradictions',
      required_inputs: ['WBS-01 baseline'],
      dependencies: ['WBS-01'],
      execution_method: 'Parallel distributed dispatch via compute-pool-001',
      expected_output: 'Cross-model comparison matrix and agreement score',
      verification_method: 'Lexical & semantic divergence review',
      completion_criteria: 'All 3 nodes report or log explicit failure state',
    },
    {
      task_id: 'WBS-03',
      task_name: 'Domain & Professional Architecture Synthesis',
      assigned_profession: team[Math.min(1, team.length - 1)].profession,
      department: team[Math.min(1, team.length - 1)].department,
      parallel_track: 'TRACK-B',
      objective: 'Integrate profession deliverables and auto-routed domain recommendations',
      required_inputs: ['Context', params.availableResources || 'Standard open-source stack'],
      dependencies: ['WBS-01'],
      execution_method: 'Cross-department Systems Engineering',
      expected_output: 'Coordinated architecture & tech/energy integration plan',
      verification_method: 'Cross-department compatibility review',
      completion_criteria: 'Zero unresolved interface conflicts',
    },
    {
      task_id: 'WBS-04',
      task_name: 'Innovation & What-If Simulation Modeling',
      assigned_profession: 'agent-innovation-001 + tool-simulation-001',
      department: 'Technical Engineering Department',
      parallel_track: 'TRACK-B',
      objective: 'Generate Scenarios A–D and stress-test high-load / component failure modes',
      required_inputs: ['WBS-03 architecture'],
      dependencies: ['WBS-03'],
      execution_method: 'Analytical scenario modeling + FMEA',
      expected_output: '4-tier scenario matrix and failure mitigation table',
      verification_method: 'Mark hypothetical vs measured validation requirements',
      completion_criteria: 'Experimental proposals separated from proven methods',
    },
    {
      task_id: 'WBS-05',
      task_name: 'Independent Adversarial Quality & Security Audit',
      assigned_profession: 'verification-audit-001',
      department: 'Testing, Safety & Quality Department',
      parallel_track: 'TRACK-C',
      objective: 'Challenge assumptions, security boundaries, and unverified claims',
      required_inputs: ['WBS-02', 'WBS-03', 'WBS-04'],
      dependencies: ['WBS-02', 'WBS-03', 'WBS-04'],
      execution_method: 'Independent Audit Intelligence Engine',
      expected_output: 'Audit findings ranked by severity with corrective actions',
      verification_method: 'Human expert gate (human-expert-001)',
      completion_criteria: 'All high-severity items flagged for human review',
    },
    {
      task_id: 'WBS-06',
      task_name: 'Final Document Assembly (DOCX + PDF)',
      assigned_profession: 'tool-docgen-001',
      department: 'Production & Project Management Department',
      parallel_track: 'TRACK-C',
      objective: 'Compile reproducible DOCX and PDF deliverables with full provenance',
      required_inputs: ['WBS-05 audit', 'Reproducibility SHA-256 hash'],
      dependencies: ['WBS-05'],
      execution_method: 'Automated DOCX/PDF report generation',
      expected_output: 'Downloadable DOCX and PDF deliverables',
      verification_method: 'Quality Control Gate check',
      completion_criteria: 'Deliverables accurately reflect UNVERIFIED / REVIEWED status',
    },
  ];

  const knowledgeGraph: KnowledgeGraphTriple[] = [
    ...team.map((t) => ({
      source: t.profession,
      source_type: 'Profession',
      relation: 'BELONGS_TO',
      target: t.department,
      target_type: 'Department',
    })),
    ...team.map((t) => ({
      source: t.profession,
      source_type: 'Profession',
      relation: 'HAS_CAPABILITY',
      target: t.primary_specialization,
      target_type: 'Capability',
    })),
    {
      source: params.title,
      source_type: 'Task',
      relation: 'DECOMPOSED_INTO',
      target: `${wbsTasks.length} Parallel WBS Packages`,
      target_type: 'Workflow',
    },
    {
      source: '3-Model Comparison Engine',
      source_type: 'ResearchNode',
      relation: 'SUPPORTED_BY',
      target: 'Evidence & Verification Gate',
      target_type: 'Verification',
    },
    {
      source: 'Audit Intelligence Engine',
      source_type: 'Audit',
      relation: 'GOVERNS',
      target: 'DOCX + PDF Deliverable',
      target_type: 'Deliverable',
    },
  ];

  return {
    engine_version: 'IUIN UAMIE v1.0',
    ai_powered: false,
    execution_label: 'Deterministic Prototype Mode (Switch to Gemini Live for dynamic AI synthesis)',
    methodologies_selected: [
      {
        name: 'Systems Engineering & WBS',
        rationale: 'Coordinates multi-profession dependencies and parallel tracks cleanly.',
      },
      {
        name: 'FMEA (Failure Mode & Effects Analysis)',
        rationale: 'Surfaces safety, security, and operational bottlenecks before deployment.',
      },
      {
        name: 'Value Engineering (Scenarios A–D)',
        rationale: 'Balances feasibility, cost, performance, and energy efficiency across tiers.',
      },
    ],
    central_intelligence_office: centralOffice,
    professional_team: team,
    missing_professions: missing,
    parallel_tracks: parallelTracks,
    wbs_tasks: wbsTasks,
    tech_and_energy_intelligence: {
      technology_integrations: [
        'Standardize inter-node handoffs via UICP/0.1 envelopes with replay protection.',
        'Instrument telemetry and verification checkpoints with SHA-256 input provenance.',
      ],
      energy_and_efficiency: [
        'Duty-cycle non-critical sensing and compute workloads to minimize idle energy draw.',
        'Evaluate thermal dissipation and passive cooling margins prior to hardware selection.',
      ],
      sustainability_opportunities: [
        'Prefer modular, repairable open-source hardware/software components over vendor lock-in.',
        'Track lifecycle material impact and low-VOC / recyclable material options where applicable.',
      ],
    },
    innovation_lab: [
      {
        innovation_name: 'UICP-Governed Modular Node Mesh',
        problem_addressed: 'Siloed tools and uncoordinated multi-agent outputs',
        concept: 'Connect every domain team, simulation tool, and human gate as typed UICP nodes.',
        working_principle: 'Capability-based routing dispatches independent tracks and merges via evidence gate.',
        required_technologies: ['UICP/0.1', 'Distributed Scheduler', 'Knowledge Graph'],
        implementation_method: 'Register specialized nodes in NodeRegistry and bind via governed permissions.',
        expected_benefits: ['Transparent auditability', 'Vendor-neutral model swapping'],
        limitations: ['Deterministic prototype uses heuristic comparison without live RAG retrieval.'],
        feasibility: 'Proven',
        validation_requirements: 'End-to-end replay and schema validation tests.',
      },
      {
        innovation_name: 'Adaptive Cross-Domain Conflict Arbitrator',
        problem_addressed: 'Hidden contradictions between design aesthetics, energy budget, and safety codes',
        concept: 'Automated pre-audit check comparing cross-domain constraints before synthesis.',
        working_principle: 'Maps conflicting design parameters to explicit trade-off records.',
        required_technologies: ['Semantic Knowledge Graph', 'Audit Intelligence Engine'],
        implementation_method: 'Run cross-domain compatibility pass during Stage 15 Audit.',
        expected_benefits: ['Earlier conflict detection', 'Zero silent assumption drift'],
        limitations: ['Experimental proposal; requires domain-specific rule calibration.'],
        feasibility: 'Experimental',
        validation_requirements: 'Benchmark against historical multi-disciplinary project reviews.',
      },
    ],
    simulation_lab: [
      {
        scenario_id: 'SIM-01',
        condition_type: 'Normal Operating Load',
        conditions: 'All 3 model nodes active, nominal user traffic, standard constraint set',
        assumptions: ['Deterministic prototype timings', 'Standard worker pool availability'],
        expected_behavior: 'Parallel tracks complete and converge at cross-model comparison.',
        potential_failure: 'Low lexical agreement across diverse models flags manual check.',
        impact: 'Low',
        mitigation: 'Route divergent claims to Expert Verification queue.',
        validation_method: 'Baseline integration test run',
        simulation_basis: 'Analytical / Hypothetical Simulation (Deterministic prototype)',
      },
      {
        scenario_id: 'SIM-02',
        condition_type: 'Peak Load / Partial Node Degradation',
        conditions: 'One model or worker node times out under concurrent demand',
        assumptions: ['Retry budget max_attempts=2', 'Graceful partial reporting enabled'],
        expected_behavior: 'Distributed scheduler retries on alternate worker and emits PARTIAL status.',
        potential_failure: 'Incomplete perspective coverage reduces confidence.',
        impact: 'Medium',
        mitigation: 'Mark affected claims REQUIRES VALIDATION and alert human reviewer.',
        validation_method: 'Chaos fault-injection test on worker pool',
        simulation_basis: 'Analytical / Hypothetical Simulation (Deterministic prototype)',
      },
      {
        scenario_id: 'SIM-03',
        condition_type: 'Unverified Claim / Prompt Injection Stress',
        conditions: 'Conflicting or unsupported technical assertion enters synthesis pipeline',
        assumptions: ['Strict UNVERIFIED default state enforced'],
        expected_behavior: 'Verification node blocks automatic promotion to verified knowledge.',
        potential_failure: 'Downstream readers treat prototype estimates as certified engineering specs.',
        impact: 'High',
        mitigation: 'Mandatory human-expert-001 sign-off and explicit limitation banners.',
        validation_method: 'Audit Intelligence gate test',
        simulation_basis: 'Analytical / Hypothetical Simulation (Deterministic prototype)',
      },
    ],
    scenarios: [
      {
        tier: 'A - Basic',
        title: 'Single-Pass Prototype Baseline',
        summary: 'Core 3-model comparison + basic checklist without live external retrieval.',
        feasibility_score: 92,
        performance_score: 62,
        cost_efficiency_score: 90,
        energy_efficiency_score: 85,
        complexity: 'Low',
        risks: ['Limited domain depth', 'Manual evidence gathering'],
        scalability: 'Suitable for rapid concept validation',
      },
      {
        tier: 'B - Optimized',
        title: 'Balanced Multi-Profession UAMIE Workflow',
        summary: 'Activates parallel profession tracks, domain nodes, and human verification gates.',
        feasibility_score: 86,
        performance_score: 82,
        cost_efficiency_score: 78,
        energy_efficiency_score: 80,
        complexity: 'Medium',
        risks: ['Requires disciplined human review throughput'],
        scalability: 'Recommended operational baseline',
      },
      {
        tier: 'C - Advanced',
        title: 'Live Multi-Model + Automated Evidence Retrieval',
        summary: 'Live LLM synthesis coupled with domain simulations and continuous audit trails.',
        feasibility_score: 74,
        performance_score: 92,
        cost_efficiency_score: 64,
        energy_efficiency_score: 72,
        complexity: 'High',
        risks: ['Higher compute/API cost', 'Latency variance across external models'],
        scalability: 'High — horizontal worker scaling',
      },
      {
        tier: 'D - Future-Ready',
        title: 'Federated Open-Source Intelligence Mesh',
        summary: 'Decentralized UICP node federation with formal verification and hardware-in-the-loop.',
        feasibility_score: 58,
        performance_score: 96,
        cost_efficiency_score: 52,
        energy_efficiency_score: 76,
        complexity: 'Very High',
        risks: ['Protocol governance complexity', 'Cross-org security compliance'],
        scalability: 'Global multi-organization scale',
      },
    ],
    knowledge_graph: knowledgeGraph,
    audit_report: [
      {
        perspective: 'Evidence & Epistemic Integrity',
        finding: 'Prototype outputs are analytical syntheses and lack external empirical citations.',
        severity: 'High',
        evidence: 'VerificationStatus = UNVERIFIED across auto-generated claims',
        technical_implications: 'Cannot be used for safety-critical construction or clinical decisions without review.',
        recommended_correction: 'Attach peer-reviewed DOIs/standards via Expert Verification tab.',
        verification_status: 'OPEN — Requires Human Expert Sign-Off',
      },
      {
        perspective: 'Missing Professional Coverage',
        finding: `${missing.length} specialist capabilities were not provided in initial team input.`,
        severity: missing.some((m) => m.priority === 'Essential') ? 'Medium' : 'Low',
        evidence: missing.map((m) => m.role).join(', ') || 'None',
        technical_implications: 'Simulated perspectives may miss local regulatory or physical code nuances.',
        recommended_correction: 'Engage licensed human specialists for Essential roles before execution.',
        verification_status: 'FLAGGED',
      },
    ],
    meta_review: {
      workflow_efficiency: 'Parallel tracks A & B decoupled from sequential Audit/DocGen Track C.',
      missing_capabilities_detected: missing.map((m) => `${m.role} (${m.priority})`),
      parallelization_opportunities: [
        'Run 3-model inference concurrently with domain-node analysis.',
        'Pre-populate knowledge graph triples during agent synthesis.',
      ],
      output_compatibility: 'All profession outputs normalized to UICP/0.1 and combined report schema.',
      justified_improvements: [
        'Use Gemini Live Engine for task-specific domain reasoning instead of static mock templates.',
        'Export structured DOCX and PDF deliverables directly from verified state.',
      ],
    },
    decision_evidence_matrix: [
      {
        decision_id: 'DEC-01',
        description: 'Multi-node UICP architecture with independent 3-model verification',
        alternatives_considered: ['Single monolithic LLM call', 'Unstructured chat chain'],
        selected_option: '3 independent model nodes + Cross-Model Comparison + Human Gate',
        selection_criteria: 'Reduces single-model blind spots and preserves auditability',
        evidence_classification: 'Source-Supported',
        supporting_evidence: 'IUIN Core Architecture & UICP/0.1 specification',
        assumptions: ['Independent nodes retain diverse failure modes'],
        risks: ['Higher orchestration overhead'],
        responsible_role: 'Global Intelligence Director',
        review_status: 'PROPOSED',
      },
      {
        decision_id: 'DEC-02',
        description: 'Operational tier selection (Scenario B - Optimized)',
        alternatives_considered: ['Scenario A (Basic)', 'Scenario C (Advanced)'],
        selected_option: 'Scenario B — Balanced Multi-Profession UAMIE Workflow',
        selection_criteria: 'Optimal feasibility-to-performance balance for current resources',
        evidence_classification: 'Estimate',
        supporting_evidence: 'Analytical scenario comparison matrix (unmeasured prototype estimates)',
        assumptions: ['Resource constraints favor modular rollout'],
        risks: ['External citations still require manual attachment'],
        responsible_role: 'Chief Strategy Officer',
        review_status: 'REQUIRES VALIDATION',
      },
    ],
    quality_control_gate: [
      {
        deliverable: 'Multi-Model Collaborative Findings',
        status: 'COMPLETED',
        owner_role: 'Research & Innovation Department',
        notes: 'All 3 model nodes executed and compared.',
      },
      {
        deliverable: 'Dynamic Professional Organization & WBS',
        status: 'COMPLETED',
        owner_role: 'Production & Project Management Department',
        notes: 'Profession nodes registered and linked via UICP.',
      },
      {
        deliverable: 'Engineering & Design Specifications',
        status: 'PROPOSED',
        owner_role: 'Technical Engineering & Concept Design',
        notes: 'Conceptual architecture only; requires licensed review.',
      },
      {
        deliverable: 'Evidence & Claim Verification',
        status: 'REQUIRES VALIDATION',
        owner_role: 'Testing, Safety & Quality Department',
        notes: 'Pending human-expert-001 sign-off in Expert Verification.',
      },
    ],
    feature_intelligence: {
      existing_features: [
        '3-Model Parallel Comparison & Agreement Scoring',
        'UICP/0.1–0.2 Signed Envelope & Replay Ledger',
        'Dynamic Profession Organization & Parallel WBS Tracks',
      ],
      missing_features: missing.map((m) => `${m.role} specialist coverage (${m.priority})`),
      weak_or_redundant_features: [
        'Deterministic prototype comparisons lack external empirical citations until human review.',
      ],
      advanced_opportunities: [
        'Run cross-domain compatibility simulations across Scenario B & Scenario C tiers.',
        'Bind external DOI / standards URIs directly inside the Verification Queue.',
      ],
    },
    response_summary: {
      departments_activated: Array.from(new Set(team.map((t) => t.department))),
      key_developments: [
        `${team.length} profession nodes structured across ${parallelTracks.length} WBS tracks`,
        `${wbsTasks.length} work packages coordinated with Scenario A–D trade-offs`,
        `${knowledgeGraph.length} knowledge graph triples linked to audit and verification gates`,
      ],
      visualization_summary: [
        'Interactive multi-ring Node Network topology SVG with live task path tracing',
        'Scenario A–D grouped comparison scorecards (Feasibility, Performance, Cost, Energy)',
        'Knowledge Graph relationship matrix & DOCX/PDF architectural deliverable flow',
      ],
      next_development_opportunity:
        'Review flagged audit findings and attach verified domain sources in Expert Verification before approving the final deliverable.',
    },
  };
}

export async function runUamiePipeline(params: {
  title: string;
  question: string;
  context?: string;
  constraints: string[];
  professions: string[];
  additionalRequirements?: string;
  availableResources?: string;
  executionMode: 'gemini' | 'mock' | 'external';
}): Promise<UAMIEAnalysis> {
  let analysis: UAMIEAnalysis;

  if (params.executionMode === 'gemini') {
    analysis = await runUamieEngineWithGemini({
      title: params.title,
      question: params.question,
      context: params.context,
      constraints: params.constraints,
      professions: params.professions,
      additionalRequirements: params.additionalRequirements,
      availableResources: params.availableResources,
    });
  } else {
    analysis = buildDeterministicUamie(params);
  }

  // Register & connect all activated Profession nodes in the live NodeRegistry!
  const reg = getNodeRegistry();
  for (const prof of analysis.professional_team) {
    if (!reg.get(prof.node_id)) {
      reg.register({
        node_id: prof.node_id,
        name: `${prof.profession} (Profession Node)`,
        node_type: NodeType.HUMAN,
        version: '1.0.0',
        owner_id: 'uamie-org',
        description: prof.primary_specialization,
        status: NodeStatus.ACTIVE,
        capabilities: ['human_review', ...prof.secondary_capabilities.slice(0, 2)],
        metadata: { department: prof.department, uamie_role: true },
      });
    }
    reg.connect('agent-planning-001', prof.node_id, 'assign_wbs_package');
    reg.connect(prof.node_id, 'knowledge-graph-001', 'contribute_domain_knowledge');
    reg.connect(prof.node_id, 'verification-audit-001', 'submit_for_audit');
  }

  return analysis;
}
