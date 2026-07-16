import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';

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
});
