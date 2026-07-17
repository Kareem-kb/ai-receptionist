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
    const output = extractTextContent([{
      type: 'text',
      text: 'Hi, how can I help you today?',
      annotations: [],
      phase: 'final_answer',
    }]);

    expect(output).toBe('Hi, how can I help you today?');
    expect(output).not.toContain('"type"');
    expect(output).not.toContain('final_answer');
  });

  it('does not expose non-text response blocks', () => {
    expect(extractTextContent([
      { type: 'reasoning', summary: 'internal reasoning' },
      { type: 'text', text: 'Your appointment is available.' },
    ])).toBe('Your appointment is available.');
  });

  it('removes star formatting, internal doctor IDs, raw timestamps, and slot tokens', () => {
    const output = sanitizePatientOutput([
      '**Available**',
      'Doctor ID: 1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d',
      'Time: 2026-07-18T07:00:00.000Z',
      'eyJkb2N0b3JJZCI6ImFiYyJ9.ABCDEFGHIJKLMNOPQRSTUVWXYZ123456',
    ].join('\n'), 'en');
    expect(output).not.toContain('*');
    expect(output).not.toMatch(/Doctor ID|2026-07-18T|eyJ/);
  });

  it('does not switch to Arabic because one Arabic character appears in English', () => {
    expect(detectPatientLanguage([new HumanMessage('Can I book on Tuesday ا')])).toBe('en');
  });

  it('keeps a clearly Arabic turn in Arabic', () => {
    expect(detectPatientLanguage([new HumanMessage('أبغى موعد تنظيف أسنان')])).toBe('ar');
  });

  it('keeps only one greeting and does not restart a generic greeting later', () => {
    expect(enforceGreetingPolicy('وعليكم السلام، أهلاً وسهلاً، مرحباً. الموعد متاح.', {
      hasPriorAssistant: true,
      latestUserSentIslamicGreeting: true,
    })).toBe('وعليكم السلام. الموعد متاح.');
    expect(enforceGreetingPolicy('أهلاً، الموعد متاح.', {
      hasPriorAssistant: true,
      latestUserSentIslamicGreeting: false,
    })).toBe('الموعد متاح.');
  });
});
