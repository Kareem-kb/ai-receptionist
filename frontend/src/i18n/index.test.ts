import { afterEach, describe, expect, it } from 'vitest';
import i18n, { getFormattingLocale } from '@/i18n';

describe('localization', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('applies and persists Arabic RTL document settings', async () => {
    await i18n.changeLanguage('ar');

    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(window.localStorage.getItem('ai-mind-language')).toBe('ar');
    expect(i18n.t('login.signIn')).toBe('تسجيل الدخول');
  });

  it('keeps Western digits in Arabic formatting', () => {
    expect(new Intl.NumberFormat(getFormattingLocale('ar')).format(1234)).toBe('1,234');
    expect(
      new Intl.DateTimeFormat(getFormattingLocale('ar'), {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(new Date('2026-07-20T00:00:00Z'))
    ).toMatch(/2026/);
  });
});
