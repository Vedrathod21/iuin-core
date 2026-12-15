import { GoogleGenAI, Type } from '@google/genai';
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

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: promptParts.join('\n\n'),
    config: {
      systemInstruction: `You are ${persona.role} inside the Infinity Universal Intelligence Network (IUIN). ${persona.lens} Provide concrete, non-generic, domain-grounded findings, risks, recommendations, and honest limitations. Never fabricate citations or test results.`,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          findings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 to 5 specific, substantive technical or research findings.',
          },
          risks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 to 4 concrete risks or failure vectors.',
          },
          recommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 to 4 actionable engineering or research recommendations.',
          },
          limitations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '1 to 3 honest epistemological or data limitations.',
          },
        },
        required: ['findings', 'risks', 'recommendations', 'limitations'],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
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

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction: `You are the Infinity Universal Intelligence Network (IUIN) UAMIE v1.0 Master Collaborative Engine.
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
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          methodologies_selected: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                rationale: { type: Type.STRING },
              },
              required: ['name', 'rationale'],
            },
          },
          central_intelligence_office: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                office_role: { type: Type.STRING },
                assigned_to: { type: Type.STRING },
                coordination_scope: { type: Type.STRING },
              },
              required: ['office_role', 'assigned_to', 'coordination_scope'],
            },
          },
          professional_team: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                profession: { type: Type.STRING },
                department: { type: Type.STRING },
                primary_specialization: { type: Type.STRING },
                secondary_capabilities: { type: Type.ARRAY, items: { type: Type.STRING } },
                technical_responsibilities: { type: Type.ARRAY, items: { type: Type.STRING } },
                tools_and_technologies: { type: Type.ARRAY, items: { type: Type.STRING } },
                collaboration_connections: { type: Type.ARRAY, items: { type: Type.STRING } },
                deliverables: { type: Type.ARRAY, items: { type: Type.STRING } },
                quality_criteria: { type: Type.ARRAY, items: { type: Type.STRING } },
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
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                role: { type: Type.STRING },
                priority: { type: Type.STRING },
                department: { type: Type.STRING },
                reason: { type: Type.STRING },
              },
              required: ['role', 'priority', 'department', 'reason'],
            },
          },
          parallel_tracks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                track_id: { type: Type.STRING },
                name: { type: Type.STRING },
                professions: { type: Type.ARRAY, items: { type: Type.STRING } },
                subtask_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
                can_run_in_parallel: { type: Type.BOOLEAN },
              },
              required: ['track_id', 'name', 'professions', 'subtask_ids', 'can_run_in_parallel'],
            },
          },
          wbs_tasks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                task_id: { type: Type.STRING },
                task_name: { type: Type.STRING },
                assigned_profession: { type: Type.STRING },
                department: { type: Type.STRING },
                parallel_track: { type: Type.STRING },
                objective: { type: Type.STRING },
                required_inputs: { type: Type.ARRAY, items: { type: Type.STRING } },
                dependencies: { type: Type.ARRAY, items: { type: Type.STRING } },
                execution_method: { type: Type.STRING },
                expected_output: { type: Type.STRING },
                verification_method: { type: Type.STRING },
                completion_criteria: { type: Type.STRING },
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
            type: Type.OBJECT,
            properties: {
              technology_integrations: { type: Type.ARRAY, items: { type: Type.STRING } },
              energy_and_efficiency: { type: Type.ARRAY, items: { type: Type.STRING } },
              sustainability_opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['technology_integrations', 'energy_and_efficiency', 'sustainability_opportunities'],
          },
          innovation_lab: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                innovation_name: { type: Type.STRING },
                problem_addressed: { type: Type.STRING },
                concept: { type: Type.STRING },
                working_principle: { type: Type.STRING },
                required_technologies: { type: Type.ARRAY, items: { type: Type.STRING } },
                implementation_method: { type: Type.STRING },
                expected_benefits: { type: Type.ARRAY, items: { type: Type.STRING } },
                limitations: { type: Type.ARRAY, items: { type: Type.STRING } },
                feasibility: { type: Type.STRING },
                validation_requirements: { type: Type.STRING },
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
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scenario_id: { type: Type.STRING },
                condition_type: { type: Type.STRING },
                conditions: { type: Type.STRING },
                assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                expected_behavior: { type: Type.STRING },
                potential_failure: { type: Type.STRING },
                impact: { type: Type.STRING },
                mitigation: { type: Type.STRING },
                validation_method: { type: Type.STRING },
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
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                tier: { type: Type.STRING },
                title: { type: Type.STRING },
                summary: { type: Type.STRING },
                feasibility_score: { type: Type.INTEGER },
                performance_score: { type: Type.INTEGER },
                cost_efficiency_score: { type: Type.INTEGER },
                energy_efficiency_score: { type: Type.INTEGER },
                complexity: { type: Type.STRING },
                risks: { type: Type.ARRAY, items: { type: Type.STRING } },
                scalability: { type: Type.STRING },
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
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                source: { type: Type.STRING },
                source_type: { type: Type.STRING },
                relation: { type: Type.STRING },
                target: { type: Type.STRING },
                target_type: { type: Type.STRING },
              },
              required: ['source', 'source_type', 'relation', 'target', 'target_type'],
            },
          },
          audit_report: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                perspective: { type: Type.STRING },
                finding: { type: Type.STRING },
                severity: { type: Type.STRING },
                evidence: { type: Type.STRING },
                technical_implications: { type: Type.STRING },
                recommended_correction: { type: Type.STRING },
                verification_status: { type: Type.STRING },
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
            type: Type.OBJECT,
            properties: {
              workflow_efficiency: { type: Type.STRING },
              missing_capabilities_detected: { type: Type.ARRAY, items: { type: Type.STRING } },
              parallelization_opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
              output_compatibility: { type: Type.STRING },
              justified_improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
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
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                decision_id: { type: Type.STRING },
                description: { type: Type.STRING },
                alternatives_considered: { type: Type.ARRAY, items: { type: Type.STRING } },
                selected_option: { type: Type.STRING },
                selection_criteria: { type: Type.STRING },
                evidence_classification: { type: Type.STRING },
                supporting_evidence: { type: Type.STRING },
                assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                risks: { type: Type.ARRAY, items: { type: Type.STRING } },
                responsible_role: { type: Type.STRING },
                review_status: { type: Type.STRING },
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
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                deliverable: { type: Type.STRING },
                status: { type: Type.STRING },
                owner_role: { type: Type.STRING },
                notes: { type: Type.STRING },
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

  const raw = JSON.parse((response.text ?? '{}').trim());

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
