export interface AgentToolError {
  code: string;
  message: string;
  retryable: boolean;
}

export type AgentToolResult<T> =
  | {
      ok: true;
      status: string;
      data: T;
      metadata?: Record<string, unknown>;
    }
  | {
      ok: false;
      status: string;
      error: AgentToolError;
    };

const retryableStatuses = new Set([
  'provider_unavailable',
  'system_error',
  'tool_unavailable',
  'verification_start_failed',
]);

const safeMessages: Record<string, string> = {
  ambiguous_doctor: 'More than one doctor matched. Ask the patient to choose one.',
  booking_not_found_or_not_owned: 'The appointment was not found for this verified patient.',
  confirmation_required: 'A later explicit patient confirmation is required.',
  doctor_not_found: 'No matching bookable doctor was found.',
  invalid_date: 'The supplied date is invalid.',
  invalid_time: 'The supplied time is invalid.',
  missing_booking_fields: 'Required appointment details are missing.',
  missing_date: 'A date is required.',
  missing_date_or_time: 'A date and exact time are required.',
  mutation_failed: 'The appointment was not changed. Retry only after checking the current state.',
  proposal_failed: 'The appointment proposal could not be created.',
  service_not_approved: 'The selected service is not currently approved.',
  service_required: 'An approved service must be selected first.',
  slot_conflict: 'The selected slot is no longer available. Check availability again.',
  structured_authority_required: 'Use the authoritative structured tool for this request.',
  system_error: 'The requested information is temporarily unavailable.',
  tool_unavailable: 'The requested operation is temporarily unavailable.',
  verification_failed: 'The verification code could not be confirmed.',
  verification_not_configured: 'Phone verification is not currently configured.',
  verification_start_failed: 'Phone verification could not be started.',
};

const recordValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const toolSuccess = <T>(
  status: string,
  data: T,
  metadata?: Record<string, unknown>
): AgentToolResult<T> => ({
  ok: true,
  status,
  data,
  ...(metadata ? { metadata } : {}),
});

export const toolFailure = (
  status: string,
  options: Partial<AgentToolError> = {}
): AgentToolResult<never> => ({
  ok: false,
  status,
  error: {
    code: options.code ?? status,
    message:
      options.message ?? safeMessages[status] ?? 'The requested operation could not be completed.',
    retryable: options.retryable ?? retryableStatuses.has(status),
  },
});

export const normalizeToolResult = <T>(value: T): AgentToolResult<unknown> => {
  const record = recordValue(value);
  if (!record) return toolSuccess('completed', { value });

  if (
    typeof record.ok === 'boolean' &&
    typeof record.status === 'string' &&
    ('data' in record || 'error' in record)
  ) {
    return record as AgentToolResult<unknown>;
  }

  const status =
    typeof record.status === 'string'
      ? record.status
      : typeof record.matchStatus === 'string'
        ? record.matchStatus
        : 'completed';

  if (record.ok === false) return toolFailure(status);

  const data = { ...record };
  delete data.ok;
  delete data.status;
  return toolSuccess(status, data);
};

export const executeReceptionistTool = async <T>(
  toolName: string,
  operation: () => Promise<T> | T
): Promise<string> => {
  try {
    return JSON.stringify(normalizeToolResult(await operation()));
  } catch (error) {
    console.error(`[ReceptionistTool:${toolName}] execution failed`, {
      errorType: error instanceof Error ? error.name : 'UnknownError',
    });
    return JSON.stringify(toolFailure('tool_unavailable'));
  }
};
