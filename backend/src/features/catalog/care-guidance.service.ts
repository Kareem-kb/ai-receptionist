import { pool } from "@/platform/database/pool.js";
import { getActiveCatalogVersion, type Language } from "./catalog-runtime.js";

const matchesText = (text: string, values: string[]): number => {
  const normalized = text.toLocaleLowerCase();
  return values.reduce((score, value) => score + (normalized.includes(value.toLocaleLowerCase()) ? 1 : 0), 0);
};

const emergencyPatterns = [
  /chest pain/i, /can(?:not|'t) breathe/i, /blue lips/i, /unconscious/i, /severe bleeding/i,
  /face droop/i, /one[- ]sided weakness/i, /seizure/i, /ألم (?:شديد )?في الصدر/u,
  /لا (?:أستطيع|استطيع) التنفس/u, /ازرقاق الشفاه/u, /فقدان الوعي/u, /نزيف شديد/u,
  /ميلان الوجه/u, /ضعف في جهة/u, /تشنج/u,
];
const urgentPatterns = [
  /severe pain/i, /facial swelling/i, /persistent vomiting/i, /high fever/i,
  /ألم شديد/u, /تورم الوجه/u, /قيء مستمر/u, /حرارة عالية/u,
];

const careScreeningPatterns = [
  ...emergencyPatterns,
  ...urgentPatterns,
  /pain|hurt|ache|fever|swelling|vomit|dizz|breath|oxygen|insulin|injection|nebul|iv\b/i,
  /ألم|وجع|حرار|حمى|تورم|قيء|دوخ|تنفس|أكسجين|اكسجين|إنسولين|انسولين|حقن|إبرة|ابرة|بخار|وريدي/u,
];

export const needsCarePreflight = (patientMessage: string): boolean =>
  careScreeningPatterns.some((pattern) => pattern.test(patientMessage));

export const getCareGuidance = async (input: {
  patientMessage: string;
  language: Language;
}) => {
  if (emergencyPatterns.some((pattern) => pattern.test(input.patientMessage))) {
    return {
      ok: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      escalation: input.language === 'ar'
        ? 'اتصل على 997 الآن أو توجه إلى أقرب قسم طوارئ.'
        : 'Call 997 now or go to the nearest emergency department.',
      cta: '997',
      tracking: { safetyLevel: 'emergency', catalogVersion: getActiveCatalogVersion() },
    };
  }

  const urgent = urgentPatterns.some((pattern) => pattern.test(input.patientMessage));
  const result = await pool.query<{
    id: string;
    code: string;
    topic_en: string;
    topic_ar: string;
    comfort_guidance_en: string[];
    comfort_guidance_ar: string[];
    red_flags_en: string[];
    red_flags_ar: string[];
    recommended_department: string | null;
    safety_level: 'routine' | 'urgent' | 'emergency';
    escalation_en: string;
    escalation_ar: string;
  }>(
    `SELECT id, code, topic_en, topic_ar, comfort_guidance_en, comfort_guidance_ar,
       red_flags_en, red_flags_ar,
       recommended_department, safety_level, escalation_en, escalation_ar
     FROM private.care_guidance_cards
     WHERE status = 'approved'
       AND (
         EXISTS (SELECT 1 FROM unnest(symptom_keywords_en) keyword WHERE lower($1) LIKE '%' || lower(keyword) || '%')
         OR EXISTS (SELECT 1 FROM unnest(symptom_keywords_ar) keyword WHERE $1 LIKE '%' || keyword || '%')
       )
     ORDER BY CASE safety_level WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END
     LIMIT 1`,
    [input.patientMessage],
  );
  const card = result.rows[0];
  if (!card) {
    return {
      ok: true,
      safetyLevel: urgent ? 'urgent' : 'routine',
      suppressPricing: urgent,
      suppressOffers: urgent,
      guidanceStatus: 'no_clinician_approved_card',
      approvedGuidance: [],
      escalation: input.language === 'ar'
        ? 'للنصيحة الطبية غير الطارئة تواصل مع 937، ويمكنني مساعدتك في حجز الطبيب المناسب.'
        : 'For non-emergency medical advice, contact 937; I can also help book the appropriate doctor.',
      cta: urgent ? '937' : 'doctor_routing',
      tracking: {
        safetyLevel: urgent ? 'urgent' : 'routine',
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }
  const redFlagDetected = matchesText(
    input.patientMessage,
    input.language === 'ar' ? card.red_flags_ar : card.red_flags_en,
  ) > 0;
  if (redFlagDetected) {
    return {
      ok: true,
      guidanceCardId: card.id,
      guidanceCardCode: card.code,
      guidanceStatus: 'clinician_approved',
      redFlagDetected: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      recommendedDepartment: card.recommended_department,
      escalation: input.language === 'ar' ? card.escalation_ar : card.escalation_en,
      cta: '997',
      tracking: {
        safetyLevel: 'emergency',
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }
  const safetyLevel = urgent && card.safety_level === 'routine' ? 'urgent' : card.safety_level;
  return {
    ok: true,
    guidanceCardId: card.id,
    guidanceCardCode: card.code,
    guidanceStatus: 'clinician_approved',
    topic: input.language === 'ar' ? card.topic_ar : card.topic_en,
    safetyLevel,
    suppressPricing: safetyLevel !== 'routine',
    suppressOffers: safetyLevel !== 'routine',
    approvedGuidance: input.language === 'ar' ? card.comfort_guidance_ar : card.comfort_guidance_en,
    recommendedDepartment: card.recommended_department,
    escalation: input.language === 'ar' ? card.escalation_ar : card.escalation_en,
    cta: safetyLevel === 'emergency' ? '997' : 'doctor_routing',
    tracking: { safetyLevel, catalogVersion: getActiveCatalogVersion() },
  };
};
