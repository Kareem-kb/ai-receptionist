export const getText = (content: unknown): string =>
  typeof content === 'string' ? content : JSON.stringify(content ?? '');

export const getModelName = (message: Record<string, unknown>): string => {
  const metadata = message.response_metadata as Record<string, unknown> | undefined;
  const value = metadata?.model_name ?? metadata?.model ?? metadata?.modelName;
  if (typeof value === 'string') return value.includes('gpt-5.4-mini') ? 'gpt-5.4-mini' : value;
  return 'gpt-5.4-mini';
};

export const getUsage = (
  message: Record<string, unknown>
): { inputTokens: number; outputTokens: number } => {
  const usage = message.usage_metadata as Record<string, unknown> | undefined;
  return {
    inputTokens: Number(usage?.input_tokens ?? usage?.inputTokens ?? 0) || 0,
    outputTokens: Number(usage?.output_tokens ?? usage?.outputTokens ?? 0) || 0,
  };
};

export const toolFailed = (value: string): boolean =>
  /(^|\b)(failed|error|system error|incorrect|expired|locked)(\b|:)/i.test(value);

export const parseStructuredToolResult = (value: string): Record<string, unknown> | undefined => {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const catalogToolNames = new Set([
  'resolve_service',
  'find_qualified_doctors',
  'get_service_sales_options',
  'get_care_guidance',
  'get_doctor_routing_options',
]);

export const appointmentMutationTools = new Set([
  'book_appointment',
  'cancel_appointment',
  'reschedule_appointment',
]);

export const extractSafeCatalogMetadata = (
  toolName: string | undefined,
  value: string
): Record<string, unknown> | undefined => {
  if (!toolName) return undefined;
  const parsed = parseStructuredToolResult(value);
  if (!parsed) return { parse_status: 'invalid_json' };
  const common: Record<string, unknown> = {
    source_authority: toolName,
    result_status: parsed.status ?? parsed.matchStatus,
  };
  if (toolName === 'check_availability') {
    return {
      ...common,
      availability_mode: parsed.mode,
      availability_scope: parsed.scope,
      appointment_type: parsed.appointmentType,
      choices_returned: Array.isArray(parsed.choices) ? parsed.choices.length : 0,
      operations_source: parsed.operationsSource,
    };
  }
  if (toolName === 'propose_appointment_action') {
    return { ...common, confirmation_state: parsed.status, action_type: parsed.actionType };
  }
  if (appointmentMutationTools.has(toolName)) {
    return { ...common, confirmation_state: parsed.ok === true ? 'consumed' : 'rejected' };
  }
  if (!catalogToolNames.has(toolName)) return common;
  const tracking =
    parsed.tracking && typeof parsed.tracking === 'object'
      ? (parsed.tracking as Record<string, unknown>)
      : {};
  return {
    ...common,
    service_id: tracking.serviceId,
    price_version_id: tracking.priceVersionId,
    price_version_ids: tracking.priceVersionIds,
    offer_id: tracking.offerId,
    offer_ids: tracking.offerIds,
    approval_status: tracking.approvalStatus,
    benchmark_used: tracking.benchmarkUsed,
    safety_level: tracking.safetyLevel ?? parsed.safetyLevel,
    guidance_card_id: parsed.guidanceCardId,
    match_status: parsed.matchStatus,
    catalog_version: tracking.catalogVersion,
  };
};

export const extractAppointmentId = (
  toolName: string | undefined,
  value: string,
  failed: boolean
): string | undefined => {
  if (failed || !toolName || !appointmentMutationTools.has(toolName)) return undefined;
  const parsed = parseStructuredToolResult(value);
  if (typeof parsed?.appointmentId === 'string') return parsed.appointmentId;
  return value.match(
    /\b(?:appointment|booking) id:\s*([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\b/i
  )?.[1];
};

export const runNoncriticalAnalytics = async <T>(
  operation: string,
  callback: () => Promise<T>
): Promise<T | undefined> => {
  try {
    return await callback();
  } catch (error) {
    console.error(
      `[Analytics] ${operation} failed; customer processing will continue:`,
      error instanceof Error ? error.name : 'unknown error'
    );
    return undefined;
  }
};
