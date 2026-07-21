import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import type { PatientLanguage } from './formatting.js';
import { hasServiceDiscoveryIntent } from './service-discovery.js';

type PricePayload = {
  variantName?: unknown;
  priceType?: unknown;
  amountMin?: unknown;
  amountMax?: unknown;
  currency?: unknown;
  insuranceNote?: unknown;
  inclusions?: unknown;
  exclusions?: unknown;
  requiredConsumables?: unknown;
};

type PriceResolution = {
  matchStatus?: unknown;
  message?: unknown;
  service?: { name?: unknown };
  candidates?: Array<{ name?: unknown }>;
  doctorCandidates?: Array<{ name?: unknown }>;
  price?: PricePayload;
  priceOptions?: PricePayload[];
  offer?: {
    name?: unknown;
    description?: unknown;
    discountType?: unknown;
    discountValue?: unknown;
  } | null;
  offers?: Array<{
    name?: unknown;
    description?: unknown;
    discountType?: unknown;
    discountValue?: unknown;
  }>;
  offerEligibility?: {
    status?: unknown;
    missingFields?: unknown;
  };
  packageComponents?: Array<{
    name?: unknown;
    quantity?: unknown;
    notes?: unknown;
  }>;
};

type CarePreflight = {
  suppressPricing?: unknown;
  suppressOffers?: unknown;
  redFlagDetected?: unknown;
  escalation?: unknown;
  approvedGuidance?: unknown;
};

const carePreflightPrefix = '[Deterministic Care Preflight] ';

const englishExplicitPriceIntent =
  /\b(?:price|prices|pricing|cost|costs|fee|fees|charge|charges|riyals?|sar)\b|\bamount\s+(?:due|payable|charged|to\s+pay)\b|\b(?:what|how\s+much)\s+(?:do|would|will|should|can)?\s*(?:i|we)?\s*pay\b|\b(?:covered\s+by\s+insurance|does\s+(?:my\s+)?insurance\s+cover)\b/iu;
const arabicPriceIntent =
  /(?:^|[\s،؛؟?])(?:السعر|سعر|الأسعار|الاسعار|أسعار|اسعار|تكلفة|التكلفة|تكلف|يكلف|رسوم|الرسوم|قيمة|القيمة|المبلغ|مبلغ|ريال|ريالات|بكم|بكام)(?=$|[\s،؛؟?])|كم\s+(?:أدفع|ادفع|ندفع|سعر(?:ها|ه|هم)?|تكلفت(?:ها|ه|هم)?)|(?:يغطيها|يغطي|مغطاة|مغطى)\s+التأمين|التأمين\s+(?:يغطي|يشمل)/u;
const arabicImplicitPriceIntent =
  /(?:^|[\s،؛؟?])كم\s+(?:التنظيف|تنظيف|الكشف|كشف|الاستشارة|الاستشاره|استشارة|استشاره|الفحص|فحص|التحليل|تحليل|الأشعة|الاشعة|أشعة|اشعة)(?=$|[\s،؛؟?])|(?:التنظيف|تنظيف|الكشف|كشف|الاستشارة|الاستشاره|استشارة|استشاره|الفحص|فحص|التحليل|تحليل|الأشعة|الاشعة|أشعة|اشعة)\s+كم(?=$|[\s،؛؟?])/u;
const englishOfferIntent =
  /\b(?:offer|offers|promotion|promotions|promo|promos|discount|discounts|deal|deals)\b/iu;
const arabicOfferIntent = /(?:^|[\s،؛؟?])(?:عرض|عروض|خصم|خصومات|تخفيض|تخفيضات)(?=$|[\s،؛؟?])/u;
const insuranceDetailIntent =
  /\b(?:insurance|insured|coverage|copay|co-pay|covered)\b|تأمين|التأمين|تغطية|التحمل|مغط/u;
const inclusionsDetailIntent =
  /\b(?:include|included|includes|inclusions|comes?\s+with)\b|يشمل|مشمولة|مشمول|يتضمن|المتضمن/u;
const exclusionsDetailIntent =
  /\b(?:exclude|excluded|exclusions|not\s+included|extra|additional|separate)\b|غير\s+مشمول|لا\s+يشمل|مستثنى|إضافي|اضافي/u;
const consumablesDetailIntent =
  /\b(?:consumable|consumables|supplies|materials)\b|مستهلكات|المستهلكات|المواد\s+المطلوبة/u;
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

const contextualDoctorModifier =
  /^(?:(?:with|for|by)\s+)?(?:dr\.?|doctor)\s+[\p{L}][\p{L}\p{M}.' -]{1,100}[?؟]?$/iu;
const contextualRankModifier =
  /^(?:(?:with|for|by)\s+(?:a\s+)?)?(?:consultant|specialist|general\s+practitioner|gp|general\s+dentist|dentist)[?؟]?$|^(?:(?:مع|عند|لدى)\s+)?(?:استشاري|أخصائي|اخصائي|طبيب\s+عام|ممارس\s+عام|طبيب\s+أسنان)[?؟]?$/iu;
const contextualAgeModifier =
  /^(?:(?:is\s+it|what\s+about|and)?\s*)?(?:(?:for|to)\s+)?(?:a\s+|an\s+|my\s+)?(?:child|kid|baby|infant|newborn|adult|teenager|\d+(?:\.\d+)?[- ]year[- ]old)(?:\s+(?:child|kid|baby))?[?؟]?$|^(?:(?:ماذا\s+عن|و)?\s*)?(?:ل|لـ|من\s+أجل|بالنسبة\s+ل)?\s*(?:طفل|طفلة|رضيع|رضيعة|مولود|حديث\s+الولادة|بالغ|بالغة|عمره?\s*\d+(?:\.\d+)?\s*(?:سنة|سنوات))[?؟]?$/iu;
const contextualPaymentModifier =
  /^(?:(?:what\s+about|and|by|with|using)\s+)?(?:cash|self[- ]pay|insurance|insured)[?؟]?$|^(?:(?:ماذا\s+عن|و|عن\s+طريق|باستخدام)\s+)?(?:نقد(?:اً|ا)?|دفع\s+ذاتي|التأمين|تأمين)[?؟]?$/iu;

const contextualSalesDetailModifier = (value: string): boolean => {
  const text = value.trim();
  if (!text || text.length > 180) return false;
  const asksForCatalogDetail =
    insuranceDetailIntent.test(text) ||
    inclusionsDetailIntent.test(text) ||
    exclusionsDetailIntent.test(text) ||
    consumablesDetailIntent.test(text);
  if (!asksForCatalogDetail) return false;
  const questionLike =
    /[?؟]$/u.test(text) ||
    /^(?:does|do|is|are|will|would|can|what|which|any|هل|ما|ماذا|أي|اي)/iu.test(text);
  if (!questionLike) return false;
  return (
    /\b(?:it|this|that|they|these|those|them)\b/iu.test(text) ||
    /(?:يغطي(?:ه|ها|هم)|يشمل(?:ه|ها|هم)|يتضمن(?:ه|ها|هم)|هذا|هذه|ذلك|تلك|هؤلاء)/u.test(text) ||
    /^(?:what\s+(?:is|are)\s+(?:included|excluded)|any\s+(?:inclusions|exclusions)|are\s+(?:consumables|supplies|materials)\s+included)/iu.test(
      text
    ) ||
    /^(?:ما|ماذا)\s+(?:الذي\s+)?(?:يشمل|يتضمن|يُستثنى|يستثنى)|^هل\s+(?:المستهلكات|المواد)\s+(?:مشمولة|مشمولة؟)/u.test(
      text
    )
  );
};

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
    if (/^how\s+much\s+(?:do|does)\s+(?:i|we|they|you)\s+weigh\b/iu.test(tail)) return false;
    if (
      /^how\s+much\s+(?:(?:is|are|was|were)\s+(?:(?:my|the)\s+)?)?(?:heart\s+rate|blood\s+pressure|blood\s+sugar|glucose|oxygen(?:\s+saturation)?|temperature|weight|dose|dosage)\b(?=\s*(?:[?.,;]|$)|\s+(?:right\s+now|today|reading|level)\b)/iu.test(
        tail
      )
    )
      return false;
    return (
      /^how\s+much\s+(?:is|are|was|were)\s+.{2,100}/iu.test(tail) ||
      /^how\s+much\s+(?:would|will|should|can)\s+.{2,80}\s+be\b/iu.test(tail) ||
      /^how\s+much\s+(?:for|to\s+(?:get|have|book|pay\s+for))\s+.{2,100}/iu.test(tail)
    );
  });
};

const latestHumanIndex = (messages: readonly BaseMessage[]): number => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index] instanceof HumanMessage) return index;
  }
  return -1;
};

const messageText = (message: BaseMessage | undefined): string =>
  typeof message?.content === 'string' ? message.content : '';

const latestCarePreflight = (messages: readonly BaseMessage[]): CarePreflight | undefined => {
  const humanIndex = latestHumanIndex(messages);
  for (let index = humanIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!(message instanceof SystemMessage) && message._getType() !== 'system') break;
    const content = messageText(message);
    if (!content.startsWith(carePreflightPrefix)) continue;
    try {
      const parsed = JSON.parse(content.slice(carePreflightPrefix.length));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as CarePreflight)
        : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
};

export const hasPriceIntent = (value: string): boolean => {
  if (
    englishExplicitPriceIntent.test(value) ||
    arabicPriceIntent.test(value) ||
    arabicImplicitPriceIntent.test(value) ||
    englishCoverageQuestionIntent.test(value) ||
    arabicCoverageQuestionIntent.test(value)
  )
    return true;
  if (englishExtraBookingIntent.test(value) || arabicExtraBookingIntent.test(value)) return false;
  if (englishInclusionQuestionIntent.test(value) || arabicInclusionQuestionIntent.test(value))
    return true;
  return englishHowMuchIntent(value);
};

export const hasOfferIntent = (value: string): boolean =>
  !hasServiceDiscoveryIntent(value) &&
  (englishOfferIntent.test(value) || arabicOfferIntent.test(value));

const hasSalesIntent = (value: string): boolean => hasPriceIntent(value) || hasOfferIntent(value);

export const hasContextualSalesModifier = (value: string): boolean => {
  const text = value.trim();
  return (
    contextualDoctorModifier.test(text) ||
    /^(?:(?:مع|عند|لدى)\s+)?(?:د\.?|دكتور|دكتورة|الدكتور|الدكتورة)\s+[\p{L}\p{M}.' -]{2,100}[?؟]?$/u.test(
      text
    ) ||
    contextualRankModifier.test(text) ||
    contextualAgeModifier.test(text) ||
    contextualPaymentModifier.test(text) ||
    contextualSalesDetailModifier(text)
  );
};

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
  return previousIndex >= 0 && hasSalesIntent(messageText(messages[previousIndex]));
};

const normalizedServiceChoice = (value: string): string =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/^(?:i\s+mean|the|choose|اختار|أختار|أقصد|اقصد)\s+/u, '')
    .replace(/\s+(?:please|one|من\s+فضلك)$/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const priorAmbiguousServiceResolution = (
  messages: readonly BaseMessage[],
  humanIndex: number,
  previousIndex: number
): PriceResolution | undefined => {
  for (let index = humanIndex - 1; index > previousIndex; index -= 1) {
    const message = messages[index];
    if (!isResolveServiceMessage(message)) continue;
    try {
      const parsed = JSON.parse(messageText(message));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as PriceResolution;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
};

interface ServiceChoiceSalesIntent {
  price: boolean;
  offer: boolean;
}

const serviceChoiceSalesIntent = (
  messages: readonly BaseMessage[]
): ServiceChoiceSalesIntent | undefined => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0) return undefined;
  const previousIndex = previousHumanIndex(messages, humanIndex);
  if (previousIndex < 0) return undefined;
  const previousText = messageText(messages[previousIndex]);
  const intent = { price: hasPriceIntent(previousText), offer: hasOfferIntent(previousText) };
  if (!intent.price && !intent.offer) return undefined;
  const resolution = priorAmbiguousServiceResolution(messages, humanIndex, previousIndex);
  if (resolution?.matchStatus !== 'ambiguous' || !Array.isArray(resolution.candidates))
    return undefined;

  const choice = normalizedServiceChoice(messageText(messages[humanIndex]));
  if (!choice || choice.length > 120) return undefined;
  const choiceWords = choice.split(/\s+/u).filter(Boolean);
  const names = resolution.candidates
    .map((candidate) =>
      candidate && typeof candidate.name === 'string' ? normalizedServiceChoice(candidate.name) : ''
    )
    .filter(Boolean);
  const exactMatches = names.filter((name) => name === choice);
  if (exactMatches.length === 1) return intent;
  const partialMatches = names.filter(
    (name) => choice.includes(name) || (choiceWords.length >= 2 && name.includes(choice))
  );
  return partialMatches.length === 1 ? intent : undefined;
};

export const isServiceChoiceSalesFollowUp = (messages: readonly BaseMessage[]): boolean =>
  serviceChoiceSalesIntent(messages) !== undefined;

export const isServiceChoicePriceFollowUp = (messages: readonly BaseMessage[]): boolean =>
  serviceChoiceSalesIntent(messages)?.price === true;

export const isServiceChoiceOfferFollowUp = (messages: readonly BaseMessage[]): boolean =>
  serviceChoiceSalesIntent(messages)?.offer === true;

const isContextualOfferFollowUp = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0 || !contextualPaymentModifier.test(messageText(messages[humanIndex]).trim()))
    return false;
  const previousIndex = previousHumanIndex(messages, humanIndex);
  return previousIndex >= 0 && hasOfferIntent(messageText(messages[previousIndex]));
};

const hasCurrentSalesIntent = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  return (
    humanIndex >= 0 &&
    (hasSalesIntent(messageText(messages[humanIndex])) ||
      isContextualSalesFollowUp(messages) ||
      isServiceChoiceSalesFollowUp(messages))
  );
};

export const requirePriceResolutionToolArguments = (
  message: AIMessage,
  required: boolean,
  includeOffers = false
): AIMessage => {
  if (!required) return message;
  for (const toolCall of message.tool_calls ?? []) {
    if (toolCall.name !== 'resolve_service') continue;
    toolCall.args = {
      ...toolCall.args,
      includePricing: true,
      ...(includeOffers ? { includeOffers: true } : {}),
    };
  }
  return message;
};

const isResolveServiceMessage = (message: BaseMessage): message is ToolMessage =>
  (message instanceof ToolMessage || message._getType() === 'tool') &&
  (message as ToolMessage & { name?: string }).name === 'resolve_service';

const resolveServiceToolCallIds = (message: BaseMessage): string[] => {
  if (!(message instanceof AIMessage) && message._getType() !== 'ai') return [];
  const toolCalls = (message as AIMessage).tool_calls ?? [];
  return toolCalls
    .filter((toolCall) => toolCall.name === 'resolve_service' && typeof toolCall.id === 'string')
    .map((toolCall) => toolCall.id as string);
};

const priceResolutions = (messages: readonly BaseMessage[]): PriceResolution[] => {
  const humanIndex = latestHumanIndex(messages);
  let batchIndex = -1;
  let batchToolCallIds: string[] = [];
  for (let index = messages.length - 1; index > humanIndex; index -= 1) {
    const toolCallIds = resolveServiceToolCallIds(messages[index]);
    if (!toolCallIds.length) continue;
    batchIndex = index;
    batchToolCallIds = toolCallIds;
    break;
  }
  if (batchIndex < 0) return [];

  const expectedToolCallIds = new Set(batchToolCallIds);
  const resolutions: PriceResolution[] = [];
  for (let index = batchIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (!isResolveServiceMessage(message)) continue;
    const toolCallId = (message as ToolMessage & { tool_call_id?: string }).tool_call_id;
    if (!toolCallId || !expectedToolCallIds.has(toolCallId)) continue;
    try {
      const parsed = JSON.parse(messageText(message));
      resolutions.push(
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as PriceResolution)
          : {}
      );
    } catch {
      resolutions.push({});
    }
  }
  return resolutions;
};

export const shouldForcePriceResolution = (messages: readonly BaseMessage[]): boolean => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0 || !hasCurrentSalesIntent(messages)) return false;
  if (latestCarePreflight(messages)?.suppressPricing === true) return false;
  return !messages.slice(humanIndex + 1).some(isResolveServiceMessage);
};

const numberValue = (value: unknown): number | undefined => {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const localizedLanguage = (language: PatientLanguage): 'en' | 'ar' =>
  language === 'ar' ? 'ar' : 'en';

const candidateNames = (resolution: PriceResolution): string[] =>
  (Array.isArray(resolution.candidates) ? resolution.candidates : [])
    .map((candidate) =>
      candidate && typeof candidate.name === 'string' ? candidate.name.trim() : ''
    )
    .filter(Boolean)
    .slice(0, 6);

const doctorCandidateNames = (resolution: PriceResolution): string[] =>
  (Array.isArray(resolution.doctorCandidates) ? resolution.doctorCandidates : [])
    .map((candidate) =>
      candidate && typeof candidate.name === 'string' ? candidate.name.trim() : ''
    )
    .filter(Boolean)
    .slice(0, 6);

const safeUnquotedReply = (
  resolution: PriceResolution | undefined,
  language: 'en' | 'ar'
): string => {
  const status = resolution?.matchStatus;
  if (status === 'ambiguous' && resolution) {
    const names = candidateNames(resolution);
    if (language === 'ar') {
      return names.length
        ? `وجدت أكثر من خدمة مطابقة: ${names.join('، ')}. أي خدمة تقصد؟ لن أذكر أي سعر قبل تحديدها.`
        : 'وجدت أكثر من خدمة مطابقة. أي خدمة تقصد؟ لن أذكر أي سعر قبل تحديدها.';
    }
    return names.length
      ? `I found more than one matching service: ${names.join(', ')}. Which one do you mean? I won't quote a price until you choose.`
      : "I found more than one matching service. Which one do you mean? I won't quote a price until you choose.";
  }
  if (status === 'doctor_ambiguous' && resolution) {
    const names = doctorCandidateNames(resolution);
    if (language === 'ar') {
      return names.length
        ? `وجدت أكثر من طبيب بهذا الاسم: ${names.join('، ')}. أي طبيب تقصد؟ لن أذكر أي سعر قبل تحديده.`
        : 'وجدت أكثر من طبيب بهذا الاسم. أي طبيب تقصد؟ لن أذكر أي سعر قبل تحديده.';
    }
    return names.length
      ? `I found more than one doctor with that name: ${names.join(', ')}. Which doctor do you mean? I won't quote a price until you choose.`
      : "I found more than one doctor with that name. Which doctor do you mean? I won't quote a price until you choose.";
  }
  if (status === 'doctor_not_found') {
    return language === 'ar'
      ? 'لم أجد الطبيب المحدد، لذلك لن أعرض سعراً قد يخص طبيباً آخر. يُرجى توضيح اسم الطبيب أو التواصل مع قسم الاستقبال.'
      : "I couldn't find the specified doctor, so I won't show a price that may belong to someone else. Please clarify the name or contact reception.";
  }
  if (status === 'price_ambiguous') {
    return language === 'ar'
      ? 'وجدت أكثر من سعر معتمد بالأولوية نفسها، لذلك لن أذكر مبلغًا حتى يراجع قسم الاستقبال بيانات التسعير.'
      : 'More than one equally specific approved price was found, so I will not quote an amount until reception reviews the pricing data.';
  }
  if (status === 'inactive') {
    return language === 'ar'
      ? 'الخدمة وسعرها غير مؤكدين حاليًا، لذلك لن أعرضها كخدمة متاحة. يُرجى التواصل مع قسم الاستقبال للتحقق.'
      : 'The service and its price are not currently confirmed, so I will not advertise it as available. Please contact reception to verify it.';
  }
  if (status === 'age_ineligible') {
    return language === 'ar'
      ? 'الخدمة غير مدرجة كخدمة متاحة لهذه الفئة العمرية، لذلك لا أستطيع ذكر سعر لها. يُرجى التواصل مع قسم الاستقبال للتحقق.'
      : 'The service is not listed as available for this age group, so I cannot quote a price. Please contact reception to verify it.';
  }
  if (status === 'quote_required') {
    return language === 'ar'
      ? 'هذه الخدمة تحتاج إلى عرض سعر فردي، لذلك لا أستطيع ذكر مبلغ مؤكد هنا. يُرجى التواصل مع قسم الاستقبال لترتيب التقييم أو التحقق من السعر.'
      : 'This service requires an individual quote, so I cannot give a confirmed amount here. Please contact reception to arrange an assessment or verify the price.';
  }
  if (status === 'price_not_listed') {
    return language === 'ar'
      ? 'الخدمة مدرجة، لكن لا يوجد سعر معتمد يمكنني ذكره حاليًا. يُرجى التواصل مع قسم الاستقبال للتحقق من السعر.'
      : 'The service is listed, but there is no approved price I can quote right now. Please contact reception to verify the price.';
  }
  if (status === 'not_found') {
    return language === 'ar'
      ? 'لم أجد هذه الخدمة في الكتالوج الحالي، لذلك لا أستطيع ذكر سعر لها. يُرجى توضيح اسم الخدمة أو التواصل مع قسم الاستقبال.'
      : "I couldn't find that service in the current catalog, so I cannot quote a price. Please clarify the service name or contact reception.";
  }
  return language === 'ar'
    ? 'لا يوجد سعر معتمد يمكنني التحقق منه الآن، لذلك لن أذكر أي مبلغ غير مؤكد. يُرجى التواصل مع قسم الاستقبال للتحقق من السعر.'
    : 'I cannot verify an approved price right now, so I will not provide an unconfirmed amount. Please contact reception to verify the price.';
};

const safetyFirstReply = (preflight: CarePreflight, language: 'en' | 'ar'): string => {
  const escalation = typeof preflight.escalation === 'string' ? preflight.escalation.trim() : '';
  const guidance = Array.isArray(preflight.approvedGuidance)
    ? preflight.approvedGuidance
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
  const approvedSafetyText = [escalation, ...guidance].filter(Boolean).join(' ');
  if (approvedSafetyText) return approvedSafetyText;
  return language === 'ar'
    ? 'يجب التعامل مع الحالة الصحية العاجلة أولًا، لذلك لن أعرض الأسعار في هذه الرسالة. يُرجى التواصل مع 937 أو التوجه إلى قسم الطوارئ عند الحاجة.'
    : 'The urgent health concern must be addressed first, so I will not provide pricing in this reply. Please contact 937 or go to an emergency department when needed.';
};

const formatAmount = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');

const formatPrice = (price: PricePayload, language: 'en' | 'ar'): string | undefined => {
  const type = typeof price.priceType === 'string' ? price.priceType : '';
  if (type === 'included') return language === 'ar' ? 'مشمول ضمن الخدمة' : 'included';
  const minimum = numberValue(price.amountMin);
  const maximum = numberValue(price.amountMax);
  if (minimum === undefined && maximum === undefined) return undefined;
  const currency = language === 'ar' ? 'ر.س' : 'SAR';
  const low = minimum ?? (maximum as number);
  if (type === 'range' && maximum !== undefined && maximum !== low) {
    return language === 'ar'
      ? `${formatAmount(low)}–${formatAmount(maximum)} ${currency}`
      : `${currency} ${formatAmount(low)}–${formatAmount(maximum)}`;
  }
  const amount =
    language === 'ar' ? `${formatAmount(low)} ${currency}` : `${currency} ${formatAmount(low)}`;
  if (type === 'starting_at') return language === 'ar' ? `ابتداءً من ${amount}` : `from ${amount}`;
  return amount;
};

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

const inlineText = (value: string): string =>
  value
    .trim()
    .replace(/[.!؟؛]+$/u, '')
    .trim();

const requestedPriceDetails = (patientText: string) => ({
  insurance: insuranceDetailIntent.test(patientText),
  inclusions: inclusionsDetailIntent.test(patientText),
  exclusions: exclusionsDetailIntent.test(patientText),
  consumables: consumablesDetailIntent.test(patientText),
});

const priceDetailSegments = (
  price: PricePayload,
  patientText: string,
  language: 'en' | 'ar',
  packageComponentsListed = false
): string[] => {
  const requested = requestedPriceDetails(patientText);
  const segments: string[] = [];
  if (requested.insurance) {
    const note = typeof price.insuranceNote === 'string' ? inlineText(price.insuranceNote) : '';
    segments.push(
      language === 'ar'
        ? `ملاحظة التأمين: ${note || 'لا توجد ملاحظة تأمين معتمدة مدرجة لهذا السعر'}`
        : `Insurance note: ${note || 'No approved insurance note is listed for this price'}`
    );
  }
  if (requested.inclusions) {
    const inclusions = stringList(price.inclusions);
    if (inclusions.length) {
      segments.push(
        language === 'ar'
          ? `${packageComponentsListed ? 'عناصر إضافية معتمدة ضمن السعر' : 'يشمل'}: ${inclusions.join('، ')}`
          : `${packageComponentsListed ? 'Additional approved price inclusions' : 'Includes'}: ${inclusions.join(', ')}`
      );
    } else if (price.priceType !== 'included') {
      segments.push(
        language === 'ar'
          ? 'لا توجد عناصر مشمولة معتمدة مدرجة لهذا السعر'
          : 'No approved inclusions are listed for this price'
      );
    }
  }
  if (requested.exclusions) {
    const exclusions = stringList(price.exclusions);
    segments.push(
      exclusions.length
        ? language === 'ar'
          ? `لا يشمل: ${exclusions.join('، ')}`
          : `Not included: ${exclusions.join(', ')}`
        : language === 'ar'
          ? 'لا توجد استثناءات معتمدة مدرجة لهذا السعر'
          : 'No approved exclusions are listed for this price'
    );
  }
  if (requested.consumables) {
    const consumables = stringList(price.requiredConsumables);
    segments.push(
      consumables.length
        ? language === 'ar'
          ? `المستهلكات المطلوبة: ${consumables.join('، ')}`
          : `Required consumables: ${consumables.join(', ')}`
        : language === 'ar'
          ? 'لا توجد مستهلكات مطلوبة معتمدة مدرجة لهذا السعر'
          : 'No approved required consumables are listed for this price'
    );
  }
  return segments;
};

const offerEligibilityPrompt = (
  resolution: PriceResolution,
  language: 'en' | 'ar'
): string | undefined => {
  if (resolution.offerEligibility?.status !== 'needs_input') return undefined;
  const missingFields = stringList(resolution.offerEligibility.missingFields);
  if (missingFields.includes('paymentType')) {
    return language === 'ar'
      ? 'للتحقق من العرض المؤهل، هل سيكون الدفع نقدياً أو ذاتياً أم عن طريق التأمين؟'
      : 'To verify which offer you qualify for, will you pay cash/self-pay or use insurance?';
  }
  if (missingFields.includes('servicePrice')) {
    return language === 'ar'
      ? 'أحتاج إلى تحديد الخدمة وسعرها المعتمد للتحقق من أهلية العرض.'
      : 'I need the exact service and its approved price to verify offer eligibility.';
  }
  return language === 'ar'
    ? 'أحتاج إلى تفاصيل إضافية للتحقق من أهلية العرض.'
    : 'I need additional details to verify offer eligibility.';
};

const packageComponentSegment = (
  resolution: PriceResolution,
  language: 'en' | 'ar'
): string | undefined => {
  const components = Array.isArray(resolution.packageComponents)
    ? resolution.packageComponents
        .map((component) => {
          const name = typeof component?.name === 'string' ? inlineText(component.name) : '';
          if (!name) return undefined;
          const quantity = numberValue(component.quantity);
          const notes = typeof component.notes === 'string' ? inlineText(component.notes) : '';
          const quantityText =
            quantity !== undefined && quantity !== 1 ? `${formatAmount(quantity)} × ` : '';
          return `${quantityText}${name}${notes ? ` (${notes})` : ''}`;
        })
        .filter((component): component is string => Boolean(component))
    : [];
  if (!components.length) return undefined;
  return language === 'ar'
    ? `مكونات الباقة: ${components.join('، ')}`
    : `Package components: ${components.join(', ')}`;
};

const joinedDetailText = (segments: string[], language: 'en' | 'ar'): string => {
  if (!segments.length) return '';
  const joined = segments.join(language === 'ar' ? '؛ ' : '; ');
  return ` ${joined}${/[.!?؟]$/u.test(joined) ? '' : '.'}`;
};

type OfferPayload = NonNullable<PriceResolution['offer']>;

const formatOfferDetails = (offer: OfferPayload, language: 'en' | 'ar'): string | undefined => {
  const name = typeof offer.name === 'string' ? inlineText(offer.name) : '';
  const description = typeof offer.description === 'string' ? inlineText(offer.description) : '';
  const discountType = typeof offer.discountType === 'string' ? offer.discountType : '';
  const discountValue = numberValue(offer.discountValue);
  let terms = '';
  if (discountType === 'percentage' && discountValue !== undefined) {
    terms =
      language === 'ar'
        ? `خصم ${formatAmount(discountValue)}%`
        : `${formatAmount(discountValue)}% discount`;
  } else if (discountType === 'fixed_amount' && discountValue !== undefined) {
    terms =
      language === 'ar'
        ? `خصم ${formatAmount(discountValue)} ر.س`
        : `SAR ${formatAmount(discountValue)} off`;
  } else if (discountType === 'fixed_price' && discountValue !== undefined) {
    terms =
      language === 'ar'
        ? `سعر العرض ${formatAmount(discountValue)} ر.س`
        : `offer price SAR ${formatAmount(discountValue)}`;
  }
  const details = [name, terms, description].filter(Boolean);
  return details.length ? details.join(' — ') : undefined;
};

const offerSegment = (
  resolution: PriceResolution,
  patientText: string,
  language: 'en' | 'ar',
  force = false
): string | undefined => {
  if (!force && !hasOfferIntent(patientText)) return undefined;
  const eligibilityPrompt = offerEligibilityPrompt(resolution, language);
  if (eligibilityPrompt) return eligibilityPrompt;
  const offer = resolution.offer;
  if (!offer) {
    return language === 'ar'
      ? 'لم أتمكن من التحقق من عرض نشط ومؤهل بناءً على التفاصيل المقدمة'
      : 'I could not verify an active eligible offer from the details provided';
  }
  const details = formatOfferDetails(offer, language);
  if (!details) {
    return language === 'ar'
      ? 'يوجد عرض نشط ومؤهل، لكن تفاصيله غير متاحة حالياً'
      : 'An active eligible offer exists, but its details are not currently available';
  }
  return language === 'ar' ? `العرض المؤهل: ${details}` : `Eligible offer: ${details}`;
};

const safeOfferOnlyReply = (
  resolution: PriceResolution | undefined,
  patientText: string,
  language: 'en' | 'ar'
): string => {
  const eligibilityPrompt = resolution ? offerEligibilityPrompt(resolution, language) : undefined;
  if (eligibilityPrompt) return eligibilityPrompt;
  if (resolution?.matchStatus === 'offers_not_found') {
    return language === 'ar'
      ? 'لم أجد عرضاً نشطاً ومؤهلاً ضمن النطاق المطلوب حالياً.'
      : 'I could not find an active eligible offer for the requested scope right now.';
  }
  if (resolution?.matchStatus === 'ambiguous') {
    const names = candidateNames(resolution);
    if (language === 'ar') {
      return names.length
        ? `وجدت أكثر من خدمة مطابقة: ${names.join('، ')}. أي خدمة تقصد حتى أتحقق من العرض المؤهل؟`
        : 'وجدت أكثر من خدمة مطابقة. أي خدمة تقصد حتى أتحقق من العرض المؤهل؟';
    }
    return names.length
      ? `I found more than one matching service: ${names.join(', ')}. Which one do you mean so I can verify an eligible offer?`
      : 'I found more than one matching service. Which one do you mean so I can verify an eligible offer?';
  }
  if (resolution?.matchStatus === 'not_found') {
    return language === 'ar'
      ? 'لم أجد هذه الخدمة في الكتالوج الحالي، لذلك لا أستطيع التحقق من عرض مؤهل لها. يُرجى توضيح اسم الخدمة أو التواصل مع قسم الاستقبال.'
      : "I couldn't find that service in the current catalog, so I cannot verify an eligible offer for it. Please clarify the service name or contact reception.";
  }
  if (resolution?.matchStatus === 'doctor_ambiguous') {
    const names = doctorCandidateNames(resolution);
    return language === 'ar'
      ? `وجدت أكثر من طبيب بهذا الاسم${names.length ? `: ${names.join('، ')}` : ''}. أي طبيب تقصد حتى أتحقق من العرض المؤهل؟`
      : `I found more than one doctor with that name${names.length ? `: ${names.join(', ')}` : ''}. Which doctor do you mean so I can verify an eligible offer?`;
  }
  if (resolution?.matchStatus === 'price_options') {
    const labels = (resolution.priceOptions ?? [])
      .map((option) => (typeof option.variantName === 'string' ? option.variantName.trim() : ''))
      .filter(Boolean);
    return language === 'ar'
      ? `أحتاج إلى تحديد خيار الخدمة أولاً للتحقق من العرض المؤهل${labels.length ? `: ${labels.join('، ')}` : ''}.`
      : `I need the exact service option before I can verify an eligible offer${labels.length ? `: ${labels.join(', ')}` : ''}.`;
  }
  const eligibleOffers = Array.isArray(resolution?.offers)
    ? resolution.offers
        .map((offer) => formatOfferDetails(offer, language))
        .filter((offer): offer is string => Boolean(offer))
    : [];
  if (eligibleOffers.length) {
    return language === 'ar'
      ? `العروض النشطة المؤهلة: ${eligibleOffers.join('؛ ')}.`
      : `Active eligible offers: ${eligibleOffers.join('; ')}.`;
  }
  const offer = resolution ? offerSegment(resolution, patientText, language, true) : undefined;
  return `${
    offer ??
    (language === 'ar'
      ? 'لا أستطيع التحقق من عرض نشط ومؤهل حالياً من التفاصيل المقدمة'
      : 'I cannot verify an active eligible offer from the details provided')
  }.`;
};

const deterministicPricedReply = (
  resolution: PriceResolution,
  language: 'en' | 'ar',
  patientText: string,
  forceOffer = false
): string => {
  const serviceName =
    typeof resolution.service?.name === 'string' ? resolution.service.name.trim() : '';
  if (resolution.matchStatus === 'price_options') {
    const packageComponent = packageComponentSegment(resolution, language);
    const options = (Array.isArray(resolution.priceOptions) ? resolution.priceOptions : [])
      .map((price, index) => {
        const formatted = formatPrice(price, language);
        if (!formatted) return undefined;
        const label =
          typeof price.variantName === 'string' && price.variantName.trim()
            ? price.variantName.trim()
            : language === 'ar'
              ? `الخيار ${index + 1}`
              : `Option ${index + 1}`;
        const details = priceDetailSegments(
          price,
          patientText,
          language,
          Boolean(packageComponent)
        );
        return `${label}: ${formatted}${
          details.length ? ` (${details.join(language === 'ar' ? '؛ ' : '; ')})` : ''
        }`;
      })
      .filter((value): value is string => Boolean(value));
    if (!options.length) return safeUnquotedReply(resolution, language);
    const optionsReply =
      language === 'ar'
        ? `الأسعار المعتمدة المتاحة حالياً: ${options.join('؛ ')}. أي خيار تقصد؟`
        : `The currently approved price options are ${options.join('; ')}. Which option do you mean?`;
    return packageComponent ? `${packageComponent}. ${optionsReply}` : optionsReply;
  }
  const formatted = resolution.price ? formatPrice(resolution.price, language) : undefined;
  if (!formatted) return safeUnquotedReply(resolution, language);
  const packageComponent = packageComponentSegment(resolution, language);
  const details = priceDetailSegments(
    resolution.price as PricePayload,
    patientText,
    language,
    Boolean(packageComponent)
  );
  if (packageComponent) details.unshift(packageComponent);
  const offer = offerSegment(resolution, patientText, language, forceOffer);
  if (offer) details.push(offer);
  const detailText = joinedDetailText(details, language);
  if (resolution.price?.priceType === 'included') {
    if (language === 'ar') {
      const base = serviceName
        ? `خدمة ${serviceName} مشمولة دون سعر منفصل معتمد.`
        : 'الخدمة مشمولة دون سعر منفصل معتمد.';
      return `${base}${detailText}`;
    }
    const base = serviceName
      ? `${serviceName} is included with no separate approved price.`
      : 'This service is included with no separate approved price.';
    return `${base}${detailText}`;
  }
  if (language === 'ar') {
    if (resolution.price?.priceType === 'starting_at') {
      const amount = formatted.replace(/^ابتداءً من\s+/u, '');
      const base = serviceName
        ? `يبدأ السعر المعتمد حالياً لخدمة ${serviceName} من ${amount}.`
        : `يبدأ السعر المعتمد حالياً من ${amount}.`;
      return `${base}${detailText}`;
    }
    const base = serviceName
      ? `السعر المعتمد حالياً لخدمة ${serviceName} هو ${formatted}.`
      : `السعر المعتمد حالياً هو ${formatted}.`;
    return `${base}${detailText}`;
  }
  if (resolution.price?.priceType === 'starting_at') {
    const amount = formatted.replace(/^from\s+/iu, '');
    const base = serviceName
      ? `The currently approved price for ${serviceName} starts at ${amount}.`
      : `The currently approved price starts at ${amount}.`;
    return `${base}${detailText}`;
  }
  const base = serviceName
    ? `The currently approved price for ${serviceName} is ${formatted}.`
    : `The currently approved price is ${formatted}.`;
  return `${base}${detailText}`;
};

const groundedResolutionReply = (
  resolution: PriceResolution,
  patientText: string,
  language: 'en' | 'ar',
  forceOffer = false
): string => {
  if (resolution.matchStatus !== 'priced' && resolution.matchStatus !== 'price_options') {
    const safeReply = safeUnquotedReply(resolution, language);
    if (resolution.matchStatus !== 'quote_required' || !resolution.price) return safeReply;
    const packageComponent = packageComponentSegment(resolution, language);
    const details = priceDetailSegments(
      resolution.price,
      patientText,
      language,
      Boolean(packageComponent)
    );
    if (packageComponent) details.unshift(packageComponent);
    const offer = offerSegment(resolution, patientText, language, forceOffer);
    if (offer) details.push(offer);
    return details.length ? `${safeReply}${joinedDetailText(details, language)}` : safeReply;
  }
  return deterministicPricedReply(resolution, language, patientText, forceOffer);
};

export const groundPriceReply = (
  draft: string,
  messages: readonly BaseMessage[],
  language: PatientLanguage
): string => {
  const humanIndex = latestHumanIndex(messages);
  if (humanIndex < 0) return draft;

  const locale = localizedLanguage(language);
  const patientText = messageText(messages[humanIndex]);
  const carePreflight = latestCarePreflight(messages);
  if (
    carePreflight?.suppressPricing === true ||
    carePreflight?.suppressOffers === true ||
    carePreflight?.redFlagDetected === true
  ) {
    return safetyFirstReply(carePreflight, locale);
  }
  if (!hasCurrentSalesIntent(messages)) return draft;

  const serviceChoiceOfferFollowUp = isServiceChoiceOfferFollowUp(messages);
  const serviceChoicePriceFollowUp = isServiceChoicePriceFollowUp(messages);
  const resolutions = priceResolutions(messages);
  if (
    (hasOfferIntent(patientText) ||
      isContextualOfferFollowUp(messages) ||
      serviceChoiceOfferFollowUp) &&
    !hasPriceIntent(patientText) &&
    !serviceChoicePriceFollowUp
  ) {
    return resolutions.length
      ? resolutions
          .map((resolution) => safeOfferOnlyReply(resolution, patientText, locale))
          .join('\n')
      : safeOfferOnlyReply(undefined, patientText, locale);
  }
  if (!resolutions.length) return safeUnquotedReply(undefined, locale);
  return resolutions
    .map((resolution) =>
      groundedResolutionReply(resolution, patientText, locale, serviceChoiceOfferFollowUp)
    )
    .join('\n');
};
