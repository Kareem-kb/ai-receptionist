import { HumanMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import {
  detectPatientLanguage,
  enforceGreetingPolicy,
  extractTextContent,
  sanitizePatientOutput,
} from './formatting.js';

describe('patient formatting contract', () => {
  it('extracts only patient text from Responses API content blocks', () => {
    const output = extractTextContent([
      {
        type: 'text',
        text: 'Hi, how can I help you today?',
        annotations: [],
        phase: 'final_answer',
      },
    ]);

    expect(output).toBe('Hi, how can I help you today?');
    expect(output).not.toContain('"type"');
    expect(output).not.toContain('final_answer');
  });

  it('does not expose non-text response blocks', () => {
    expect(
      extractTextContent([
        { type: 'reasoning', summary: 'internal reasoning' },
        { type: 'text', text: 'Your appointment is available.' },
      ])
    ).toBe('Your appointment is available.');
  });

  it('removes star formatting, internal doctor IDs, raw timestamps, and slot tokens', () => {
    const output = sanitizePatientOutput(
      [
        '**Available**',
        'Doctor ID: 1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d',
        'Time: 2026-07-18T07:00:00.000Z',
        'eyJkb2N0b3JJZCI6ImFiYyJ9.ABCDEFGHIJKLMNOPQRSTUVWXYZ123456',
      ].join('\n'),
      'en'
    );
    expect(output).not.toContain('*');
    expect(output).not.toMatch(/Doctor ID|2026-07-18T|eyJ/);
  });

  it('uses grammatically correct Arabic when sanitization leaves no patient-safe text', () => {
    expect(sanitizePatientOutput('Doctor ID: internal-only', 'ar')).toBe(
      'عذرًا، حدث خلل مؤقت. حاول مرة أخرى، وإذا استمر الخلل فيُرجى التواصل مع قسم الاستقبال.'
    );
  });

  it('deduplicates English and Arabic doctor honorifics in patient replies', () => {
    expect(sanitizePatientOutput('Your appointment is with Dr. Dr. Yasmin Tariq.', 'en')).toBe(
      'Your appointment is with Dr. Yasmin Tariq.'
    );
    expect(sanitizePatientOutput('موعدك مع الدكتورة د. ياسمين طارق.', 'ar')).toBe(
      'موعدك مع الدكتورة ياسمين طارق.'
    );
  });

  it('always renders Western digits in Arabic patient replies', () => {
    expect(sanitizePatientOutput('موعدك الساعة ٤:٣٠ في الطابق ۲.', 'ar')).toBe(
      'موعدك الساعة 4:30 في الطابق 2.'
    );
  });

  it('converts flat dash choices to numbered choices without changing internal hyphens', () => {
    expect(
      sanitizePatientOutput(
        '- Morning appointment\n– Afternoon appointment\n— Evening appointment\nEmail: follow-up@example.com',
        'en'
      )
    ).toBe(
      '1. Morning appointment\n2. Afternoon appointment\n3. Evening appointment\nEmail: follow-up@example.com'
    );
  });

  it('does not switch to Arabic because one Arabic character appears in English', () => {
    expect(detectPatientLanguage([new HumanMessage('Can I book on Tuesday ا')])).toBe('en');
  });

  it('keeps a clearly Arabic turn in Arabic', () => {
    expect(detectPatientLanguage([new HumanMessage('أبغى موعد تنظيف أسنان')])).toBe('ar');
  });

  it('keeps only one greeting and does not restart a generic greeting later', () => {
    expect(
      enforceGreetingPolicy('وعليكم السلام، أهلاً وسهلاً، مرحباً. الموعد متاح.', {
        hasPriorAssistant: true,
        latestUserSentIslamicGreeting: true,
      })
    ).toBe('وعليكم السلام. الموعد متاح.');
    expect(
      enforceGreetingPolicy('أهلاً، الموعد متاح.', {
        hasPriorAssistant: true,
        latestUserSentIslamicGreeting: false,
      })
    ).toBe('الموعد متاح.');
  });

  it('does not remove greeting-like letters from inside English words', () => {
    expect(
      enforceGreetingPolicy('Hi, this option, which is current, is available.', {
        hasPriorAssistant: false,
        latestUserSentIslamicGreeting: false,
      })
    ).toBe('Hi, this option, which is current, is available.');
    expect(
      enforceGreetingPolicy('Hi, this option, which is current, is available.', {
        hasPriorAssistant: true,
        latestUserSentIslamicGreeting: false,
      })
    ).toBe('this option, which is current, is available.');
  });

  it('keeps English punctuation when duplicate English greetings are removed', () => {
    expect(
      enforceGreetingPolicy('Hello, hi, your appointment is ready.', {
        hasPriorAssistant: false,
        latestUserSentIslamicGreeting: false,
      })
    ).toBe('Hello, your appointment is ready.');
  });

  it('does not remove Arabic greeting letters from inside ordinary words', () => {
    expect(
      enforceGreetingPolicy('استهلاك المواد مسجل، وهذه الاستهلاكات مطلوبة.', {
        hasPriorAssistant: true,
        latestUserSentIslamicGreeting: false,
      })
    ).toBe('استهلاك المواد مسجل، وهذه الاستهلاكات مطلوبة.');
  });
});
