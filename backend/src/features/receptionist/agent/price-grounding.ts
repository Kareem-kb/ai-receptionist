import type { AIMessage, BaseMessage } from '@langchain/core/messages';
import type { PatientLanguage } from './formatting.js';
import {
  getEffectiveSalesIntent,
  getUnmatchedServiceClarificationQuery,
  hasBroadOfferIntent,
  hasContextualSalesModifier,
  hasOfferIntent,
  hasPriceIntent,
  isContextualSalesFollowUp,
  isServiceChoiceOfferFollowUp,
  isServiceChoicePriceFollowUp,
  isServiceChoiceSalesFollowUp,
  isUnmatchedServiceSalesFollowUp,
} from './pricing-intent.js';
import {
  renderActivePromotionsReply,
  renderGroundedSalesReply,
  renderSafetyReply,
} from './pricing-renderer.js';
import {
  getLatestActivePromotionList,
  getLatestCarePreflight,
  getLatestServiceResolution,
  hasCurrentActivePromotionListResult,
  hasCurrentResolveServiceResult,
} from './pricing-results.js';

export {
  hasBroadOfferIntent,
  hasContextualSalesModifier,
  hasOfferIntent,
  hasPriceIntent,
  isContextualSalesFollowUp,
  isServiceChoiceOfferFollowUp,
  isServiceChoicePriceFollowUp,
  isServiceChoiceSalesFollowUp,
  isUnmatchedServiceSalesFollowUp,
};

export const getSalesResolutionToolRequirements = (messages: readonly BaseMessage[]) => {
  const intent = getEffectiveSalesIntent(messages);
  return {
    // A discount is meaningless without the base price, so a named-service offer
    // question also needs pricing fetched even without an explicit price intent.
    includePricing: intent.price || intent.offer,
    includeOffers: intent.offer,
    queryOverride: getUnmatchedServiceClarificationQuery(messages),
  };
};

export const shouldForceActivePromotionList = (messages: readonly BaseMessage[]): boolean => {
  const intent = getEffectiveSalesIntent(messages);
  if (!intent.offer || !intent.broadOffer) return false;
  const preflight = getLatestCarePreflight(messages);
  if (
    preflight?.suppressPricing === true ||
    preflight?.suppressOffers === true ||
    preflight?.urgency === 'emergency'
  )
    return false;
  return !hasCurrentActivePromotionListResult(messages);
};

export const requirePriceResolutionToolArguments = (
  message: AIMessage,
  required: boolean,
  requirements: {
    includePricing: boolean;
    includeOffers: boolean;
    queryOverride?: string;
  }
): AIMessage => {
  if (!required) return message;
  for (const toolCall of message.tool_calls ?? []) {
    if (toolCall.name !== 'resolve_service') continue;
    toolCall.args = {
      ...toolCall.args,
      ...(requirements.queryOverride ? { query: requirements.queryOverride } : {}),
      includePricing: requirements.includePricing,
      includeOffers: requirements.includeOffers,
      serviceId: toolCall.args.serviceId ?? null,
      department: toolCall.args.department ?? null,
    };
  }
  return message;
};

export const shouldForcePriceResolution = (messages: readonly BaseMessage[]): boolean => {
  const intent = getEffectiveSalesIntent(messages);
  if (!intent.price && !intent.offer) return false;
  if (intent.offer && intent.broadOffer) return false;
  const preflight = getLatestCarePreflight(messages);
  if (preflight?.suppressPricing === true || preflight?.urgency === 'emergency') return false;
  return !hasCurrentResolveServiceResult(messages);
};

export const groundPriceReply = (
  draft: string,
  messages: readonly BaseMessage[],
  language: PatientLanguage
): string => {
  const localizedLanguage = language === 'ar' ? 'ar' : 'en';
  const preflight = getLatestCarePreflight(messages);
  const safetyReply = renderSafetyReply(preflight, localizedLanguage);
  if (preflight?.urgency === 'emergency' || preflight?.suppressPricing === true) {
    return safetyReply ?? draft;
  }

  const intent = getEffectiveSalesIntent(messages);
  if (!intent.price && !intent.offer) return safetyReply ?? draft;

  const grounded =
    intent.offer && intent.broadOffer
      ? renderActivePromotionsReply({
          result: getLatestActivePromotionList(messages),
          intent,
          language: localizedLanguage,
        })
      : renderGroundedSalesReply({
          resolution: getLatestServiceResolution(messages),
          intent,
          language: localizedLanguage,
        });
  return safetyReply ? `${safetyReply}\n\n${grounded}` : grounded;
};
