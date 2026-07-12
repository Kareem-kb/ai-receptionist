export const getFormattingLocale = (language: string) =>
  language.startsWith('ar') ? 'ar-SA-u-nu-latn' : 'en-US';
