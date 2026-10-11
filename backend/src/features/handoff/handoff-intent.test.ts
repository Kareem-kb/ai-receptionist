import { describe, expect, it } from 'vitest';
import { detectHandoffRequest } from './handoff-intent.js';

describe('handoff intent detection', () => {
  it.each([
    'I want to talk to a human',
    'Can I speak with a real person?',
    'i wanna talk to a human being',
    'Please connect me to an agent',
    'transfer me to a representative',
    'human please',
    'Agent plz',
    'I need a real person',
    'is there a human I can talk to',
    'Is there a human who can help me',
    'I want to talk to customer service',
    'can a human help me with this',
    'let a human handle this',
    'أريد أن أتكلم مع موظف',
    'ابغي اتكلم مع انسان',
    'ممكن اتكلم مع شخص حقيقي',
    'ودي اتكلم ويا موظف',
    'حولني إلى موظف',
    'أريد خدمة العملاء',
    'موظف لو سمحت',
    'فيه شخص حقيقي؟',
  ])('detects an explicit handoff request: %s', (text) => {
    const result = detectHandoffRequest(text);
    expect(result.requested).toBe(true);
    expect(result.matchedText).toBeTruthy();
  });

  it.each([
    'Are you a robot?',
    'are you human',
    'The bot is useless',
    'You are a bot',
    'I want to talk',
    'Talk to you later',
    'I was talking to a human yesterday',
    'Can a person with no appointment walk in?',
    'How much is teeth cleaning?',
    'بكم تنظيف الأسنان؟',
    'I want to change my appointment',
    'Book me with Dr. Lina at 10am',
    'What time do you open?',
    'I have chest pain',
    'أريد أن أحجز مع الدكتور',
    'أريد حجز موعد',
    'انت روبوت؟',
    'الروبوت غبي',
    'كم سعر تنظيف الأسنان؟',
  ])('ignores a message that is not a handoff request: %s', (text) => {
    const result = detectHandoffRequest(text);
    expect(result.requested).toBe(false);
    expect(result.matchedText).toBeUndefined();
  });

  it('ignores empty input', () => {
    expect(detectHandoffRequest('').requested).toBe(false);
    expect(detectHandoffRequest('   ').requested).toBe(false);
  });

  it('returns the matched text so the caller can log it', () => {
    const result = detectHandoffRequest('please let me talk to a real person');
    expect(result.matchedText).toContain('talk to a real person');
  });
});
