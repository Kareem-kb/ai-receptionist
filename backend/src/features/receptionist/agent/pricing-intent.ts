import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { hasServiceDiscoveryIntent } from './service-discovery.js';
import { unwrapServiceResolution } from './pricing-results.js';

const englishExplicitPriceIntent =
  /\b(?:price|prices|pricing|cost|costs|fee|fees|charge|charges|riyals?|sar)\b|\bamount\s+(?:due|payable|charged|to\s+pay)\b|\b(?:what|how\s+much)\s+(?:do|would|will|should|can)?\s*(?:i|we)?\s*pay\b|\b(?:covered\s+by\s+insurance|does\s+(?:my\s+)?insurance\s+cover)\b/iu;
const arabicPriceIntent =
  /(?:^|[\s،؛؟?])(?:السعر|سعر|الأسعار|الاسعار|أسعار|اسعار|تكلفة|التكلفة|تكلف|يكلف|رسوم|الرسوم|قيمة|القيمة|المبلغ|مبلغ|ريال|ريالات|بكم|بكام)(?=$|[\s،؛؟?])|كم\s+(?:أدفع|ادفع|ندفع|سعر(?:ها|ه|هم)?|تكلفت(?:ها|ه|هم)?)|(?:يغطيها|يغطي|مغطاة|مغطى)\s+التأمين|التأمين\s+(?:يغطي|يشمل)/u;
const arabicImplicitPriceIntent =
  /(?:^|[\s،؛؟?])كم\s+(?:التنظيف|تنظيف|الكشف|كشف|الاستشارة|الاستشاره|استشارة|استشاره|الفحص|فحص|التحليل|تحليل|الأشعة|الاشعة|أشعة|اشعة)(?=$|[\s،؛؟?])|(?:التنظيف|تنظيف|الكشف|كشف|الاستشارة|الاستشاره|استشارة|استشاره|الفحص|فحص|التحليل|تحليل|الأشعة|الاشعة|أشعة|اشعة)\s+كم(?=$|[\s،؛؟?])/u;
const englishOfferIntent =
  /\b(?:offer|offers|promotion|promotions|promo|promos|discount|discounts|deal|deals)\b/iu;
const arabicOfferIntent =
  /(?:^|[\s،؛؟?])(?:ال)?(?:عرض|عروض|خصم|خصومات|تخفيض|تخفيضات)(?=$|[\s،؛؟?])/u;
const englishBroadOfferIntent =
  /\b(?:what|which)\s+(?:(?:current|active|available)\s+)?(?:offers?|promotions?|promos?|discounts?|deals?)\b|\b(?:do|have)\s+(?:you|i|we)\s+(?:have|get|qualify\s+for|receive|use)\s+(?:(?:any|an?)\s+)?(?:offers?|promotions?|promos?|discounts?|deals?)\b|\b(?:are|is)\s+there\s+(?:(?:any|an?)\s+)?(?:offers?|promotions?|promos?|discounts?|deals?)\b|\b(?:any|current|active|available)\s+(?:offers?|promotions?|promos?|discounts?|deals?)\b|^\s*(?:offers?|promotions?|promos?|discounts?|deals?)\s*[?!.]*\s*$/iu;
const englishServiceSpecificOffer =
  /\b(?:offers?|promotions?|promos?|discounts?|deals?)(?:\s+(?:are|is)\s+(?:there|active|available|current))?\s+(?:for|on|with)\s+(?!(?:me|us|you|today|now|currently)\b)[\p{L}\p{N}]/iu;
const arabicBroadOfferIntent =
  /(?:ما|ماذا|وش|ايش|إيش)\s+(?:هي\s+)?(?:العروض|الخصومات|التخفيضات)|هل\s+(?:لديكم|عندكم|يوجد|توجد|فيه|عندي|لي)\s+(?:أي\s+)?(?:عرض|عروض|خصم|خصومات|تخفيض|تخفيضات)|(?:العروض|الخصومات|التخفيضات)\s+(?:الحالية|المتاحة|النشطة)/u;
const arabicServiceSpecificOffer =
  /(?:عرض|عروض|خصم|خصومات|تخفيض|تخفيضات)\s+(?:على|ل|للـ?|لخدمة)\s*[\p{L}\p{N}]/u;
const englishPersonalOfferIntent =
  /\b(?:do|can|would)\s+i\s+(?:have|get|qualify\s+for|receive|use)\b.{0,40}\b(?:offers?|promotions?|promos?|discounts?|deals?)\b|\b(?:offers?|promotions?|promos?|discounts?|deals?)\s+for\s+me\b/iu;
const arabicPersonalOfferIntent =
  /هل\s+(?:لي|عندي|أستحق|استحق|يمكنني|أقدر|اقدر)\s+.{0,30}(?:عرض|خصم|تخفيض)|(?:عرض|خصم|تخفيض)\s+لي/u;
const englishCoverageQuestionIntent =
  /\b(?:is|are|was|were)\b.{0,80}\bcovered\b.{0,40}\b(?:insurance|policy)\b|\b(?:does|will|would|can)\b.{0,30}\b(?:my\s+)?insurance\b.{0,30}\bcover\b|\b(?:what|how\s+much)\b.{0,30}\b(?:coverage|copay|co-pay)\b/iu;
const arabicCoverageQuestionIntent =
  /هل.{0,80}(?:مغط[ىاة]|مشمول(?:ة)?).{0,40}(?:ب?التأمين|في\s+التأمين)|هل.{0,30}(?:يغطي|يشمل)\s+التأمين|التأمين.{0,30}(?:يغطي|يشمل)/u;
const englishInclusionQuestionIntent =
  /\bwhat(?:'s|\s+is|\s+does)?\b.{0,50}\binclude(?:d|s)?\b|\b(?:is|are|does)\b.{0,60}\binclude(?:d|s)?\b|\b(?:is|are)\b.{0,50}\bextra\b|\b(?:does|do)\b.{0,50}\brequire\b.{0,30}\b(?:consumables|supplies|materials)\b/iu;
const arabicInclusionQuestionIntent =
  /(?:هل|ماذا|ما\s+الذي).{0,80}(?:يشمل|مشمولة?|شامل(?:ة)?|يتضمن|إضافي|اضافي|مستهلكات|المواد\s+المطلوبة)/u;
const englishExtraBookingIntent =
  /\b(?:extra|additional)\s+(?:appointments?|bookings?|slots?)\b.{0,30}\b(?:available|open|left)\b|\b(?:book|schedule|reserve|need|want)\b.{0,30}\b(?:extra|additional)\s+(?:appointments?|bookings?|slots?)\b/iu;
const arabicExtraBookingIntent =
  /موعد(?:اً|ا)?\s+(?:إضافي|اضافي).{0,20}(?:متاح|موجود)|(?:أحجز|احجز|حجز|أريد|اريد|أبغى|ابغى).{0,30}موعد(?:اً|ا)?\s+(?:إضافي|اضافي)/u;
const contextualCatalogDetail =
  /^(?:(?:does|do|is|are|will|would|can|what|which|any)\b.{0,140}\b(?:insurance|coverage|covered|include|included|extra|consumables|supplies|materials)\b.{0,80}|(?:insurance|coverage|included|inclusions|exclusions)\??)$|^(?:هل|ما|ماذا|أي|اي).{0,140}(?:التأمين|مغط|يشمل|مشمول|إضافي|اضافي|مستهلكات|المواد).{0,80}|^(?:التأمين|مشمول|مشمولة)\??$/iu;

const englishHowMuchIntent = (value: string): boolean => {
  const occurrences = [...value.matchAll(/\bhow\s+much\b/giu)];
  return occurrences.some((occurrence) => {
    const tail = value.slice(occurrence.index, occurrence.index + 120);
    if (
      /^how\s+much\s+(?:(?:is|are|do|does|should|can)\s+(?:(?:my|the|a|an|i|we|they|you)\s+)?)?(?:time|duration|waiting\s+time|experience|water|food|medicine|medication|insulin|fluid|sleep|exercise|weight|dose|dosage|quantity)\b/iu.test(
        tail
      )
    )
      return false;
    if (
      /^how\s+much\s+(?:(?:is|are|was|were)\s+(?:(?:my|the)\s+)?)?(?:heart\s+rate|blood\s+pressure|blood\s+sugar|glucose|oxygen(?:\s+saturation)?|temperature|weight|dose|dosage)\b/iu.test(
        tail
      ) &&
      !/\b(?:test|screen|screening|analysis|panel)\b/iu.test(tail)
    )
      return false;
    return (
      /^how\s+much\s+(?:is|are|was|were)\s+.{2,100}/iu.test(tail) ||
      /^how\s+much\s+(?:would|will|should|can)\s+.{2,80}\s+be\b/iu.test(tail) ||
      /^how\s+much\s+(?:for|to\s+(?:get|have|book|pay\s+for))\s+.{2,100}/iu.test(tail)
    );
  });
};

export const hasPriceIntent = (value: string): boolean => {
  if (englishExtraBookingIntent.test(value) || arabicExtraBookingIntent.test(value)) return false;
  return (
    englishExplicitPriceIntent.test(value) ||
    arabicPriceIntent.test(value) ||
    arabicImplicitPriceIntent.test(value) ||
    englishCoverageQuestionIntent.test(value) ||
    arabicCoverageQuestionIntent.test(value) ||
    englishInclusionQuestionIntent.test(value) ||
    arabicInclusionQuestionIntent.test(value) ||
    englishHowMuchIntent(value)
  );
};

export const hasOfferIntent = (value: string): boolean =>
  !hasServiceDiscoveryIntent(value) &&
  (englishOfferIntent.test(value) || arabicOfferIntent.test(value));

export const hasBroadOfferIntent = (value: string): boolean =>
  hasOfferIntent(value) &&
  (englishBroadOfferIntent.test(value) || arabicBroadOfferIntent.test(value)) &&
  !englishServiceSpecificOffer.test(value) &&
  !arabicServiceSpecificOffer.test(value);

export const hasPersonalOfferIntent = (value: string): boolean =>
  hasOfferIntent(value) &&
  (englishPersonalOfferIntent.test(value) || arabicPersonalOfferIntent.test(value));

export const hasContextualSalesModifier = (value: string): boolean => {
  const text = value.trim();
  return Boolean(text && text.length <= 180 && contextualCatalogDetail.test(text));
};

export const latestHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

export const messageText = (message: BaseMessage | undefined): string =>
  typeof message?.content === 'string' ? message.content : '';

const previousHumanIndex = (messages: readonly BaseMessage[], beforeIndex: number): number => {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

export const isContextualSalesFollowUp = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0 || !hasContextualSalesModifier(messageText(messages[humanIndex])))
    return false;
  const previousIndex = previousHumanIndex(messages, humanIndex);
  if (previousIndex < 0) return false;
  const previous = messageText(messages[previousIndex]);
  return hasPriceIntent(previous) || hasOfferIntent(previous);
};

const normalizeChoice = (value: string): string =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/^(?:i\s+mean|the|choose|اختار|أختار|أقصد|اقصد)\s+/u, '')
    .replace(/\s+(?:please|one|من\s+فضلك)$/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const acknowledgementOnly =
  /^(?:thanks?|thank\s+you|ok(?:ay)?|yes|no|شكراً?|شكرا|تمام|طيب|نعم|ايوه|أيوه|لا)$/iu;

export interface SalesIntent {
  price: boolean;
  offer: boolean;
  broadOffer: boolean;
  personalOffer: boolean;
  insurance: boolean;
  inclusions: boolean;
  ageSpecific: boolean;
  doctorSpecific: boolean;
}

const detailedSalesIntent = (
  text: string
): Omit<SalesIntent, 'price' | 'offer' | 'broadOffer' | 'personalOffer'> => ({
  insurance:
    /\b(?:insurance|insured|coverage|copay|co-pay|covered)\b|تأمين|التأمين|تغطية|التحمل|مغط/u.test(
      text
    ),
  inclusions:
    /\b(?:include|included|includes|inclusions|exclude|excluded|extra|consumables|supplies|materials)\b|يشمل|مشمولة|مشمول|يتضمن|غير\s+مشمول|إضافي|اضافي|مستهلكات/u.test(
      text
    ),
  ageSpecific:
    /\b(?:child|kid|baby|infant|newborn|adult|teenager|\d+(?:\.\d+)?[- ]year[- ]old)\b|طفل|طفلة|رضيع|رضيعة|بالغ|بالغة|عمره?\s*\d+/iu.test(
      text
    ),
  doctorSpecific:
    /\b(?:dr\.?|doctor|consultant|specialist|general\s+practitioner|gp)\b|د\.|دكتور|دكتورة|استشاري|أخصائي|اخصائي|طبيب\s+عام/iu.test(
      text
    ),
});

const serviceChoiceSalesIntent = (messages: readonly BaseMessage[]): SalesIntent | undefined => {
  const humanIndex = latestHumanIndex(messages);
  const previousIndex = previousHumanIndex(messages, humanIndex);
  if (humanIndex < 0 || previousIndex < 0) return undefined;
  const previousText = messageText(messages[previousIndex]);
  const intent = {
    price: hasPriceIntent(previousText),
    offer: hasOfferIntent(previousText),
    broadOffer: hasBroadOfferIntent(previousText),
    personalOffer: hasPersonalOfferIntent(previousText),
    ...detailedSalesIntent(previousText),
  };
  if (!intent.price && !intent.offer) return undefined;

  let resolution;
  for (let index = humanIndex - 1; index > previousIndex; index -= 1) {
    const message = messages[index];
    if (!(message instanceof ToolMessage) && message._getType() !== 'tool') continue;
    if ((message as ToolMessage & { name?: string }).name !== 'resolve_service') continue;
    resolution = unwrapServiceResolution(messageText(message));
    break;
  }
  if (resolution?.matchStatus !== 'ambiguous') return undefined;

  const choice = normalizeChoice(messageText(messages[humanIndex]));
  if (!choice || choice.length > 120) return undefined;
  const choiceWords = choice.split(/\s+/u).filter(Boolean);
  const names = (resolution.candidates ?? [])
    .map((candidate) => normalizeChoice(candidate.title))
    .filter(Boolean);
  const exact = names.filter((name) => name === choice);
  if (exact.length === 1) return intent;
  const partial = names.filter(
    (name) => choice.includes(name) || (choiceWords.length >= 2 && name.includes(choice))
  );
  return partial.length === 1 ? intent : undefined;
};

const previousSalesIntent = (
  messages: readonly BaseMessage[],
  humanIndex: number
): { intent: SalesIntent; previousIndex: number } | undefined => {
  const previousIndex = previousHumanIndex(messages, humanIndex);
  if (previousIndex < 0) return undefined;
  const previous = messageText(messages[previousIndex]);
  const intent = {
    price: hasPriceIntent(previous),
    offer: hasOfferIntent(previous),
    broadOffer: hasBroadOfferIntent(previous),
    personalOffer: hasPersonalOfferIntent(previous),
    ...detailedSalesIntent(previous),
  };
  return intent.price || intent.offer ? { intent, previousIndex } : undefined;
};

const unmatchedServiceSalesIntent = (messages: readonly BaseMessage[]): SalesIntent | undefined => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0) return undefined;
  const latest = messageText(messages[humanIndex]).trim();
  if (!latest || latest.length > 120 || acknowledgementOnly.test(latest)) return undefined;

  const previousSales = previousSalesIntent(messages, humanIndex);
  if (!previousSales) return undefined;
  for (let index = humanIndex - 1; index > previousSales.previousIndex; index -= 1) {
    const message = messages[index];
    if (!(message instanceof ToolMessage) && message._getType() !== 'tool') continue;
    if ((message as ToolMessage & { name?: string }).name !== 'resolve_service') continue;
    if (unwrapServiceResolution(messageText(message))?.matchStatus === 'not_found') {
      return previousSales.intent;
    }
  }
  return undefined;
};

export const isServiceChoiceSalesFollowUp = (messages: readonly BaseMessage[]): boolean =>
  serviceChoiceSalesIntent(messages) !== undefined;
export const isServiceChoicePriceFollowUp = (messages: readonly BaseMessage[]): boolean =>
  serviceChoiceSalesIntent(messages)?.price === true;
export const isServiceChoiceOfferFollowUp = (messages: readonly BaseMessage[]): boolean =>
  serviceChoiceSalesIntent(messages)?.offer === true;
export const isUnmatchedServiceSalesFollowUp = (messages: readonly BaseMessage[]): boolean =>
  unmatchedServiceSalesIntent(messages) !== undefined;

export const getUnmatchedServiceClarificationQuery = (
  messages: readonly BaseMessage[]
): string | undefined => {
  if (!isUnmatchedServiceSalesFollowUp(messages)) return undefined;
  const humanIndex = latestHumanIndex(messages);
  const latest = messageText(messages[humanIndex]).trim();
  for (let index = humanIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!(message instanceof AIMessage) && message._getType() !== 'ai') continue;
    const call = ((message as AIMessage).tool_calls ?? []).find(
      (candidate) => candidate.name === 'resolve_service'
    );
    const previousQuery = typeof call?.args?.query === 'string' ? call.args.query.trim() : '';
    if (!previousQuery) continue;
    return normalizeChoice(previousQuery) === normalizeChoice(latest)
      ? previousQuery
      : `${previousQuery} ${latest}`;
  }
  return latest || undefined;
};

export const getEffectiveSalesIntent = (messages: readonly BaseMessage[]): SalesIntent => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0)
    return {
      price: false,
      offer: false,
      broadOffer: false,
      personalOffer: false,
      insurance: false,
      inclusions: false,
      ageSpecific: false,
      doctorSpecific: false,
    };
  const current = messageText(messages[humanIndex]);
  const choiceIntent = serviceChoiceSalesIntent(messages);
  if (choiceIntent) return choiceIntent;
  if (isContextualSalesFollowUp(messages)) {
    const previousIndex = previousHumanIndex(messages, humanIndex);
    const previous = messageText(messages[previousIndex]);
    return {
      price: hasPriceIntent(previous),
      offer: hasOfferIntent(previous),
      broadOffer: hasBroadOfferIntent(previous),
      personalOffer: hasPersonalOfferIntent(`${previous} ${current}`),
      ...detailedSalesIntent(`${previous} ${current}`),
    };
  }
  const clarificationIntent = unmatchedServiceSalesIntent(messages);
  if (clarificationIntent) return clarificationIntent;
  return {
    price: hasPriceIntent(current),
    offer: hasOfferIntent(current),
    broadOffer: hasBroadOfferIntent(current),
    personalOffer: hasPersonalOfferIntent(current),
    ...detailedSalesIntent(current),
  };
};
