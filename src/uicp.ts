import { MessageType, UICPMessage } from './types.js';

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).substring(2, 12)}`;
}

export function validateEnvelope(data: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!data || typeof data !== 'object') {
    return { valid: false, errors: ['Message must be a non-null object'] };
  }

  const required = ['protocol', 'protocol_version', 'message_id', 'message_type', 'source_node_id'];
  for (const field of required) {
    if (!data[field]) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  if (data.protocol !== 'UICP') {
    errors.push("protocol must be 'UICP'");
  }

  if (data.protocol_version !== '0.1' && data.protocol_version !== '0.2') {
    errors.push(`Unsupported protocol_version: ${data.protocol_version}`);
  }

  if (!Object.values(MessageType).includes(data.message_type)) {
    errors.push(`Unknown message_type: ${data.message_type}`);
  }

  return {
    valid: errors.length === 0,
    errors,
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
