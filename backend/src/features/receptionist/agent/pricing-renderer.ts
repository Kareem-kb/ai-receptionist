import type { CarePreflight, ServiceResolution } from './pricing-results.js';

interface SalesIntent {
  price: boolean;
  offer: boolean;
  insurance: boolean;
  inclusions: boolean;
  ageSpecific: boolean;
  doctorSpecific: boolean;
}

const formatNumber = (value: number): string =>
  Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace(/0+$/u, '').replace(/\.$/u, '');

const formatAmount = (amount: number, currency: string, language: 'en' | 'ar'): string =>
  language === 'ar' ? `${formatNumber(amount)} ${currency}` : `${currency} ${formatNumber(amount)}`;

const formatPromotion = (
  promotion: NonNullable<ServiceResolution['promotions']>[number],
  currency: string,
  language: 'en' | 'ar'
): string => {
  const discount =
    promotion.discountType === 'percentage'
      ? language === 'ar'
        ? `خصم ${formatNumber(promotion.discountValue)}%`
        : `${formatNumber(promotion.discountValue)}% discount`
      : language === 'ar'
        ? `خصم بقيمة ${formatAmount(promotion.discountValue, currency, language)}`
        : `${formatAmount(promotion.discountValue, currency, language)} discount`;
  const description = promotion.description?.trim();
  return description
    ? `${promotion.title}: ${discount}. ${description}`
    : `${promotion.title}: ${discount}.`;
};

const renderCandidates = (resolution: ServiceResolution, language: 'en' | 'ar'): string => {
  const candidates = (resolution.candidates ?? []).slice(0, 3);
  const heading =
    language === 'ar'
      ? 'وجدت أكثر من خدمة مطابقة. أي خدمة تقصد؟'
      : 'I found more than one matching service. Which one do you mean?';
  if (!candidates.length) return heading;
  return `${heading}\n${candidates
    .map((candidate, index) => `${index + 1}. ${candidate.title}`)
    .join('\n')}`;
};

const unsupportedDetailSegments = (
  patientIntent: SalesIntent,
  resolution: ServiceResolution,
  serviceName: string,
  language: 'en' | 'ar'
): string[] => {
  const segments: string[] = [];
  if (patientIntent.inclusions) {
    const components = resolution.packageComponents ?? [];
    if (components.length) {
      const formatted = components
        .slice(0, 10)
        .map((component) =>
          component.quantity === 1
            ? component.title
            : `${formatNumber(component.quantity)} × ${component.title}`
        )
        .join(language === 'ar' ? '، ' : ', ');
      segments.push(
        language === 'ar'
          ? `مكونات الباقة المعتمدة: ${formatted}.`
          : `Approved package components: ${formatted}.`
      );
    } else {
      segments.push(
        language === 'ar'
          ? `لا يسجل الكتالوج المعتمد مكونات باقة أو تفاصيل شمول إضافية لخدمة ${serviceName}.`
          : `The approved catalog does not list package components or additional inclusion details for ${serviceName}.`
      );
    }
  }
  if (patientIntent.insurance) {
    segments.push(
      language === 'ar'
        ? 'لا يحدد الكتالوج المعتمد تغطية التأمين أو مبلغ التحمل. يرجى التحقق من شركة التأمين أو العيادة.'
        : 'The approved catalog does not establish insurance coverage or copay. Please verify with the insurer or clinic.'
    );
  }
  if (patientIntent.ageSpecific) {
    segments.push(
      language === 'ar'
        ? 'لا يحدد الكتالوج المعتمد أهلية العمر لهذه الخدمة. يجب تأكيدها مع العيادة.'
        : 'The approved catalog does not establish age eligibility for this service. The clinic must confirm it.'
    );
  }
  if (patientIntent.doctorSpecific) {
    segments.push(
      language === 'ar'
        ? 'السعر المنشور خاص بالخدمة ولا يثبت سعراً مختلفاً حسب الطبيب أو الرتبة.'
        : 'The published price is service-level and does not establish doctor-specific or rank-specific pricing.'
    );
  }
  return segments;
};

export const renderSafetyReply = (
  preflight: CarePreflight | undefined,
  language: 'en' | 'ar'
): string | undefined => {
  if (!preflight) return undefined;
  if (preflight.urgency === 'emergency' || preflight.redFlagDetected) {
    if (preflight.escalation?.trim()) return preflight.escalation.trim();
    if (preflight.guidance?.trim()) return preflight.guidance.trim();
    return language === 'ar'
      ? 'اتصل بخدمات الطوارئ الآن أو توجّه إلى أقرب قسم طوارئ.'
      : 'Contact emergency services now or go to the nearest emergency department.';
  }
  if (preflight.urgency === 'urgent') {
    if (preflight.guidance?.trim()) return preflight.guidance.trim();
    const approved = preflight.approvedGuidance?.find((item) => item.trim());
    if (approved) return approved.trim();
  }
  return undefined;
};

export const renderGroundedSalesReply = (input: {
  resolution: ServiceResolution | undefined;
  intent: SalesIntent;
  language: 'en' | 'ar';
}): string => {
  const { resolution, intent, language } = input;
  if (!resolution) {
    return language === 'ar'
      ? 'تعذّر التحقق من معلومات معتمدة لهذه الخدمة حالياً، لذلك لن أذكر سعراً أو عرضاً.'
      : 'I could not verify approved information for that service, so I cannot quote a price or promotion.';
  }
  if (resolution.matchStatus === 'ambiguous') return renderCandidates(resolution, language);
  if (resolution.matchStatus !== 'matched' || !resolution.service) {
    return language === 'ar'
      ? 'لم أجد خدمة مطابقة بسعر منشور معتمد. ما اسم الخدمة أو الإجراء المقصود؟'
      : 'I could not find a matching service with an approved published price. What service or procedure do you mean?';
  }

  const serviceName =
    resolution.service.title?.trim() || (language === 'ar' ? 'الخدمة' : 'the service');
  const currency = resolution.service.currency?.trim() || 'SAR';
  const segments: string[] = [];

  if (intent.price) {
    if (typeof resolution.service.price === 'number' && Number.isFinite(resolution.service.price)) {
      segments.push(
        language === 'ar'
          ? `السعر الثابت المعتمد لخدمة ${serviceName} هو ${formatAmount(
              resolution.service.price,
              currency,
              language
            )}.`
          : `The approved fixed price for ${serviceName} is ${formatAmount(
              resolution.service.price,
              currency,
              language
            )}.`
      );
    } else {
      segments.push(
        language === 'ar'
          ? `لا يوجد سعر منشور معتمد لخدمة ${serviceName} حالياً.`
          : `There is no approved published price for ${serviceName}.`
      );
    }
  }

  if (intent.offer) {
    const promotions = (resolution.promotions ?? []).slice(0, 3);
    if (promotions.length) {
      const label = language === 'ar' ? 'العروض النشطة المعتمدة:' : 'Approved active promotions:';
      segments.push(
        `${label}\n${promotions
          .map(
            (promotion, index) => `${index + 1}. ${formatPromotion(promotion, currency, language)}`
          )
          .join('\n')}`
      );
    } else {
      segments.push(
        language === 'ar'
          ? `لم أجد عرضاً نشطاً معتمداً لخدمة ${serviceName}.`
          : `I could not verify an approved active promotion for ${serviceName}.`
      );
    }
  }

  segments.push(...unsupportedDetailSegments(intent, resolution, serviceName, language));
  return segments.join('\n\n');
};
