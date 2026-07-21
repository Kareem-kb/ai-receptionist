const languageAliases = new Map<string, string>([
  ['ar', 'Arabic'],
  ['ara', 'Arabic'],
  ['arabic', 'Arabic'],
  ['العربية', 'Arabic'],
  ['العربيه', 'Arabic'],
  ['عربي', 'Arabic'],
  ['en', 'English'],
  ['eng', 'English'],
  ['english', 'English'],
  ['الإنجليزية', 'English'],
  ['الانجليزية', 'English'],
  ['الانجليزيه', 'English'],
  ['إنجليزي', 'English'],
  ['انجليزي', 'English'],
]);

export const normalizeDoctorLanguage = (language: string): string => {
  const trimmed = language.trim();
  return languageAliases.get(trimmed.toLocaleLowerCase('en')) ?? trimmed;
};

export const normalizeDoctorLanguages = (languages: string[]): string[] => {
  const normalized = languages.map(normalizeDoctorLanguage).filter(Boolean);
  return normalized.filter(
    (language, index) =>
      normalized.findIndex(
        (candidate) =>
          candidate.toLocaleLowerCase('en') === language.toLocaleLowerCase('en')
      ) === index
  );
};
