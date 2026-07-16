import { describe, expect, it } from 'vitest';
import { getFormattingLocale } from './locale';

describe('getFormattingLocale', () => {
  it('keeps Western digits in Arabic', () => {
    const formatted = new Intl.NumberFormat(getFormattingLocale('ar')).format(1234);

    expect(formatted).toBe('1,234');
  });
});
