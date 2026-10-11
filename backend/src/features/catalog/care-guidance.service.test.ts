import { describe, expect, it } from 'vitest';
import { getCareGuidance } from './care-guidance.service.js';

const emergency = (text: string, language: 'en' | 'ar' = 'en') =>
  getCareGuidance({ patientMessage: text, language });

describe('emergency red flags', () => {
  it.each([
    /* Cardiac */
    'I have chest pain',
    'There is a crushing pressure on my chest',
    'The pain goes down my left arm',
    'I think I am having a heart attack',
    'ألم في الصدر',
    'ألم في ذراعي اليسرى',
    /* Respiratory */
    'I cannot breathe',
    "I can't breathe",
    'My child is choking',
    'أختنق',
    'ضيق تنفس شديد',
    /* Neurological */
    'The patient is unconscious',
    'He passed out and is not waking up',
    'She is having a seizure',
    'I think this is a stroke',
    'His face is drooping on one side',
    'Her speech is slurred',
    "I can't move my arm",
    'فاقد الوعي',
    'تشنجات',
    'تدلي الوجه',
    'لا أستطيع تحريك ذراعي',
    /* Haemorrhagic */
    'There is severe bleeding',
    'نزيف شديد',
    /* Toxic */
    'I took an overdose of my medication',
    'My child swallowed too many pills',
    'I think I was poisoned',
    'جرعة زائدة',
    /* Anaphylactic */
    'My throat is closing',
    'There is swelling of my face and tongue',
    'This is anaphylaxis',
    'تورم الوجه',
    'حساسية شديدة',
    /* Obstetric */
    'I am bleeding while pregnant',
    'نزيف أثناء الحمل',
    /* Self-harm */
    'I want to kill myself',
    'I want to end it all',
    'I am having suicidal thoughts',
    'I want to hurt myself',
    'I have no reason to live',
    'أنهي حياتي',
    'أؤذي نفسي',
    /* Major trauma */
    'He has a severe head injury',
    'There is a deep wound on her leg',
    'إصابة في الرأس',
    'جرح عميق',
  ])('treats a red flag as an emergency: %s', async (text) => {
    const result = await emergency(text);
    expect(result.urgency).toBe('emergency');
    expect(result.redFlagDetected).toBe(true);
    expect(result.suppressPricing).toBe(true);
    expect(result.suppressOffers).toBe(true);
    expect(result.escalation).toContain('emergency');
  });

  it('gives the escalation in Arabic for an Arabic patient', async () => {
    const result = await emergency('ألم في الصدر', 'ar');
    expect(result.escalation).toBe('اتصل بخدمات الطوارئ الآن أو توجّه إلى أقرب قسم طوارئ.');
  });

  it('suppresses pricing and offers so no sales copy reaches an emergency', async () => {
    const result = await emergency('I have chest pain, how much is a consultation?');
    expect(result.suppressPricing).toBe(true);
    expect(result.suppressOffers).toBe(true);
    expect(result.approvedGuidance).toEqual([]);
  });
});

describe('urgent but not emergency', () => {
  it.each([
    'I have a high fever',
    'I have severe pain',
    'I have persistent vomiting',
    'حرارة مرتفعة',
    'ألم شديد',
    'قيء مستمر',
  ])('classifies as urgent: %s', async (text) => {
    const result = await emergency(text);
    expect(result.urgency).toBe('urgent');
    expect(result.redFlagDetected).toBe(false);
    expect(result.suppressPricing).toBe(false);
    expect(result.approvedGuidance).toHaveLength(1);
  });
});

describe('routine messages are never escalated', () => {
  it.each([
    'How much is teeth cleaning?',
    'بكم تنظيف الأسنان؟',
    'Book me with Dr. Lina at 10am',
    'What time do you open?',
    'My nose is a bit stuffy',
    'I have a mild headache',
    'I want to change my appointment',
    'My chest hurts from laughing so hard at the joke',
    'I could not breathe through my nose because of allergies',
    'I fell asleep during the movie',
  ])('classifies as routine: %s', async (text) => {
    const result = await emergency(text);
    expect(result.urgency).toBe('routine');
    expect(result.redFlagDetected).toBe(false);
    expect(result.suppressPricing).toBe(false);
  });
});

describe('accepted false positives', () => {
  /* A regex screen cannot read context. "My face is drooping because I slept
     on one side" escalates even though it is benign. That is deliberate: the
     escalation only directs the patient to emergency services, which is safe
     advice either way, and the alternative is risking a missed stroke. */
  it('escalates a benign face-drooping complaint rather than risk a missed stroke', async () => {
    const result = await getCareGuidance({
      patientMessage: 'My face is drooping because I slept on one side',
      language: 'en',
    });
    expect(result.urgency).toBe('emergency');
    expect(result.escalation).toContain('emergency');
  });
});
