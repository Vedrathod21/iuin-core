import { MessageType, UICPMessage } from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 12)}`;
}

const seenMessageIds = new Set<string>();

export function validateEnvelope(
  data: any,
  options?: { checkReplay?: boolean }
): { valid: boolean; errors: string[]; error_code?: string } {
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

  if (options?.checkReplay && data.message_id) {
    if (seenMessageIds.has(String(data.message_id))) {
      errors.push(`Duplicate message_id detected (replay rejected): ${data.message_id}`);
      errorCode = errorCode || 'DUPLICATE_MESSAGE';
    } else if (errors.length === 0) {
      seenMessageIds.add(String(data.message_id));
      if (seenMessageIds.size > 2000) {
        seenMessageIds.clear();
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    ...(errorCode ? { error_code: errorCode } : {}),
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
  const taskId = generateId('task');
  return {
    protocol: 'UICP',
    protocol_version: '0.1',
    message_id: generateId('msg'),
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
}

export function createResultMessage(
  sourceNodeId: string,
  targetNodeId: string,
  taskId: string,
  result: Record<string, any>,
  status: string = 'completed',
  correlationId?: string | null
): UICPMessage {
  return {
    protocol: 'UICP',
    protocol_version: '0.1',
    message_id: generateId('msg'),
    message_type: MessageType.RESULT_SUBMITTED,
    timestamp: new Date().toISOString(),
    correlation_id: correlationId || taskId,
    source_node_id: sourceNodeId,
    target_node_id: targetNodeId,
    payload: {
      result_id: generateId('result'),
      task_id: taskId,
      execution_id: generateId('exec'),
      status,
      result,
    },
    security_context: {
      classification: 'public',
      permissions: ['execute', 'submit_result'],
    },
  };
}
