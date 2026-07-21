export type CatalogDoctorRank = 'General Practitioner' | 'Specialist' | 'Consultant';
export type CatalogDoctorRankKey = 'gp' | 'specialist' | 'consultant';

export const normalizeDoctorRankKey = (value?: string | null): CatalogDoctorRankKey | undefined => {
  const text = value?.normalize('NFKC').toLocaleLowerCase().trim() ?? '';
  if (/consultant|استشاري/u.test(text)) return 'consultant';
  if (/specialist|أخصائي|اخصائي/u.test(text)) return 'specialist';
  if (/general practitioner|general dentist|\bgp\b|طبيب عام|ممارس عام/u.test(text)) {
    return 'gp';
  }
  return undefined;
};

export const canonicalDoctorRank = (value?: string | null): CatalogDoctorRank | undefined => {
  const rank = normalizeDoctorRankKey(value);
  if (rank === 'consultant') return 'Consultant';
  if (rank === 'specialist') return 'Specialist';
  if (rank === 'gp') return 'General Practitioner';
  return undefined;
};
