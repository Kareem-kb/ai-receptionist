import { pool } from '@/platform/database/pool.js';
import type { AgeGroup, Language } from './catalog-runtime.js';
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
  mode?: 'match_need' | 'by_name' | 'by_department' | 'by_language';
  patientNeed?: string;
  symptoms?: string;
  doctorName?: string;
  spokenLanguage?: string;
  language: Language;
  department?: string;
  ageGroup?: AgeGroup;
  ageYears?: number;
  serviceIds?: string[];
}

interface PersonRow {
  id: string;
  display_name: string;
  description: string | null;
  spoken_languages: string[];
  professional_data: Record<string, unknown>;
  service_ids: string[];
}

export const getDoctorRoutingOptions = async (input: DoctorResolutionQuery) => {
  const need = input.patientNeed ?? input.symptoms ?? input.department ?? '';
  const category = input.department
    ? (
      inferDepartmentFromText(input.department)
      ?? await resolveCatalogDepartmentFromText(input.department)
      ?? input.department
    )
    : (inferDepartmentFromText(need) ?? await resolveCatalogDepartmentFromText(need));
  const normalizedName = input.doctorName ? normalizeDoctorName(input.doctorName) : null;
  const result = await pool.query<PersonRow>(
    `SELECT person.id,
            person.display_name,
            person.description,
            person.spoken_languages,
            person.professional_data,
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
        )
        AND (
          $2::text IS NULL
          OR lower(category.name) = lower($2)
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
      GROUP BY person.id
      ORDER BY person.display_name, person.id
      LIMIT 20`,
    [
      normalizedName,
      category ?? null,
      input.spokenLanguage ?? null,
      input.serviceIds ?? [],
    ],
  );
  return {
    ok: true,
    matchStatus: result.rows.length ? 'matched' : 'not_found',
    doctors: result.rows.map((person) => ({
      doctorId: person.id,
      name: person.display_name,
      description: person.description,
      spokenLanguages: person.spoken_languages,
      professionalData: person.professional_data,
      serviceIds: person.service_ids,
    })),
  };
};
