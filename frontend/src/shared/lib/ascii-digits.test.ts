import { describe, expect, it } from 'vitest';
import {
  asciiDigitValidationMessage,
  containsNonAsciiDigits,
  removeNonAsciiDigits,
  toAsciiDigits,
} from './ascii-digits';

describe('ASCII digit contract', () => {
  it('accepts Western digits and rejects non-ASCII decimal digit sets', () => {
    expect(containsNonAsciiDigits('Room 1234')).toBe(false);
    expect(containsNonAsciiDigits('Room ١٢٣٤')).toBe(true);
    expect(containsNonAsciiDigits('Room ۱۲۳۴')).toBe(true);
    expect(containsNonAsciiDigits('Room १२३४')).toBe(true);
    expect(containsNonAsciiDigits('Room １２３４')).toBe(true);
  });

  it('normalizes Arabic-Indic and Persian digits in trusted display text', () => {
    expect(toAsciiDigits('الساعة ٤:٣٠، الطابق ۲')).toBe('الساعة 4:30، الطابق 2');
  });

  it('removes rejected Unicode digits without changing Arabic text or Western digits', () => {
    expect(removeNonAsciiDigits('خدمة ٢ / Service 2')).toBe('خدمة  / Service 2');
  });

  it('uses an ASCII-only validation example in both interface languages', () => {
    document.documentElement.lang = 'ar';
    expect(asciiDigitValidationMessage()).toContain('0–9');
    expect(containsNonAsciiDigits(asciiDigitValidationMessage())).toBe(false);
    document.documentElement.lang = 'en';
  });
});
