import { describe, expect, it } from 'vitest';
import { containsNonAsciiDigits, findNonAsciiDigitPath, toAsciiDigits } from './ascii-digits.js';

describe('ASCII digit validation', () => {
  it('detects Unicode decimal digits while allowing Western digits', () => {
    expect(containsNonAsciiDigits('1234')).toBe(false);
    expect(containsNonAsciiDigits('١٢٣٤')).toBe(true);
    expect(containsNonAsciiDigits('۱۲۳۴')).toBe(true);
    expect(containsNonAsciiDigits('१२३४')).toBe(true);
    expect(containsNonAsciiDigits('１２３４')).toBe(true);
  });

  it('reports the first invalid nested request field', () => {
    expect(findNonAsciiDigitPath({ service: { aliases: ['cleaning', 'خدمة ٢'] } })).toBe(
      'body.service.aliases[1]'
    );
  });

  it('normalizes trusted Arabic display text to Western digits', () => {
    expect(toAsciiDigits('الساعة ٩:٠٠، الطابق ۳')).toBe('الساعة 9:00، الطابق 3');
  });
});
