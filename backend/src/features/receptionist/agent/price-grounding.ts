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

// Currency markers a patient is likely to see, used only to detect that the
// model volunteered a figure. Deliberately conservative: it gates a rejection,
// and a false negative simply falls through to the existing behaviour.
const CURRENCY_AMOUNT_PATTERN =
  /(?:\b(?:sar|sr|usd|eur|aed|kwd)\b\s*[\d$€£]|[\d][\d.,]*\s*(?:sar\b|sr\b|ريال|ر\.?\s?س))/iu;

const quotesCurrencyAmount = (draft: string): boolean => CURRENCY_AMOUNT_PATTERN.test(draft);

const unverifiedPriceReply = (language: 'en' | 'ar'): string =>
  language === 'ar'
    ? 'للحصول على السعر المحدث، سأتحقق من قائمة الخدمات وأعود إليك بالتأكيد.'
    : "Let me check the current price list and confirm that for you.";

export const groundPriceReply = (
  draft: string,
  messages: readonly BaseMessage[],
  language: PatientLanguage
): string => {
  const localizedLanguage = language === 'ar' ? 'ar' : 'en';
  const preflight = getLatestCarePreflight(messages);
  const safetyReply = renderSafetyReply(preflight, localizedLanguage);
  if (preflight?.urgency === 'emergency' || preflight?.suppressPricing === true) {
    // Fail closed. Falling back to `draft` here would return exactly the
    // ungrounded model text this guard exists to suppress, whenever the preflight
    // carries no guidance string to render.
    return safetyReply ?? unverifiedPriceReply(localizedLanguage);
  }

  const intent = getEffectiveSalesIntent(messages);
  if (!intent.price && !intent.offer) {
    // No price intent was detected, so grounding was never engaged. If the draft
    // still quotes a money amount, that figure came from the model's own memory
    // and was never checked against the catalog. Never pass it through.
    if (quotesCurrencyAmount(draft)) return safetyReply ?? unverifiedPriceReply(localizedLanguage);
    return safetyReply ?? draft;
  }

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
