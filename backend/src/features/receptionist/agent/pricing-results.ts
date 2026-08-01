import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';

export interface CarePreflight {
  urgency?: 'emergency' | 'urgent' | 'routine';
  suppressPricing?: boolean;
  suppressOffers?: boolean;
  redFlagDetected?: boolean;
  escalation?: string;
  guidance?: string;
  approvedGuidance?: string[];
}

export interface ServiceResolution {
  matchStatus?: 'matched' | 'ambiguous' | 'not_found';
  candidates?: Array<{
    serviceId: string;
    title: string;
    categoryName?: string;
  }>;
  service?: {
    serviceId?: string;
    title?: string;
    description?: string | null;
    categoryName?: string;
    price?: number;
    currency?: string;
    durationMinutes?: number;
  };
  packageComponents?: Array<{
    serviceId?: string;
    title: string;
    quantity: number;
  }>;
  promotions?: Array<{
    promotionId?: string;
    title: string;
    description?: string | null;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
  }>;
  clinicalRules?: Array<{
    ruleId?: string;
    ruleType: string;
    ruleText?: string | null;
    ruleData?: Record<string, unknown>;
  }>;
}

export interface ActivePromotionList {
  currency?: string;
  promotions?: Array<{
    promotionId?: string;
    title: string;
    description?: string | null;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    services?: Array<{
      serviceId?: string;
      title: string;
    }>;
  }>;
}

const carePreflightPrefix = '[Deterministic Care Preflight] ';

const latestHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

const messageText = (message: BaseMessage | undefined): string =>
  typeof message?.content === 'string' ? message.content : '';

const recordValue = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const unwrapServiceResolution = (value: string): ServiceResolution | undefined => {
  try {
    const parsed = recordValue(JSON.parse(value));
    if (!parsed) return undefined;
    if (parsed.ok === false) return undefined;
    const data = recordValue(parsed.data) ?? parsed;
    return data as ServiceResolution;
  } catch {
    return undefined;
  }
};

export const unwrapActivePromotionList = (value: string): ActivePromotionList | undefined => {
  try {
    const parsed = recordValue(JSON.parse(value));
    if (!parsed || parsed.ok === false) return undefined;
    const data = recordValue(parsed.data) ?? parsed;
    return data as ActivePromotionList;
  } catch {
    return undefined;
  }
};

export const getLatestCarePreflight = (
  messages: readonly BaseMessage[]
): CarePreflight | undefined => {
  const humanIndex = latestHumanIndex(messages);
  for (let index = humanIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!(message instanceof SystemMessage) && message._getType() !== 'system') break;
    const content = messageText(message);
    if (!content.startsWith(carePreflightPrefix)) continue;
    try {
      return recordValue(JSON.parse(content.slice(carePreflightPrefix.length))) as
        CarePreflight | undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
};

const isResolveServiceMessage = (message: BaseMessage): message is ToolMessage =>
  (message instanceof ToolMessage || message._getType() === 'tool') &&
  (message as ToolMessage & { name?: string }).name === 'resolve_service';

const isActivePromotionListMessage = (message: BaseMessage): message is ToolMessage =>
  (message instanceof ToolMessage || message._getType() === 'tool') &&
  (message as ToolMessage & { name?: string }).name === 'list_active_promotions';

export const hasCurrentResolveServiceResult = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  return humanIndex >= 0 && messages.slice(humanIndex + 1).some(isResolveServiceMessage);
};

export const hasCurrentActivePromotionListResult = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  return humanIndex >= 0 && messages.slice(humanIndex + 1).some(isActivePromotionListMessage);
};

export const getLatestServiceResolution = (
  messages: readonly BaseMessage[]
): ServiceResolution | undefined => {
  const humanIndex = latestHumanIndex(messages);
  let callIds = new Set<string>();
  let callIndex = -1;
  for (let index = messages.length - 1; index > humanIndex; index -= 1) {
    const message = messages[index];
    if (!(message instanceof AIMessage) && message._getType() !== 'ai') continue;
    const calls = ((message as AIMessage).tool_calls ?? []).filter(
      (call) => call.name === 'resolve_service' && typeof call.id === 'string'
    );
    if (!calls.length) continue;
    callIds = new Set(calls.map((call) => call.id as string));
    callIndex = index;
    break;
  }
  if (callIndex < 0) return undefined;

  for (let index = callIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (!isResolveServiceMessage(message)) continue;
    const callId = (message as ToolMessage & { tool_call_id?: string }).tool_call_id;
    if (!callId || !callIds.has(callId)) continue;
    return unwrapServiceResolution(messageText(message));
  }
  return undefined;
};

export const getLatestActivePromotionList = (
  messages: readonly BaseMessage[]
): ActivePromotionList | undefined => {
  const humanIndex = latestHumanIndex(messages);
  let callIds = new Set<string>();
  let callIndex = -1;
  for (let index = messages.length - 1; index > humanIndex; index -= 1) {
    const message = messages[index];
    if (!(message instanceof AIMessage) && message._getType() !== 'ai') continue;
    const calls = ((message as AIMessage).tool_calls ?? []).filter(
      (call) => call.name === 'list_active_promotions' && typeof call.id === 'string'
    );
    if (!calls.length) continue;
    callIds = new Set(calls.map((call) => call.id as string));
    callIndex = index;
    break;
  }
  if (callIndex < 0) return undefined;

  for (let index = callIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (!isActivePromotionListMessage(message)) continue;
    const callId = (message as ToolMessage & { tool_call_id?: string }).tool_call_id;
    if (!callId || !callIds.has(callId)) continue;
    return unwrapActivePromotionList(messageText(message));
  }
  return undefined;
};
