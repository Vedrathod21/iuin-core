import { MessageType, UICPMessage } from './types.js';
import { getDb } from './storage.js';
import { secureId, signPayloadHmac, verifyPayloadHmac } from './security.js';
import {
  getActiveNodeSigningMaterial,
  signCanonicalWithEd25519,
  verifyNodeEd25519Signature,
} from './uicpKeys.js';

const MAX_REPLAY_WINDOW = 5000;

export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalStringify(item)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',') + '}';
}

function buildUnsignedEnvelope(data: any) {
  return {
    protocol: data.protocol,
    protocol_version: data.protocol_version,
    message_id: data.message_id,
    message_type: data.message_type,
    timestamp: data.timestamp,
    source_node_id: data.source_node_id,
    target_node_id: data.target_node_id ?? null,
    payload: data.payload ?? {},
  };
}

export function recordSeenMessageId(messageId: string): boolean {
  const db = getDb();
  const existing = db.prepare('SELECT message_id FROM uicp_seen WHERE message_id = ?').get(messageId);
  if (existing) {
    return false;
  }
  db.prepare('INSERT INTO uicp_seen (message_id, seen_at) VALUES (?, ?)').run(
    messageId,
    new Date().toISOString()
  );

  // Bounded FIFO eviction — keeps most recent MAX_REPLAY_WINDOW IDs instead of wiping all
  const countRow = db.prepare('SELECT COUNT(*) as c FROM uicp_seen').get() as { c: number };
  if (countRow && countRow.c > MAX_REPLAY_WINDOW) {
    const excess = countRow.c - MAX_REPLAY_WINDOW;
    db.prepare(
      'DELETE FROM uicp_seen WHERE seq IN (SELECT seq FROM uicp_seen ORDER BY seq ASC LIMIT ?)'
    ).run(excess);
  }
  return true;
}

export function validateEnvelope(
  data: any,
  options?: {
    checkReplay?: boolean;
    verifySignature?: boolean;
    verifyTimestamp?: boolean;
    maxAgeSeconds?: number;
    requireEd25519?: boolean;
  }
): {
  valid: boolean;
  errors: string[];
  error_code?: string;
  signature_valid?: boolean;
  signature_alg?: string;
  key_id?: string;
} {
  const errors: string[] = [];
  let errorCode: string | undefined;

  if (!data || typeof data !== 'object') {
    return { valid: false, errors: ['Message must be a non-null object'], error_code: 'INVALID_MESSAGE' };
  }

  const required = ['protocol', 'protocol_version', 'message_id', 'message_type', 'source_node_id'];
  for (const field of required) {
    if (!data[field]) {
      errors.push(`Missing required field: ${field}`);
      errorCode = errorCode || 'INVALID_MESSAGE';
    }
  }

  if (data.protocol !== 'UICP') {
    errors.push("protocol must be 'UICP'");
    errorCode = errorCode || 'INVALID_MESSAGE';
  }

  if (data.protocol_version !== '0.1' && data.protocol_version !== '0.2') {
    errors.push(`Unsupported protocol_version: ${data.protocol_version}`);
    errorCode = errorCode || 'UNSUPPORTED_VERSION';
  }

  if (!Object.values(MessageType).includes(data.message_type)) {
    errors.push(`Unknown message_type: ${data.message_type}`);
    errorCode = errorCode || 'INVALID_MESSAGE';
  }

  if (data.timestamp && Number.isNaN(Date.parse(data.timestamp))) {
    errors.push(`Invalid ISO-8601 timestamp: ${data.timestamp}`);
    errorCode = errorCode || 'INVALID_MESSAGE';
  }

  if ((options?.verifyTimestamp || options?.checkReplay) && data.timestamp && !Number.isNaN(Date.parse(data.timestamp))) {
    const maxAgeMs = Math.max(5, options?.maxAgeSeconds ?? 300) * 1000;
    const msgTime = Date.parse(data.timestamp);
    const now = Date.now();
    if (now - msgTime > maxAgeMs || msgTime - now > 60_000) {
      errors.push(`UICP envelope timestamp outside allowed freshness window (${Math.round(maxAgeMs / 1000)}s)`);
      errorCode = errorCode || 'STALE_MESSAGE';
    }
  }

  let signatureValid: boolean | undefined;
  let signatureAlg: string | undefined = data.security_context?.signature_alg;
  let verifiedKeyId: string | undefined = data.security_context?.key_id;

  const hasSig = Boolean(data.security_context?.signature);
  if (hasSig || options?.verifySignature || options?.requireEd25519) {
    const unsigned = buildUnsignedEnvelope(data);
    const alg = String(data.security_context?.signature_alg || (options?.requireEd25519 ? 'Ed25519' : 'HMAC-SHA256'));
    signatureAlg = alg;

    if (options?.requireEd25519 && alg !== 'Ed25519') {
      signatureValid = false;
      errors.push(`Ed25519 signature required for federated UICP 0.2 verification (received '${alg}')`);
      errorCode = errorCode || 'INVALID_SIGNATURE_ALG';
    } else if (alg === 'Ed25519') {
      const check = verifyNodeEd25519Signature({
        source_node_id: String(data.source_node_id || ''),
        key_id: data.security_context?.key_id,
        canonical_payload: canonicalStringify(unsigned),
        signature_base64: String(data.security_context?.signature || ''),
      });
      signatureValid = check.valid;
      if (check.key_id) verifiedKeyId = check.key_id;
      if (!check.valid) {
        errors.push(check.reason || 'Invalid UICP Ed25519 signature');
        errorCode = errorCode || check.error_code || 'INVALID_SIGNATURE';
      }
    } else {
      signatureValid = verifyPayloadHmac(unsigned, data.security_context?.signature || '');
      if (!signatureValid) {
        errors.push('Invalid UICP HMAC signature');
        errorCode = errorCode || 'INVALID_SIGNATURE';
      }
    }
  }

  if (options?.checkReplay && data.message_id && errors.length === 0) {
    const inserted = recordSeenMessageId(String(data.message_id));
    if (!inserted) {
      errors.push(`Duplicate message_id detected (replay rejected): ${data.message_id}`);
      errorCode = errorCode || 'DUPLICATE_MESSAGE';
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    ...(errorCode ? { error_code: errorCode } : {}),
    ...(signatureValid !== undefined ? { signature_valid: signatureValid } : {}),
    ...(signatureAlg ? { signature_alg: signatureAlg } : {}),
    ...(verifiedKeyId ? { key_id: verifiedKeyId } : {}),
  };
}

export function signEnvelope(
  msg: UICPMessage,
  options?: {
    algorithm?: 'HMAC-SHA256' | 'Ed25519';
    key_id?: string;
    private_key_pem?: string;
    tenant_id?: string;
  }
): UICPMessage {
  const alg = options?.algorithm || 'HMAC-SHA256';
  if (alg === 'Ed25519') {
    const upgradedMsg: UICPMessage = {
      ...msg,
      protocol_version: '0.2',
      timestamp: msg.timestamp || new Date().toISOString(),
    };
    const unsigned = buildUnsignedEnvelope(upgradedMsg);
    const canonical = canonicalStringify(unsigned);

    let privatePem = options?.private_key_pem;
    let keyId = options?.key_id;
    if (!privatePem) {
      const material = getActiveNodeSigningMaterial(
        upgradedMsg.source_node_id,
        options?.tenant_id || 'default',
        keyId
      );
      if (!material || !material.private_key_pem) {
        throw new Error(
          `No managed Ed25519 private key available for node '${upgradedMsg.source_node_id}'; supply private_key_pem or provision a node key first.`
        );
      }
      privatePem = material.private_key_pem;
      keyId = material.key.key_id;
    }

    const signature = signCanonicalWithEd25519(canonical, privatePem);
    return {
      ...upgradedMsg,
      security_context: {
        ...upgradedMsg.security_context,
        signature,
        signature_alg: 'Ed25519',
        ...(keyId ? { key_id: keyId } : {}),
      } as any,
    };
  }

  const unsigned = buildUnsignedEnvelope(msg);
  return {
    ...msg,
    security_context: {
      ...msg.security_context,
      signature: signPayloadHmac(unsigned),
      signature_alg: 'HMAC-SHA256',
    } as any,
  };
}

export function createTaskRequest(
  sourceNodeId: string,
  targetNodeId: string | null | undefined,
  title: string,
  description: string,
  inputData?: Record<string, any>,
  constraints?: string[],
  correlationId?: string | null
): UICPMessage {
  const taskId = secureId('task');
  const msg: UICPMessage = {
    protocol: 'UICP',
    protocol_version: '0.1',
    message_id: secureId('msg'),
    message_type: MessageType.TASK_REQUEST,
    timestamp: new Date().toISOString(),
    correlation_id: correlationId || taskId,
    source_node_id: sourceNodeId,
    target_node_id: targetNodeId || null,
    payload: {
      task_id: taskId,
      title,
      description,
      input: inputData || {},
      constraints: constraints || [],
      expected_output: {
        format: 'structured_report',
        required_sections: ['findings', 'evidence', 'limitations', 'recommendations'],
      },
      execution: {
        priority: 'normal',
        timeout_seconds: 300,
        max_attempts: 2,
      },
    },
    security_context: {
      classification: 'public',
      permissions: ['execute', 'submit_result'],
    },
  };
  return signEnvelope(msg);
}

export function createResultMessage(
  sourceNodeId: string,
  targetNodeId: string,
  taskId: string,
  result: Record<string, any>,
  status: string = 'completed',
  correlationId?: string | null
): UICPMessage {
  const msg: UICPMessage = {
    protocol: 'UICP',
    protocol_version: '0.1',
    message_id: secureId('msg'),
    message_type: MessageType.RESULT_SUBMITTED,
    timestamp: new Date().toISOString(),
    correlation_id: correlationId || taskId,
    source_node_id: sourceNodeId,
    target_node_id: targetNodeId,
    payload: {
      result_id: secureId('result'),
      task_id: taskId,
      execution_id: secureId('exec'),
      status,
      result,
    },
    security_context: {
      classification: 'public',
      permissions: ['execute', 'submit_result'],
    },
  };
  return signEnvelope(msg);
}
