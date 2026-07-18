import { pool } from "@/platform/database/pool.js";
import { getActiveCatalogVersion, type AgeGroup, type Language } from "./catalog-runtime.js";

const resolveAgeGroup = (ageGroup?: AgeGroup, ageYears?: number): AgeGroup | undefined =>
  ageGroup ?? (ageYears === undefined ? undefined : ageYears < 18 ? "pediatric" : "adult");

interface DoctorProfileRecord {
  doctor_id: string;
  name: string;
  name_ar: string;
  department: string;
  rank: string;
  biography_en: string;
  biography_ar: string;
  expertise_en: string[];
  expertise_ar: string[];
  symptom_keywords_en: string[];
  symptom_keywords_ar: string[];
  age_groups: string[];
  languages: string[];
  clinical_focus: string;
  schedule_summary: string;
}

const matchesText = (text: string, values: string[]): number => {
  const normalized = text.toLocaleLowerCase();
  return values.reduce((score, value) => score + (normalized.includes(value.toLocaleLowerCase()) ? 1 : 0), 0);
};

const profileSupportsAge = (
  ageGroups: string[],
  ageGroup?: AgeGroup,
  ageYears?: number,
): boolean => {
  const resolved = resolveAgeGroup(ageGroup, ageYears);
  if (!resolved) return true;
  if (resolved === 'adult') return ageGroups.includes('adult');
  if (ageGroups.includes('pediatric')) return true;
  return ageGroups.some((value) => {
    const minimum = value.match(/^pediatric_(\d+(?:\.\d+)?)_plus$/)?.[1];
    return minimum !== undefined && ageYears !== undefined && ageYears >= Number(minimum);
  });
};

export interface DoctorResolutionQuery {
  mode?: 'match_need' | 'by_name' | 'by_department' | 'by_language';
  patientNeed?: string;
  symptoms?: string;
  doctorName?: string;
  spokenLanguage?: string;
  language: Language;
  department?: string;
  ageGroup?: AgeGroup;
  ageYears?: number;
}

export const getDoctorRoutingOptions = async (input: DoctorResolutionQuery) => {
  const result = await pool.query<DoctorProfileRecord>(
    `SELECT p.doctor_id, d.name, p.name_ar, d.department, d.rank,
       p.biography_en, p.biography_ar, d.languages, d.clinical_focus, d.schedule_summary,
       p.expertise_en, p.expertise_ar, p.symptom_keywords_en, p.symptom_keywords_ar, p.age_groups
     FROM private.doctor_profiles p
     JOIN public.doctors d ON d.id = p.doctor_id
     WHERE p.status = 'active'
       AND ($1::text IS NULL OR d.department = $1)`,
    [input.department ?? null],
  );
  const patientNeed = input.patientNeed ?? input.symptoms ?? '';
  const normalizedName = input.doctorName?.toLocaleLowerCase();
  const normalizedLanguage = input.spokenLanguage?.toLocaleLowerCase();
  const candidates = result.rows
    .filter((profile) => profileSupportsAge(profile.age_groups, input.ageGroup, input.ageYears))
    .filter((profile) => !normalizedName || profile.name.toLocaleLowerCase().includes(normalizedName)
      || profile.name_ar.includes(input.doctorName ?? ''))
    .filter((profile) => !normalizedLanguage
      || (profile.languages ?? []).some((language) => language.toLocaleLowerCase() === normalizedLanguage))
    .map((profile) => ({
      profile,
      score: matchesText(patientNeed, [
        ...(input.language === 'ar' ? profile.symptom_keywords_ar : profile.symptom_keywords_en),
        ...(input.language === 'ar' ? profile.expertise_ar : profile.expertise_en),
        profile.clinical_focus ?? '',
      ]),
    }))
    .sort((a, b) => b.score - a.score || a.profile.name.localeCompare(b.profile.name));
  const hasExpertiseMatch = candidates.some((candidate) => candidate.score > 0);
  const requiresExpertiseMatch = (input.mode ?? 'match_need') === 'match_need' && patientNeed.length > 0;
  const selected = (requiresExpertiseMatch && hasExpertiseMatch
    ? candidates.filter((candidate) => candidate.score > 0)
    : candidates).slice(0, 3);
  return {
    ok: true,
    mode: input.mode ?? 'match_need',
    matchStatus: selected.length ? (hasExpertiseMatch ? 'matched_expertise' : 'directory_candidates') : 'not_found',
    doctors: selected.map(({ profile, score }) => ({
      doctorId: profile.doctor_id,
      name: input.language === 'ar' ? profile.name_ar : profile.name,
      department: profile.department,
      rank: profile.rank,
      biography: input.language === 'ar' ? profile.biography_ar : profile.biography_en,
      expertise: input.language === 'ar' ? profile.expertise_ar : profile.expertise_en,
      clinicalFocus: profile.clinical_focus,
      languages: profile.languages ?? [],
      scheduleSummary: profile.schedule_summary,
      ageGroups: profile.age_groups,
      matchScore: score,
    })),
    tracking: { catalogVersion: getActiveCatalogVersion() },
  };
};
