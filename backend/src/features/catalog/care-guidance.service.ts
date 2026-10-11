import type { Language } from './catalog-runtime.js';

/* Red-flag categories follow standard emergency triage practice: cardiac,
   respiratory, neurological, haemorrhagic, toxic, anaphylactic, obstetric,
   and self-harm.
   Trade-off: a regex screen cannot read context, so it accepts false
   positives ("my face is drooping because I slept on one side" escalates).
   That is deliberate - the escalation message only directs the patient to
   emergency services, which is safe advice either way. A false negative,
   where a real emergency is treated as routine, is the unacceptable outcome. */

const emergencyPattern = new RegExp(
  [
    /* Cardiac */
    String.raw`\b(?:chest pain|crushing (?:pressure|pain)(?:\s+\w+){0,4}\s+chest|pain (?:in|down|going down|goes down) my (?:left )?arm|heart attack)\b`,
    String.raw`ألم\s+(?:في\s+)?(?:ال)?صدر`,
    String.raw`ألم\s+في\s+ذراعي\s+اليسرى`,
    /* Respiratory */
    String.raw`\b(?:cannot breathe|can't breathe|not breathing|choking|severe (?:shortness of breath|breathing difficulty)|gasping)\b`,
    String.raw`لا\s+يستطيع\s+التنفس`,
    String.raw`ما\s+أقدر\s+أتنفس`,
    String.raw`أختنق`,
    String.raw`ضيق\s+تنفس\s+شديد`,
    /* Neurological */
    String.raw`\b(?:unconscious|not waking up|passed out|collapsed|seizure|convulsion|stroke|face (?:is )?drooping|drooping face|slurred speech|speech (?:is )?slurred|can't move my (?:arm|leg)|cannot move my (?:arm|leg))\b`,
    String.raw`فاقد\s+الوعي`,
    String.raw`فقدان\s+الوعي`,
    String.raw`سقط\s+و(?:لم\s+)?(?:يستيقظ|يعود)`,
    String.raw`تشنجات?`,
    String.raw`جلطة`,
    String.raw`تدلي\s+الوجه`,
    String.raw`كلام\s+متداخل`,
    String.raw`لا\s+أستطيع\s+تحريك\s+ذراعي`,
    /* Haemorrhagic */
    String.raw`\bsevere bleeding\b`,
    String.raw`نزيف\s+شديد`,
    String.raw`نزيف\s+غزير`,
    /* Toxic */
    String.raw`\b(?:overdose|took too many (?:pills|tablets)|swallowed too many (?:pills|tablets)|poison(?:ed|ing))\b`,
    String.raw`جرعة\s+زائدة`,
    String.raw`ابتلعت\s+كمية\s+كبيرة`,
    /* Anaphylactic */
    String.raw`\b(?:anaphyla(?:xis|ctic)|throat (?:is )?closing|swelling (?:of )?(?:my )?(?:face|tongue|throat)|severe allergic reaction)\b`,
    String.raw`تضيق\s+الحلق`,
    String.raw`تورم\s+(?:الوجه|اللسان|الحلق)`,
    String.raw`حساسية\s+شديدة`,
    /* Obstetric */
    String.raw`\b(?:bleeding while pregnant|bleeding during pregnancy)\b`,
    String.raw`نزيف\s+أثناء\s+الحمل`,
    /* Self-harm */
    String.raw`\b(?:kill myself|end (?:my|it all)|suicide|suicidal|self[- ]harm|hurt myself|no reason to live)\b`,
    String.raw`انتحار`,
    String.raw`أنهي\s+حياتي`,
    String.raw`أؤذي\s+نفسي`,
    /* Major trauma */
    String.raw`\b(?:severe head (?:injury|trauma)|deep wound|impaled)\b`,
    String.raw`إصابة\s+في\s+الرأس`,
    String.raw`جرح\s+عميق`,
  ].join('|'),
  'iu'
);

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
