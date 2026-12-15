import { GoogleGenAI } from '@google/genai';
import { ModelResult, UAMIEAnalysis } from './types.js';

let aiClient: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets or switch to Deterministic Prototype mode.'
    );
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

const MODEL_PERSONAS: Record<string, { role: string; lens: string }> = {
  'model-a': {
    role: 'Primary Systems & Scientific Research Node (Llama-Persona Lens)',
    lens: 'Focus on first-principles scientific rigor, architectural scalability, and empirical feasibility.',
  },
  'model-b': {
    role: 'Adversarial Risk, Safety & Operations Node (Mistral-Persona Lens)',
    lens: 'Focus on failure modes, edge-case bottlenecks, safety compliance, security, and operational constraints.',
  },
  'model-c': {
    role: 'Open-Source Interoperability & Innovation Node (Phi-Persona Lens)',
    lens: 'Focus on open protocols, cross-domain synthesis, energy efficiency, and unconventional technical opportunities.',
  },
};

export async function executeModelWithGemini(params: {
  nodeId: string;
  modelName: string;
  title: string;
  question: string;
  context?: string;
  constraints?: string[];
  professions?: string[];
  availableResources?: string;
}): Promise<ModelResult> {
  const startTime = Date.now();
  const ai = getGeminiClient();
  const persona = MODEL_PERSONAS[params.nodeId] || MODEL_PERSONAS['model-a'];

  const promptParts = [
    `Title: ${params.title}`,
    `Research Question / Main Task: ${params.question}`,
  ];
  if (params.context) promptParts.push(`Context: ${params.context}`);
  if (params.professions && params.professions.length > 0) {
    promptParts.push(`User-Provided Professions: ${params.professions.join(', ')}`);
  }
  if (params.availableResources) {
    promptParts.push(`Available Resources: ${params.availableResources}`);
  }
  if (params.constraints && params.constraints.length > 0) {
    promptParts.push(`Constraints: ${params.constraints.join('; ')}`);
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    store: false,
    system_instruction: `You are ${persona.role} inside the Infinity Universal Intelligence Network (IUIN). ${persona.lens} Provide concrete, non-generic, domain-grounded findings, risks, recommendations, and honest limitations. Never fabricate citations or test results.`,
    input: promptParts.join('\n\n'),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          findings: {
            type: 'array',
            items: { type: 'string' },
            description: '3 to 5 specific, substantive technical or research findings.',
          },
          risks: {
            type: 'array',
            items: { type: 'string' },
            description: '2 to 4 concrete risks or failure vectors.',
          },
          recommendations: {
            type: 'array',
            items: { type: 'string' },
            description: '2 to 4 actionable engineering or research recommendations.',
          },
          limitations: {
            type: 'array',
            items: { type: 'string' },
            description: '1 to 3 honest epistemological or data limitations.',
          },
        },
        required: ['findings', 'risks', 'recommendations', 'limitations'],
      },
    },
  });

  const rawText = (interaction.output_text ?? '{}').trim();
  const parsed = JSON.parse(rawText);

  return {
    node_id: params.nodeId,
    model_name: `${params.modelName} (via Gemini 4 Hydrogen)`,
    status: 'completed',
    findings: Array.isArray(parsed.findings) ? parsed.findings : [],
    risks: Array.isArray(parsed.risks) ? parsed.risks : [],
    recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : [],
    limitations: Array.isArray(parsed.limitations) ? parsed.limitations : [],
    raw_text: rawText,
    latency_ms: Date.now() - startTime,
  };
}

export async function runUamieEngineWithGemini(params: {
  title: string;
  question: string;
  context?: string;
  constraints: string[];
  professions: string[];
  additionalRequirements?: string;
  availableResources?: string;
}): Promise<UAMIEAnalysis> {
  const ai = getGeminiClient();

  const prompt = [
    `MAIN TASK / PROJECT: ${params.title}`,
    `PROBLEM STATEMENT: ${params.question}`,
    `USER-PROVIDED PROFESSIONS: ${params.professions.length > 0 ? params.professions.join(', ') : 'None explicitly supplied — infer core roles and flag missing specialists'}`,
    `CONTEXT: ${params.context || 'General collaborative engineering & research'}`,
    `ADDITIONAL REQUIREMENTS: ${params.additionalRequirements || 'None specified'}`,
    `AVAILABLE RESOURCES: ${params.availableResources || 'Not specified — state clear assumptions'}`,
    `CONSTRAINTS: ${params.constraints.length > 0 ? params.constraints.join('; ') : 'Accuracy, safety, accountability, reproducibility'}`,
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    store: false,
    system_instruction: `You are the Infinity Universal Intelligence Network (IUIN) UAMIE v1.0 Master Collaborative Engine.
Transform the user's task and professions into a coordinated multi-department virtual organization across the 5 IUIN departments:
1. Research & Innovation Department
2. Concept & Creative Design Department
3. Technical Engineering Department
4. Testing, Safety & Quality Department
5. Production & Project Management Department
And map coordinating responsibilities across the 10 Central Intelligence Office roles (Global Intelligence Director, Chief Strategy Officer, Chief Research Officer, Chief Design Architect, Chief Technology Officer, Chief Engineering Officer, Chief Quality and Verification Officer, Chief Security and Risk Officer, Chief Innovation Officer, Chief Operations Officer).

Rules:
- Never fabricate real lab measurements, citations, or certified professional approvals. Clearly distinguish simulated/hypothetical analysis from verified facts.
- Be specific to the user's exact project, constraints, and professions.
- Provide concise, engineering-grade outputs suitable for DOCX/PDF deliverables.`,
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          methodologies_selected: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                rationale: { type: 'string' },
              },
              required: ['name', 'rationale'],
            },
          },
          central_intelligence_office: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                office_role: { type: 'string' },
                assigned_to: { type: 'string' },
                coordination_scope: { type: 'string' },
              },
              required: ['office_role', 'assigned_to', 'coordination_scope'],
            },
          },
          professional_team: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                profession: { type: 'string' },
                department: { type: 'string' },
                primary_specialization: { type: 'string' },
                secondary_capabilities: { type: 'array', items: { type: 'string' } },
                technical_responsibilities: { type: 'array', items: { type: 'string' } },
                tools_and_technologies: { type: 'array', items: { type: 'string' } },
                collaboration_connections: { type: 'array', items: { type: 'string' } },
                deliverables: { type: 'array', items: { type: 'string' } },
                quality_criteria: { type: 'array', items: { type: 'string' } },
              },
              required: [
                'profession',
                'department',
                'primary_specialization',
                'secondary_capabilities',
                'technical_responsibilities',
                'tools_and_technologies',
                'collaboration_connections',
                'deliverables',
                'quality_criteria',
              ],
            },
          },
          missing_professions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                role: { type: 'string' },
                priority: { type: 'string' },
                department: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['role', 'priority', 'department', 'reason'],
            },
          },
          parallel_tracks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                track_id: { type: 'string' },
                name: { type: 'string' },
                professions: { type: 'array', items: { type: 'string' } },
                subtask_ids: { type: 'array', items: { type: 'string' } },
                can_run_in_parallel: { type: 'boolean' },
              },
              required: ['track_id', 'name', 'professions', 'subtask_ids', 'can_run_in_parallel'],
            },
          },
          wbs_tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                task_id: { type: 'string' },
                task_name: { type: 'string' },
                assigned_profession: { type: 'string' },
                department: { type: 'string' },
                parallel_track: { type: 'string' },
                objective: { type: 'string' },
                required_inputs: { type: 'array', items: { type: 'string' } },
                dependencies: { type: 'array', items: { type: 'string' } },
                execution_method: { type: 'string' },
                expected_output: { type: 'string' },
                verification_method: { type: 'string' },
                completion_criteria: { type: 'string' },
              },
              required: [
                'task_id',
                'task_name',
                'assigned_profession',
                'department',
                'parallel_track',
                'objective',
                'required_inputs',
                'dependencies',
                'execution_method',
                'expected_output',
                'verification_method',
                'completion_criteria',
              ],
            },
          },
          tech_and_energy_intelligence: {
            type: 'object',
            properties: {
              technology_integrations: { type: 'array', items: { type: 'string' } },
              energy_and_efficiency: { type: 'array', items: { type: 'string' } },
              sustainability_opportunities: { type: 'array', items: { type: 'string' } },
            },
            required: ['technology_integrations', 'energy_and_efficiency', 'sustainability_opportunities'],
          },
          innovation_lab: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                innovation_name: { type: 'string' },
                problem_addressed: { type: 'string' },
                concept: { type: 'string' },
                working_principle: { type: 'string' },
                required_technologies: { type: 'array', items: { type: 'string' } },
                implementation_method: { type: 'string' },
                expected_benefits: { type: 'array', items: { type: 'string' } },
                limitations: { type: 'array', items: { type: 'string' } },
                feasibility: { type: 'string' },
                validation_requirements: { type: 'string' },
              },
              required: [
                'innovation_name',
                'problem_addressed',
                'concept',
                'working_principle',
                'required_technologies',
                'implementation_method',
                'expected_benefits',
                'limitations',
                'feasibility',
                'validation_requirements',
              ],
            },
          },
          simulation_lab: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                scenario_id: { type: 'string' },
                condition_type: { type: 'string' },
                conditions: { type: 'string' },
                assumptions: { type: 'array', items: { type: 'string' } },
                expected_behavior: { type: 'string' },
                potential_failure: { type: 'string' },
                impact: { type: 'string' },
                mitigation: { type: 'string' },
                validation_method: { type: 'string' },
              },
              required: [
                'scenario_id',
                'condition_type',
                'conditions',
                'assumptions',
                'expected_behavior',
                'potential_failure',
                'impact',
                'mitigation',
                'validation_method',
              ],
            },
          },
          scenarios: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tier: { type: 'string' },
                title: { type: 'string' },
                summary: { type: 'string' },
                feasibility_score: { type: 'integer' },
                performance_score: { type: 'integer' },
                cost_efficiency_score: { type: 'integer' },
                energy_efficiency_score: { type: 'integer' },
                complexity: { type: 'string' },
                risks: { type: 'array', items: { type: 'string' } },
                scalability: { type: 'string' },
              },
              required: [
                'tier',
                'title',
                'summary',
                'feasibility_score',
                'performance_score',
                'cost_efficiency_score',
                'energy_efficiency_score',
                'complexity',
                'risks',
                'scalability',
              ],
            },
          },
          knowledge_graph: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                source: { type: 'string' },
                source_type: { type: 'string' },
                relation: { type: 'string' },
                target: { type: 'string' },
                target_type: { type: 'string' },
              },
              required: ['source', 'source_type', 'relation', 'target', 'target_type'],
            },
          },
          audit_report: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                perspective: { type: 'string' },
                finding: { type: 'string' },
                severity: { type: 'string' },
                evidence: { type: 'string' },
                technical_implications: { type: 'string' },
                recommended_correction: { type: 'string' },
                verification_status: { type: 'string' },
              },
              required: [
                'perspective',
                'finding',
                'severity',
                'evidence',
                'technical_implications',
                'recommended_correction',
                'verification_status',
              ],
            },
          },
          meta_review: {
            type: 'object',
            properties: {
              workflow_efficiency: { type: 'string' },
              missing_capabilities_detected: { type: 'array', items: { type: 'string' } },
              parallelization_opportunities: { type: 'array', items: { type: 'string' } },
              output_compatibility: { type: 'string' },
              justified_improvements: { type: 'array', items: { type: 'string' } },
            },
            required: [
              'workflow_efficiency',
              'missing_capabilities_detected',
              'parallelization_opportunities',
              'output_compatibility',
              'justified_improvements',
            ],
          },
          decision_evidence_matrix: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                decision_id: { type: 'string' },
                description: { type: 'string' },
                alternatives_considered: { type: 'array', items: { type: 'string' } },
                selected_option: { type: 'string' },
                selection_criteria: { type: 'string' },
                evidence_classification: { type: 'string' },
                supporting_evidence: { type: 'string' },
                assumptions: { type: 'array', items: { type: 'string' } },
                risks: { type: 'array', items: { type: 'string' } },
                responsible_role: { type: 'string' },
                review_status: { type: 'string' },
              },
              required: [
                'decision_id',
                'description',
                'alternatives_considered',
                'selected_option',
                'selection_criteria',
                'evidence_classification',
                'supporting_evidence',
                'assumptions',
                'risks',
                'responsible_role',
                'review_status',
              ],
            },
          },
          quality_control_gate: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                deliverable: { type: 'string' },
                status: { type: 'string' },
                owner_role: { type: 'string' },
                notes: { type: 'string' },
              },
              required: ['deliverable', 'status', 'owner_role', 'notes'],
            },
          },
        },
        required: [
          'methodologies_selected',
          'central_intelligence_office',
          'professional_team',
          'missing_professions',
          'parallel_tracks',
          'wbs_tasks',
          'tech_and_energy_intelligence',
          'innovation_lab',
          'simulation_lab',
          'scenarios',
          'knowledge_graph',
          'audit_report',
          'meta_review',
          'decision_evidence_matrix',
          'quality_control_gate',
        ],
      },
    },
  });

  const raw = JSON.parse((interaction.output_text ?? '{}').trim());

  const slugify = (s: string) =>
    'prof-' +
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);

  const normalizePriority = (p: string): 'Essential' | 'Important' | 'Optional' | 'Future Enhancement' => {
    const low = (p || '').toLowerCase();
    if (low.includes('essential')) return 'Essential';
    if (low.includes('important')) return 'Important';
    if (low.includes('future')) return 'Future Enhancement';
    return 'Optional';
  };

  const normalizeImpact = (i: string): 'High' | 'Medium' | 'Low' => {
    const low = (i || '').toLowerCase();
    if (low.includes('high')) return 'High';
    if (low.includes('low')) return 'Low';
    return 'Medium';
  };

  const normalizeTier = (t: string, idx: number): 'A - Basic' | 'B - Optimized' | 'C - Advanced' | 'D - Future-Ready' => {
    const low = (t || '').toLowerCase();
    if (low.includes('basic') || idx === 0) return 'A - Basic';
    if (low.includes('opt') || idx === 1) return 'B - Optimized';
    if (low.includes('adv') || idx === 2) return 'C - Advanced';
    return 'D - Future-Ready';
  };

  const normalizeComplexity = (c: string): 'Low' | 'Medium' | 'High' | 'Very High' => {
    const low = (c || '').toLowerCase();
    if (low.includes('very')) return 'Very High';
    if (low.includes('high')) return 'High';
    if (low.includes('low')) return 'Low';
    return 'Medium';
  };

  const normalizeGateStatus = (
    s: string
  ): 'COMPLETED' | 'PARTIALLY COMPLETED' | 'PROPOSED' | 'REQUIRES VALIDATION' | 'BLOCKED' => {
    const up = (s || '').toUpperCase();
    if (up.includes('PARTIAL')) return 'PARTIALLY COMPLETED';
    if (up.includes('PROPOSED')) return 'PROPOSED';
    if (up.includes('BLOCKED')) return 'BLOCKED';
    if (up.includes('COMPLETED')) return 'COMPLETED';
    return 'REQUIRES VALIDATION';
  };

  return {
    engine_version: 'IUIN UAMIE v1.0',
    ai_powered: true,
    execution_label: 'Gemini 4 Hydrogen Collaborative Intelligence',
    methodologies_selected: raw.methodologies_selected || [],
    central_intelligence_office: raw.central_intelligence_office || [],
    professional_team: (raw.professional_team || []).map((p: any) => ({
      ...p,
      node_id: slugify(p.profession || 'specialist'),
    })),
    missing_professions: (raw.missing_professions || []).map((m: any) => ({
      role: m.role,
      priority: normalizePriority(m.priority),
      department: m.department,
      reason: m.reason,
      handling: 'Simulated perspective only — requires human professional review' as const,
    })),
    parallel_tracks: raw.parallel_tracks || [],
    wbs_tasks: raw.wbs_tasks || [],
    tech_and_energy_intelligence: raw.tech_and_energy_intelligence || {
      technology_integrations: [],
      energy_and_efficiency: [],
      sustainability_opportunities: [],
    },
    innovation_lab: (raw.innovation_lab || []).map((inv: any) => ({
      ...inv,
      feasibility: (inv.feasibility || '').toLowerCase().includes('proven') ? 'Proven' : 'Experimental',
    })),
    simulation_lab: (raw.simulation_lab || []).map((sim: any) => ({
      ...sim,
      impact: normalizeImpact(sim.impact),
      simulation_basis: 'Analytical / Hypothetical Simulation (Gemini-assisted, unmeasured)',
    })),
    scenarios: (raw.scenarios || []).slice(0, 4).map((sc: any, idx: number) => ({
      tier: normalizeTier(sc.tier, idx),
      title: sc.title,
      summary: sc.summary,
      feasibility_score: Math.min(100, Math.max(0, Number(sc.feasibility_score) || 70)),
      performance_score: Math.min(100, Math.max(0, Number(sc.performance_score) || 70)),
      cost_efficiency_score: Math.min(100, Math.max(0, Number(sc.cost_efficiency_score) || 70)),
      energy_efficiency_score: Math.min(100, Math.max(0, Number(sc.energy_efficiency_score) || 70)),
      complexity: normalizeComplexity(sc.complexity),
      risks: Array.isArray(sc.risks) ? sc.risks : [],
      scalability: sc.scalability || 'Moderate',
    })),
    knowledge_graph: raw.knowledge_graph || [],
    audit_report: (raw.audit_report || []).map((a: any) => ({
      ...a,
      severity: normalizeImpact(a.severity),
    })),
    meta_review: raw.meta_review || {
      workflow_efficiency: 'Evaluated',
      missing_capabilities_detected: [],
      parallelization_opportunities: [],
      output_compatibility: 'Verified',
      justified_improvements: [],
    },
    decision_evidence_matrix: (raw.decision_evidence_matrix || []).map((d: any) => ({
      ...d,
      evidence_classification: d.evidence_classification || 'Unverified Suggestion',
    })),
    quality_control_gate: (raw.quality_control_gate || []).map((q: any) => ({
      ...q,
      status: normalizeGateStatus(q.status),
    })),
    feature_intelligence: raw.feature_intelligence || {
      existing_features: ['Gemini 4 Hydrogen Multi-Model Synthesis', 'UAMIE v1.0 Cross-Department Organization'],
      missing_features: (raw.missing_professions || []).map((m: any) => `${m.role} (${m.priority})`),
      weak_or_redundant_features: ['External experimental measurements require human lab or field verification.'],
      advanced_opportunities: ['Explore Scenario C/D optimizations after safety audit gate sign-off.'],
    },
    response_summary: raw.response_summary || {
      departments_activated: Array.from(
        new Set((raw.professional_team || []).map((p: any) => String(p.department || 'Research & Innovation Department')))
      ),
      key_developments: [
        `${(raw.professional_team || []).length} specialized roles coordinated across ${(raw.wbs_tasks || []).length} WBS packages`,
        `${(raw.innovation_lab || []).length} innovation proposals and ${(raw.simulation_lab || []).length} stress scenarios analyzed`,
      ],
      visualization_summary: [
        'Multi-ring UICP node topology with live task trace',
        'Scenario A–D multi-metric scorecard and Knowledge Graph triples',
      ],
      next_development_opportunity: 'Complete Human Expert Verification sign-off on high-impact audit findings and claims.',
    },
  };
}
