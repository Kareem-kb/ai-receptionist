import { pool } from '@/platform/database/pool.js';
import type { Language } from './catalog-runtime.js';
import {
  inferDepartmentFromText,
  resolveCatalogDepartmentFromText,
} from './service-resolution.service.js';

export const normalizeDoctorName = (value: string): string =>
  value
    .replace(/^(?:dr\.?|doctor|د\.?|دكتور|دكتورة)\s+/iu, '')
    .trim()
    .toLocaleLowerCase();

export interface DoctorResolutionQuery {
  mode?: 'match_need' | 'by_name' | 'by_department' | 'by_language' | 'by_rank';
  patientNeed?: string;
  symptoms?: string;
  doctorName?: string;
  doctorRank?: string;
  spokenLanguage?: string;
  language: Language;
  department?: string;
  serviceIds?: string[];
}

interface PersonRow {
  id: string;
  display_name: string;
  display_name_ar: string | null;
  description: string | null;
  spoken_languages: string[];
  department: string | null;
  specialty: string | null;
  doctor_rank: string | null;
  expertise_en: string[] | null;
  expertise_ar: string[] | null;
  service_ids: string[];
}

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

export const getDoctorRoutingOptions = async (input: DoctorResolutionQuery) => {
  const need = input.patientNeed ?? input.symptoms ?? input.department ?? '';
  const category = input.department
    ? (inferDepartmentFromText(input.department) ??
      (await resolveCatalogDepartmentFromText(input.department)) ??
      input.department)
    : (inferDepartmentFromText(need) ?? (await resolveCatalogDepartmentFromText(need)));
  const normalizedName = input.doctorName ? normalizeDoctorName(input.doctorName) : null;
  const result = await pool.query<PersonRow>(
    `SELECT person.id,
            person.display_name,
            person.professional_data->>'display_name_ar' AS display_name_ar,
            person.description,
            person.spoken_languages,
            COALESCE(
              person.professional_data->>'department',
              person.professional_data->>'specialty'
            ) AS department,
            person.professional_data->>'specialty' AS specialty,
            person.professional_data->>'rank' AS doctor_rank,
            person.professional_data->'expertise_en' AS expertise_en,
            person.professional_data->'expertise_ar' AS expertise_ar,
            COALESCE(
              array_agg(qualification.service_id ORDER BY qualification.service_id)
                FILTER (WHERE qualification.service_id IS NOT NULL),
              '{}'
            ) AS service_ids
       FROM business.people AS person
       LEFT JOIN scheduling.person_services AS qualification
         ON qualification.person_id = person.id
       LEFT JOIN catalog.services AS service
         ON service.id = qualification.service_id
       LEFT JOIN catalog.categories AS category
         ON category.id = service.category_id
      WHERE person.is_bookable
        AND person.person_type = 'doctor'
        AND (
          $1::text IS NULL
          OR lower(person.display_name) LIKE '%' || $1 || '%'
          OR lower(person.professional_data->>'display_name_ar') LIKE '%' || $1 || '%'
        )
        AND (
          $2::text IS NULL
          OR lower(category.name) = lower($2)
          OR lower(person.professional_data->>'department') = lower($2)
          OR lower(person.professional_data->>'specialty') = lower($2)
        )
        AND (
          $3::text IS NULL
          OR EXISTS (
            SELECT 1 FROM unnest(person.spoken_languages) language
            WHERE lower(language) = lower($3)
          )
        )
        AND (
          cardinality($4::uuid[]) = 0
          OR NOT EXISTS (
            SELECT 1
            FROM unnest($4::uuid[]) requested(service_id)
            WHERE NOT EXISTS (
              SELECT 1
              FROM scheduling.person_services required
              WHERE required.person_id = person.id
                AND required.service_id = requested.service_id
            )
          )
        )
        AND (
          $5::text IS NULL
          OR lower(person.professional_data->>'rank') = lower($5)
        )
      GROUP BY person.id
      ORDER BY person.display_name, person.id
      LIMIT 20`,
    [
      normalizedName,
      category ?? null,
      input.spokenLanguage ?? null,
      input.serviceIds ?? [],
      input.doctorRank ?? null,
    ]
  );
  return {
    ok: true,
    matchStatus: result.rows.length ? 'matched' : 'not_found',
    doctors: result.rows.map((person) => ({
      doctorId: person.id,
      name:
        input.language === 'ar' && person.display_name_ar
          ? person.display_name_ar
          : person.display_name,
      description: person.description,
      spokenLanguages: person.spoken_languages,
      department: person.department,
      specialty: person.specialty,
      rank: person.doctor_rank,
      expertise:
        input.language === 'ar'
          ? stringArray(person.expertise_ar)
          : stringArray(person.expertise_en),
      serviceIds: person.service_ids,
    })),
  };
};
