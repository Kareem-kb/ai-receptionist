export const getText = (content: unknown): string =>
  typeof content === 'string' ? content : JSON.stringify(content ?? '');

const KNOWN_AGENT_MODELS = ['gemini-3.8-flash', 'gpt-5.6-terra'] as const;

export const getModelName = (message: Record<string, unknown>): string => {
  const metadata = message.response_metadata as Record<string, unknown> | undefined;
  const value = metadata?.model_name ?? metadata?.model ?? metadata?.modelName;
  if (typeof value === 'string') {
    for (const known of KNOWN_AGENT_MODELS) {
      if (value.includes(known)) return known;
    }
    return value;
  }
  return KNOWN_AGENT_MODELS[0];
};

const numericUsage = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export const getUsage = (
  message: Record<string, unknown>
): { inputTokens: number; cachedInputTokens: number; outputTokens: number } => {
  const usage = message.usage_metadata as Record<string, unknown> | undefined;
  const inputDetails =
    (usage?.input_token_details as Record<string, unknown> | undefined) ??
    (usage?.inputTokenDetails as Record<string, unknown> | undefined);
  return {
    inputTokens: numericUsage(usage?.input_tokens ?? usage?.inputTokens),
    cachedInputTokens: numericUsage(
      inputDetails?.cache_read ?? inputDetails?.cacheRead ?? inputDetails?.cached_tokens
    ),
    outputTokens: numericUsage(usage?.output_tokens ?? usage?.outputTokens),
  };
};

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

const resultData = (parsed: Record<string, unknown>): Record<string, unknown> => {
  const data = parsed.data;
  return data && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : parsed;
};

export const toolFailed = (value: string): boolean => {
  const parsed = parseStructuredToolResult(value);
  if (parsed) return parsed.ok === false;
  return /(^|\b)(failed|error|system error|incorrect|expired|locked)(\b|:)/i.test(value);
};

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
  const data = resultData(parsed);
  const common: Record<string, unknown> = {
    source_authority: toolName,
    result_status: parsed.status ?? data.status ?? data.matchStatus,
  };
  if (toolName === 'check_availability') {
    return {
      ...common,
      availability_mode: data.mode,
      availability_scope: data.scope,
      appointment_type: data.appointmentType,
      choices_returned: Array.isArray(data.choices) ? data.choices.length : 0,
      operations_source: data.operationsSource,
    };
  }
  if (toolName === 'propose_appointment_action') {
    return { ...common, confirmation_state: parsed.status, action_type: data.actionType };
  }
  if (appointmentMutationTools.has(toolName)) {
    return { ...common, confirmation_state: parsed.ok === true ? 'consumed' : 'rejected' };
  }
  if (toolName === 'resolve_service') {
    const service =
      data.service && typeof data.service === 'object' && !Array.isArray(data.service)
        ? (data.service as Record<string, unknown>)
        : {};
    const promotions = Array.isArray(data.promotions)
      ? data.promotions.filter(
          (item): item is Record<string, unknown> =>
            item !== null && typeof item === 'object' && !Array.isArray(item)
        )
      : [];
    const clinicalRules = Array.isArray(data.clinicalRules)
      ? data.clinicalRules.filter(
          (item): item is Record<string, unknown> =>
            item !== null && typeof item === 'object' && !Array.isArray(item)
        )
      : [];
    return {
      ...common,
      service_id: service.serviceId,
      promotion_ids: promotions
        .map((promotion) => promotion.promotionId)
        .filter((id): id is string => typeof id === 'string'),
      clinical_rule_types: clinicalRules
        .map((rule) => rule.ruleType)
        .filter((type): type is string => typeof type === 'string'),
      match_status: data.matchStatus,
    };
  }
  if (toolName === 'list_active_promotions') {
    const promotions = Array.isArray(data.promotions)
      ? data.promotions.filter(
          (item): item is Record<string, unknown> =>
            item !== null && typeof item === 'object' && !Array.isArray(item)
        )
      : [];
    return {
      ...common,
      promotion_ids: promotions
        .map((promotion) => promotion.promotionId)
        .filter((id): id is string => typeof id === 'string'),
      choices_returned: promotions.length,
    };
  }
  if (toolName === 'find_qualified_doctors') {
    return {
      ...common,
      match_status: data.matchStatus,
      choices_returned: Array.isArray(data.doctors) ? data.doctors.length : 0,
    };
  }
  return common;
};

export const extractAppointmentId = (
  toolName: string | undefined,
  value: string,
  failed: boolean
): string | undefined => {
  if (failed || !toolName || !appointmentMutationTools.has(toolName)) return undefined;
  const parsed = parseStructuredToolResult(value);
  if (parsed) {
    const data = resultData(parsed);
    if (typeof data.appointmentId === 'string') return data.appointmentId;
  }
  return undefined;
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
