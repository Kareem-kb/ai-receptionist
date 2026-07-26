import type { Language } from './catalog-runtime.js';

const emergencyPattern =
  /\b(?:chest pain|cannot breathe|unconscious|severe bleeding|stroke)\b|ألم\s+صدر|لا\s+يستطيع\s+التنفس|فاقد\s+الوعي|نزيف\s+شديد/iu;
const urgentPattern =
  /\b(?:high fever|severe pain|persistent vomiting)\b|حرارة\s+مرتفعة|ألم\s+شديد|قيء\s+مستمر/iu;

export const getCareGuidance = async (input: { patientMessage: string; language: Language }) => {
  if (emergencyPattern.test(input.patientMessage)) {
    const escalation =
      input.language === 'ar'
        ? 'اتصل بخدمات الطوارئ الآن أو توجّه إلى أقرب قسم طوارئ.'
        : 'Contact emergency services now or go to the nearest emergency department.';
    return {
      ok: true,
      urgency: 'emergency',
      redFlagDetected: true,
      suppressPricing: true,
      suppressOffers: true,
      escalation,
      approvedGuidance: [],
      guidance: escalation,
      rules: [],
    };
  }
  const urgent = urgentPattern.test(input.patientMessage);
  const guidance = urgent
    ? input.language === 'ar'
      ? 'اطلب تقييماً طبياً عاجلاً اليوم. إذا ساءت الأعراض أو ظهرت صعوبة في التنفس فتوجّه للطوارئ فوراً.'
      : 'Seek urgent medical assessment today. If symptoms worsen or breathing becomes difficult, seek emergency care immediately.'
    : undefined;
  return {
    ok: true,
    urgency: urgent ? 'urgent' : 'routine',
    redFlagDetected: false,
    suppressPricing: false,
    suppressOffers: false,
    approvedGuidance: guidance ? [guidance] : [],
    ...(guidance ? { guidance } : {}),
    rules: [],
  };
};
