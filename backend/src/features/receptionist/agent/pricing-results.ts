import { AIMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { isToolMessageNamed, latestHumanIndex, messageText, recordValue } from '../message-scan.js';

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

const hasCurrentToolResult = (messages: readonly BaseMessage[], toolName: string): boolean => {
  const humanIndex = latestHumanIndex(messages);
  return (
    humanIndex >= 0 &&
    messages.slice(humanIndex + 1).some((message) => isToolMessageNamed(message, toolName))
  );
};

/**
 * Finds the tool result belonging to the most recent call of `toolName` made
 * after the latest patient turn, so a result can never be borrowed from a
 * different call in the same turn.
 */
const latestToolResult = <T>(
  messages: readonly BaseMessage[],
  toolName: string,
  unwrap: (value: string) => T | undefined
): T | undefined => {
  const humanIndex = latestHumanIndex(messages);
  let callIds = new Set<string>();
  let callIndex = -1;
  for (let index = messages.length - 1; index > humanIndex; index -= 1) {
    const message = messages[index];
    if (!(message instanceof AIMessage) && message._getType() !== 'ai') continue;
    const calls = ((message as AIMessage).tool_calls ?? []).filter(
      (call) => call.name === toolName && typeof call.id === 'string'
    );
    if (!calls.length) continue;
    callIds = new Set(calls.map((call) => call.id as string));
    callIndex = index;
    break;
  }
  if (callIndex < 0) return undefined;

  for (let index = callIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (!isToolMessageNamed(message, toolName)) continue;
    const callId = (message as ToolMessage & { tool_call_id?: string }).tool_call_id;
    if (!callId || !callIds.has(callId)) continue;
    return unwrap(messageText(message));
  }
  return undefined;
};

export const hasCurrentResolveServiceResult = (messages: readonly BaseMessage[]): boolean =>
  hasCurrentToolResult(messages, 'resolve_service');

export const hasCurrentActivePromotionListResult = (messages: readonly BaseMessage[]): boolean =>
  hasCurrentToolResult(messages, 'list_active_promotions');

export const getLatestServiceResolution = (
  messages: readonly BaseMessage[]
): ServiceResolution | undefined =>
  latestToolResult(messages, 'resolve_service', unwrapServiceResolution);

export const getLatestActivePromotionList = (
  messages: readonly BaseMessage[]
): ActivePromotionList | undefined =>
  latestToolResult(messages, 'list_active_promotions', unwrapActivePromotionList);
