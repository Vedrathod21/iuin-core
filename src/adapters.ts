import { getSettings } from './config.js';
import { executeModelWithGemini } from './gemini.js';
import { getModelHub } from './modelHub.js';
import { sanitizeUntrustedText, validateSafeHttpUrlWithDns, safeFetchExternal } from './security.js';
import { ModelResult } from './types.js';

export const MOCK_RESPONSES: Record<string, {
  findings: string[];
  risks: string[];
  recommendations: string[];
  limitations: string[];
}> = {
  'model-a': {
    findings: [
      'Multi-model collaboration reduces single-point failure risk.',
      'Task decomposition enables parallel execution across independent nodes.',
      'Evidence tracking is essential for reproducibility.',
    ],
    risks: [
      'Model agreement does not guarantee correctness.',
      'Latency variance across nodes can delay consensus.',
    ],
    recommendations: [
      'Implement independent verification before accepting consensus.',
      'Use capability-based routing for specialized subtasks.',
    ],
    limitations: [
      'Deterministic prototype output; switch to Gemini Live or configure external endpoints for dynamic inference.',
    ],
  },
  'model-b': {
    findings: [
      'Distributed orchestration improves scalability of intelligence networks.',
      'Cross-model comparison surfaces contradictions that single models miss.',
      'Human expert review remains critical for high-stakes decisions.',
    ],
    risks: [
      'Prompt injection can corrupt multi-agent pipelines.',
      'Resource exhaustion under concurrent load.',
    ],
    recommendations: [
      'Sandbox untrusted agent code.',
      'Record full provenance for every execution.',
    ],
    limitations: [
      'Limited to three-model prototype scope in deterministic mode.',
    ],
  },
  'model-c': {
    findings: [
      'Open-source protocols enable vendor-neutral collaboration.',
      'Knowledge graphs support long-term institutional memory.',
      'Standardised communication protocols are a prerequisite for interoperability.',
    ],
    risks: [
      'Protocol version skew can break node interoperability.',
      'Unverified knowledge pollution if models write unchecked claims.',
    ],
    recommendations: [
      'Version the UICP protocol strictly.',
      'Require evidence records before knowledge ingestion.',
    ],
    limitations: [
      'No live external research retrieval in deterministic prototype mode.',
    ],
  },
};

function parseModelResponse(nodeId: string, modelName: string, text: string, latencyMs: number): ModelResult {
  const sections: Record<string, string[]> = {
    findings: [],
    risks: [],
    recommendations: [],
    limitations: [],
  };
  let current: string | null = null;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    const upper = line.toUpperCase();
    if (upper.startsWith('FINDINGS')) {
      current = 'findings';
    } else if (upper.startsWith('RISKS')) {
      current = 'risks';
    } else if (upper.startsWith('RECOMMENDATIONS')) {
      current = 'recommendations';
    } else if (upper.startsWith('LIMITATIONS')) {
      current = 'limitations';
    } else if (line.startsWith('-') && current) {
      sections[current].push(line.replace(/^-\s*/, '').trim());
    }
  }

  return {
    node_id: nodeId,
    model_name: modelName,
    status: 'completed',
    findings: sections.findings.length > 0 ? sections.findings : ['No structured findings extracted.'],
    risks: sections.risks,
    recommendations: sections.recommendations,
    limitations: sections.limitations,
    raw_text: text,
    latency_ms: latencyMs,
  };
}

function estimateTokenCount(text: string): number {
  const chars = (text || '').trim().length;
  return chars > 0 ? Math.max(1, Math.ceil(chars / 4)) : 0;
}

export async function executeModel(
  nodeId: string,
  modelName: string,
  baseUrl: string,
  apiKey: string,
  title: string,
  question: string,
  context?: string,
  constraints: string[] = [],
  options?: {
    executionMode?: 'gemini' | 'mock' | 'external';
    professions?: string[];
    availableResources?: string;
    taskId?: string;
  }
): Promise<ModelResult> {
  const settings = getSettings();
  const startTime = Date.now();
  const mode = options?.executionMode || (settings.mock_mode ? 'mock' : 'external');
  const hub = getModelHub();

  const safeTitle = sanitizeUntrustedText(title, 300);
  const safeQuestion = sanitizeUntrustedText(question, 4000);
  const safeContext = context ? sanitizeUntrustedText(context, 4000) : undefined;
  const promptTokens = estimateTokenCount(`${safeTitle}\n${safeQuestion}\n${safeContext || ''}\n${constraints.join('\n')}`);

  if (mode === 'gemini') {
    const res = await executeModelWithGemini({
      nodeId,
      modelName,
      title: safeTitle,
      question: safeQuestion,
      context: safeContext,
      constraints,
      professions: options?.professions,
      availableResources: options?.availableResources,
    });
    const completionTokens = estimateTokenCount(
      [...(res.findings || []), ...(res.risks || []), ...(res.recommendations || []), res.raw_text || ''].join('\n')
    );
    const tel = hub.recordOutcome(nodeId, res.status === 'completed', res.latency_ms ?? 100, {
      taskId: options?.taskId,
      promptTokens,
      completionTokens,
      error: res.error || null,
    });
    res.prompt_tokens = promptTokens;
    res.completion_tokens = completionTokens;
    res.estimated_cost_usd = tel?.estimated_cost_usd ?? 0;
    return res;
  }

  if (mode === 'mock') {
    await new Promise((resolve) => setTimeout(resolve, 25));
    const data = MOCK_RESPONSES[nodeId] || MOCK_RESPONSES['model-a'];
    const latency = Date.now() - startTime;
    const completionTokens = estimateTokenCount(
      [...data.findings, ...data.risks, ...data.recommendations, ...data.limitations].join('\n')
    );
    const tel = hub.recordOutcome(nodeId, true, latency, {
      taskId: options?.taskId,
      promptTokens,
      completionTokens,
    });
    return {
      node_id: nodeId,
      model_name: `${modelName} (Deterministic Prototype)`,
      status: 'completed',
      findings: [...data.findings],
      risks: [...data.risks],
      recommendations: [...data.recommendations],
      limitations: [...data.limitations],
      raw_text: `[PROTOTYPE] Analysis of: ${safeTitle}`,
      latency_ms: latency,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      estimated_cost_usd: tel?.estimated_cost_usd ?? 0,
    };
  }

  // Real HTTP execution to OpenAI-compatible endpoint with DNS-resolved SSRF check
  const urlCheck = await validateSafeHttpUrlWithDns(baseUrl, { allowLocalhost: baseUrl.includes('localhost:11434') });
  if (!urlCheck.safe) {
    const errRes: ModelResult = {
      node_id: nodeId,
      model_name: modelName,
      status: 'failed',
      findings: [],
      risks: [],
      recommendations: [],
      limitations: [],
      error: `Blocked external endpoint URL: ${urlCheck.reason}`,
      latency_ms: Date.now() - startTime,
    };
    hub.recordOutcome(nodeId, false, errRes.latency_ms ?? 0, {
      taskId: options?.taskId,
      promptTokens,
      completionTokens: 0,
      error: errRes.error,
    });
    return errRes;
  }

  try {
    const parts = [`Title: ${safeTitle}`, `Question: ${safeQuestion}`];
    if (safeContext) parts.push(`Context: ${safeContext}`);
    if (constraints.length > 0) parts.push(`Constraints:\n- ${constraints.join('\n- ')}`);
    parts.push(
      'Return sections exactly as:\nFINDINGS:\n- item\nRISKS:\n- item\nRECOMMENDATIONS:\n- item\nLIMITATIONS:\n- item'
    );
    const prompt = parts.join('\n\n');

    const res = await safeFetchExternal(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      allowLocalhost: baseUrl.includes('localhost:11434'),
      timeoutMs: settings.request_timeout_seconds * 1000,
      maxRedirects: 0,
      init: {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelName,
          messages: [
            {
              role: 'system',
              content:
                'You are an independent research intelligence node in the Infinity Universal Intelligence Network (IUIN). Respond with structured findings, risks, recommendations and limitations. Be concise and factual.',
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.3,
          max_tokens: 800,
        }),
      },
    });

    if (!res.ok) {
      throw new Error(`Endpoint returned HTTP ${res.status}: ${res.statusText}`);
    }

    const json = (await res.json()) as any;
    const text = json.choices?.[0]?.message?.content || '';
    const latency = Date.now() - startTime;
    const realPromptTokens = Number(json.usage?.prompt_tokens || promptTokens);
    const realCompletionTokens = Number(json.usage?.completion_tokens || estimateTokenCount(text));
    const tel = hub.recordOutcome(nodeId, true, latency, {
      taskId: options?.taskId,
      promptTokens: realPromptTokens,
      completionTokens: realCompletionTokens,
    });
    const parsed = parseModelResponse(nodeId, modelName, text, latency);
    parsed.prompt_tokens = realPromptTokens;
    parsed.completion_tokens = realCompletionTokens;
    parsed.estimated_cost_usd = tel?.estimated_cost_usd ?? 0;
    return parsed;
  } catch (err: any) {
    const latency = Date.now() - startTime;
    const errMsg = err.message || String(err);
    hub.recordOutcome(nodeId, false, latency, {
      taskId: options?.taskId,
      promptTokens,
      completionTokens: 0,
      error: errMsg,
    });
    return {
      node_id: nodeId,
      model_name: modelName,
      status: 'failed',
      findings: [],
      risks: [],
      recommendations: [],
      limitations: [],
      error: errMsg,
      latency_ms: latency,
    };
  }
}

export function buildAdapters(): Array<{
  nodeId: string;
  modelName: string;
  baseUrl: string;
  apiKey: string;
}> {
  const settings = getSettings();
  return [
    {
      nodeId: 'model-a',
      modelName: settings.model_a_name,
      baseUrl: settings.model_a_base_url,
      apiKey: settings.model_a_api_key,
    },
    {
      nodeId: 'model-b',
      modelName: settings.model_b_name,
      baseUrl: settings.model_b_base_url,
      apiKey: settings.model_b_api_key,
    },
    {
      nodeId: 'model-c',
      modelName: settings.model_c_name,
      baseUrl: settings.model_c_base_url,
      apiKey: settings.model_c_api_key,
    },
  ];
}
