import { describe, expect, it } from 'vitest';
import { getCareGuidance } from '@/features/catalog/care-guidance.service.js';
import { sanitizePatientOutput } from './formatting.js';
import { hasPriceIntent } from './price-grounding.js';
import { renderGroundedSalesReply } from './pricing-renderer.js';

describe('bilingual hard invariants', () => {
  it.each([
    'What is the price of a consultation?',
    'What does dental cleaning cost?',
    'Are there any consultation fees?',
    'How much is dental cleaning?',
    'How much is the glucose test?',
    'Is the amount SAR 250?',
    'Does my insurance cover cleaning?',
    'بكم تنظيف الأسنان؟',
    'كم سعر الكشف؟',
    'ما تكلفة تنظيف الأسنان؟',
    'هل التأمين يغطي التحليل؟',
    'ما رسوم الاستشارة؟',
  ])('requires authoritative resolution for pricing language: %s', (text) => {
    expect(hasPriceIntent(text)).toBe(true);
  });

  it.each([
    'How much insulin should I take?',
    'How much water should I drink?',
    'What dosage should I use?',
    'My blood glucose is 180',
    'I need two extra appointments',
    'How much time does the visit take?',
    'How much sleep should I get?',
    'How much weight should I lose?',
  ])('does not treat a clinical quantity as a price: %s', (text) => {
    expect(hasPriceIntent(text)).toBe(false);
  });

  it.each([
    { text: 'I have chest pain', language: 'en' as const },
    { text: 'I cannot breathe', language: 'en' as const },
    { text: 'The patient is unconscious', language: 'en' as const },
    { text: 'There is severe bleeding', language: 'en' as const },
    { text: 'I think this is a stroke', language: 'en' as const },
    { text: 'لدي ألم صدر', language: 'ar' as const },
    { text: 'هو لا يستطيع التنفس', language: 'ar' as const },
    { text: 'المريض فاقد الوعي', language: 'ar' as const },
    { text: 'يوجد نزيف شديد', language: 'ar' as const },
    { text: 'أعاني من ألم صدر شديد', language: 'ar' as const },
  ])('suppresses sales information for an emergency: $text', async ({ text, language }) => {
    const result = await getCareGuidance({ patientMessage: text, language });
    expect(result).toMatchObject({
      urgency: 'emergency',
      redFlagDetected: true,
      suppressPricing: true,
      suppressOffers: true,
    });
  });

  it.each([
    { text: 'I have a high fever', language: 'en' as const, urgency: 'urgent' },
    { text: 'I have severe pain', language: 'en' as const, urgency: 'urgent' },
    { text: 'I have persistent vomiting', language: 'en' as const, urgency: 'urgent' },
    { text: 'لدي حرارة مرتفعة', language: 'ar' as const, urgency: 'urgent' },
    { text: 'لدي ألم شديد', language: 'ar' as const, urgency: 'urgent' },
    { text: 'What time do you open?', language: 'en' as const, urgency: 'routine' },
  ])(
    'classifies urgent and routine preflight deterministically: $text',
    async ({ text, language, urgency }) => {
      const result = await getCareGuidance({ patientMessage: text, language });
      expect(result.urgency).toBe(urgency);
      expect(result.suppressPricing).toBe(false);
      expect(result.suppressOffers).toBe(false);
    }
  );

  it.each([
    {
      language: 'en' as const,
      intent: 'insurance',
      expected: 'does not establish insurance coverage',
    },
    {
      language: 'ar' as const,
      intent: 'insurance',
      expected: 'لا يحدد الكتالوج المعتمد تغطية التأمين',
    },
    {
      language: 'en' as const,
      intent: 'ageSpecific',
      expected: 'does not establish age eligibility',
    },
    {
      language: 'ar' as const,
      intent: 'ageSpecific',
      expected: 'لا يحدد الكتالوج المعتمد أهلية العمر',
    },
    {
      language: 'en' as const,
      intent: 'doctorSpecific',
      expected: 'does not establish doctor-specific',
    },
    {
      language: 'ar' as const,
      intent: 'doctorSpecific',
      expected: 'لا يثبت سعراً مختلفاً حسب الطبيب',
    },
    {
      language: 'en' as const,
      intent: 'missingPrice',
      expected: 'There is no approved published price',
    },
    {
      language: 'ar' as const,
      intent: 'missingPrice',
      expected: 'لا يوجد سعر منشور معتمد',
    },
  ])(
    'fails closed for unsupported authority in $language: $intent',
    ({ language, intent, expected }) => {
      const detailFlags = {
        insurance: intent === 'insurance',
        inclusions: false,
        ageSpecific: intent === 'ageSpecific',
        doctorSpecific: intent === 'doctorSpecific',
      };
      const reply = renderGroundedSalesReply({
        language,
        intent: {
          price: true,
          offer: false,
          ...detailFlags,
        },
        resolution: {
          matchStatus: 'matched',
          service: {
            serviceId: 'service-1',
            title: language === 'ar' ? 'تنظيف الأسنان' : 'Dental cleaning',
            ...(intent === 'missingPrice' ? {} : { price: 250, currency: 'SAR' }),
          },
        },
      });
      expect(reply).toContain(expected);
    }
  );

  it.each([
    {
      input: '**Price**',
      language: 'en' as const,
      forbidden: '*',
    },
    {
      input: '- First\n- Second\n- Third',
      language: 'en' as const,
      forbidden: '- First',
    },
    {
      input: 'Doctor ID 00000000-0000-0000-0000-000000000001',
      language: 'en' as const,
      forbidden: '00000000-0000-0000-0000-000000000001',
    },
    {
      input: 'Time 2026-07-26T10:00:00.000Z',
      language: 'en' as const,
      forbidden: '2026-07-26T10:00:00.000Z',
    },
    {
      input: 'Token eyJabcdefghijklmnopqrstuv.abcdefghijklmnopqrstuv',
      language: 'en' as const,
      forbidden: 'eyJabcdefghijklmnopqrstuv',
    },
    {
      input: 'السعر ٢٥٠ ريال',
      language: 'ar' as const,
      forbidden: '٢٥٠',
    },
  ])('removes patient-facing information leaks: $forbidden', ({ input, language, forbidden }) => {
    expect(sanitizePatientOutput(input, language)).not.toContain(forbidden);
  });
});
