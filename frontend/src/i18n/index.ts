import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import englishMessages from './messages/en.json';
import arabicMessages from './messages/ar.json';

export const supportedLanguages = ['en', 'ar'] as const;
export type SupportedLanguage = (typeof supportedLanguages)[number];

export const getFormattingLocale = (language: string) =>
  language.startsWith('ar') ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US';

const getInitialLanguage = (): SupportedLanguage => {
  try {
    const savedLanguage = window.localStorage.getItem('ai-mind-language');
    if (savedLanguage === 'ar' || savedLanguage === 'en') return savedLanguage;
  } catch {
    // Continue with the browser preference when storage is unavailable.
  }

  return window.navigator.language.toLowerCase().startsWith('ar') ? 'ar' : 'en';
};

const applyDocumentLanguage = (language: string) => {
  const normalizedLanguage: SupportedLanguage = language.startsWith('ar') ? 'ar' : 'en';
  document.documentElement.lang = normalizedLanguage;
  document.documentElement.dir = normalizedLanguage === 'ar' ? 'rtl' : 'ltr';

  try {
    window.localStorage.setItem('ai-mind-language', normalizedLanguage);
  } catch {
    // Language switching still works when storage is unavailable.
  }
};

i18n.use(initReactI18next);
i18n.on('languageChanged', applyDocumentLanguage);

export const i18nReady = i18n.init({
  resources: {
    en: { translation: englishMessages },
    ar: { translation: arabicMessages },
  },
  lng: getInitialLanguage(),
  fallbackLng: 'en',
  supportedLngs: supportedLanguages,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

void i18nReady.then(() => {
  applyDocumentLanguage(i18n.resolvedLanguage ?? i18n.language);
});

export default i18n;
