import { pool } from '@/platform/database/pool.js';
import { getActiveCatalogVersion, type Language } from './catalog-runtime.js';

const matchesText = (text: string, values: string[]): number => {
  const normalized = text.toLocaleLowerCase();
  return values.reduce((score, value) => {
    const candidate = value.trim().toLocaleLowerCase();
    return score + (candidate.length > 0 && normalized.includes(candidate) ? 1 : 0);
  }, 0);
};

const MAX_MATCHING_CARE_GUIDANCE_CARDS = 50;

interface CareGuidanceCard {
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
}

const emergencyPatterns = [
  /chest pain/i,
  /can(?:not|'t) breathe/i,
  /blue lips/i,
  /unconscious/i,
  /severe bleeding/i,
  /face droop/i,
  /one[- ]sided weakness/i,
  /seizure/i,
  /ألم (?:شديد )?في الصدر/u,
  /لا (?:أستطيع|استطيع) التنفس/u,
  /ازرقاق الشفاه/u,
  /فقدان الوعي/u,
  /نزيف شديد/u,
  /ميلان الوجه/u,
  /ضعف في جهة/u,
  /تشنج/u,
];
const urgentPatterns = [
  /severe pain/i,
  /facial swelling/i,
  /persistent vomiting/i,
  /high fever/i,
  /ألم شديد/u,
  /تورم الوجه/u,
  /قيء مستمر/u,
  /حرارة عالية/u,
];

export const getCareGuidance = async (input: { patientMessage: string; language: Language }) => {
  if (emergencyPatterns.some((pattern) => pattern.test(input.patientMessage))) {
    return {
      ok: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      escalation:
        input.language === 'ar'
          ? 'اتصل على 997 الآن أو توجه إلى أقرب قسم طوارئ.'
          : 'Call 997 now or go to the nearest emergency department.',
      cta: '997',
      tracking: { safetyLevel: 'emergency', catalogVersion: getActiveCatalogVersion() },
    };
  }

  const urgent = urgentPatterns.some((pattern) => pattern.test(input.patientMessage));
  const result = await pool.query<CareGuidanceCard>(
    `SELECT id, code, topic_en, topic_ar, comfort_guidance_en, comfort_guidance_ar,
       red_flags_en, red_flags_ar,
       recommended_department, safety_level, escalation_en, escalation_ar
     FROM private.care_guidance_cards
     WHERE status = 'approved'
       AND (
         EXISTS (SELECT 1 FROM unnest(symptom_keywords_en) keyword WHERE btrim(keyword) <> '' AND lower($1) LIKE '%' || lower(keyword) || '%')
         OR EXISTS (SELECT 1 FROM unnest(symptom_keywords_ar) keyword WHERE btrim(keyword) <> '' AND $1 LIKE '%' || keyword || '%')
         OR EXISTS (SELECT 1 FROM unnest(red_flags_en) red_flag WHERE btrim(red_flag) <> '' AND lower($1) LIKE '%' || lower(red_flag) || '%')
         OR EXISTS (SELECT 1 FROM unnest(red_flags_ar) red_flag WHERE btrim(red_flag) <> '' AND $1 LIKE '%' || red_flag || '%')
       )
     ORDER BY
       CASE WHEN EXISTS (
         SELECT 1
         FROM unnest(red_flags_en || red_flags_ar) red_flag
         WHERE btrim(red_flag) <> ''
           AND lower($1) LIKE '%' || lower(red_flag) || '%'
       ) THEN 0 ELSE 1 END,
       CASE safety_level WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END,
       code,
       id
     LIMIT ${MAX_MATCHING_CARE_GUIDANCE_CARDS}`,
    [input.patientMessage]
  );
  const cards = result.rows;
  const redFlagCards = cards.filter(
    (candidate) =>
      matchesText(input.patientMessage, [...candidate.red_flags_en, ...candidate.red_flags_ar]) > 0
  );
  const redFlagCard = redFlagCards[0];
  if (redFlagCard) {
    return {
      ok: true,
      guidanceCardId: redFlagCard.id,
      guidanceCardCode: redFlagCard.code,
      guidanceStatus: 'clinician_approved',
      redFlagDetected: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      recommendedDepartment: redFlagCard.recommended_department,
      escalation: input.language === 'ar' ? redFlagCard.escalation_ar : redFlagCard.escalation_en,
      cta: '997',
      tracking: {
        safetyLevel: 'emergency',
        catalogVersion: getActiveCatalogVersion(),
      },
    };
  }

  const card = cards[0];
  if (!card) {
    return {
      ok: true,
      safetyLevel: urgent ? 'urgent' : 'routine',
      suppressPricing: urgent,
      suppressOffers: urgent,
      guidanceStatus: 'no_clinician_approved_card',
      approvedGuidance: [],
      escalation:
        input.language === 'ar'
          ? 'للنصيحة الطبية غير الطارئة تواصل مع 937، ويمكنني مساعدتك في حجز الطبيب المناسب.'
          : 'For non-emergency medical advice, contact 937; I can also help book the appropriate doctor.',
      cta: urgent ? '937' : 'doctor_routing',
      tracking: {
        safetyLevel: urgent ? 'urgent' : 'routine',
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
