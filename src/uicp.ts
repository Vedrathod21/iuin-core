import { MessageType, UICPMessage } from './types.js';
import { getDb } from './storage.js';
import { secureId, signPayloadHmac, verifyPayloadHmac } from './security.js';

const MAX_REPLAY_WINDOW = 5000;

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
  options?: { checkReplay?: boolean; verifySignature?: boolean; verifyTimestamp?: boolean; maxAgeSeconds?: number }
): { valid: boolean; errors: string[]; error_code?: string; signature_valid?: boolean } {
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
  if (data.security_context?.signature || options?.verifySignature) {
    const unsigned = {
      protocol: data.protocol,
      protocol_version: data.protocol_version,
      message_id: data.message_id,
      message_type: data.message_type,
      timestamp: data.timestamp,
      source_node_id: data.source_node_id,
      target_node_id: data.target_node_id ?? null,
      payload: data.payload ?? {},
    };
    signatureValid = verifyPayloadHmac(unsigned, data.security_context?.signature || '');
    if (!signatureValid) {
      errors.push('Invalid UICP HMAC signature');
      errorCode = errorCode || 'INVALID_SIGNATURE';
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
  };
}

export function signEnvelope(msg: UICPMessage): UICPMessage {
  const unsigned = {
    protocol: msg.protocol,
    protocol_version: msg.protocol_version,
    message_id: msg.message_id,
    message_type: msg.message_type,
    timestamp: msg.timestamp,
    source_node_id: msg.source_node_id,
    target_node_id: msg.target_node_id ?? null,
    payload: msg.payload ?? {},
  };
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
