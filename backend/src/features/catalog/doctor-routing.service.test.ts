import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { getDoctorRoutingOptions } from './doctor-routing.service.js';

const doctor = (
  doctorId: string,
  overrides: Partial<{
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
  }> = {}
) => ({
  doctor_id: doctorId,
  name: `Dr. ${doctorId}`,
  name_ar: `د. ${doctorId}`,
  department: 'Family Medicine',
  rank: 'Specialist',
  biography_en: '',
  biography_ar: '',
  expertise_en: [],
  expertise_ar: [],
  symptom_keywords_en: [],
  symptom_keywords_ar: [],
  age_groups: ['adult', 'pediatric'],
  languages: ['Arabic', 'English'],
  clinical_focus: '',
  schedule_summary: '',
  ...overrides,
});

beforeEach(() => {
  database.query.mockReset();
});

describe('getDoctorRoutingOptions', () => {
  it('fails closed when an unscoped need has no expertise or keyword match', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        doctor('dentist', {
          department: 'Dental Clinic',
          expertise_en: ['Root canal treatment'],
        }),
        doctor('dermatologist', {
          department: 'Dermatology',
          symptom_keywords_en: ['rash'],
        }),
      ],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'match_need',
      patientNeed: 'persistent dizziness',
      language: 'en',
    });

    expect(result).toMatchObject({ matchStatus: 'not_found', doctors: [] });
  });

  it('allows directory candidates when match_need is explicitly scoped to a department', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [doctor('family-doctor')],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'match_need',
      patientNeed: 'persistent dizziness',
      department: 'Family Medicine',
      language: 'en',
    });

    expect(database.query).toHaveBeenCalledWith(expect.any(String), [
      'Family Medicine & General Practice',
    ]);
    expect(result).toMatchObject({
      matchStatus: 'directory_candidates',
      doctors: [{ doctorId: 'family-doctor' }],
    });
  });

  it('matches a neonatal profile when the supplied age is that of a newborn', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        doctor('neonatologist', {
          department: 'Pediatrics',
          expertise_en: ['Neonatal follow-up'],
          symptom_keywords_en: ['newborn'],
          age_groups: ['neonatal'],
        }),
        doctor('adult-doctor', {
          expertise_en: ['Adult medicine'],
          symptom_keywords_en: ['newborn'],
          age_groups: ['adult'],
        }),
      ],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'match_need',
      patientNeed: 'newborn follow-up',
      ageYears: 0,
      language: 'en',
    });

    expect(result).toMatchObject({
      matchStatus: 'matched_expertise',
      doctors: [{ doctorId: 'neonatologist', ageGroups: ['neonatal'] }],
    });
  });

  it('preserves by-name filtering and directory fallback', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [doctor('Yasmin Tariq'), doctor('Fadi Haddad')],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_name',
      doctorName: 'yasmin',
      language: 'en',
    });

    expect(result).toMatchObject({
      matchStatus: 'directory_candidates',
      doctors: [{ doctorId: 'Yasmin Tariq' }],
    });
  });

  it('does not let a mismatched model department hide an explicitly named doctor', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        doctor('yasmin', {
          name: 'Dr. Yasmin Tariq',
          name_ar: 'د. ياسمين طارق',
          department: 'Dental Clinic',
        }),
      ],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_name',
      doctorName: 'Yasmin',
      department: 'Dentistry',
      language: 'en',
    });

    expect(database.query).toHaveBeenCalledWith(expect.any(String), [null]);
    expect(result.doctors).toEqual([expect.objectContaining({ doctorId: 'yasmin' })]);
  });

  it('normalizes a dental department alias before querying doctor profiles', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [doctor('yasmin', { department: 'Dental Clinic' })],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_department',
      department: 'Dentistry',
      language: 'en',
    });

    expect(database.query).toHaveBeenCalledWith(expect.any(String), ['Dental Clinic']);
    expect(result.doctors).toEqual([expect.objectContaining({ doctorId: 'yasmin' })]);
  });

  it.each(['Dr Yasmin', 'Dr. Yasmin', 'Doctor Yasmin', 'Yasmin', 'Dr. Dr. Yasmin'])(
    'matches an English doctor name across safe honorific variants: %s',
    async (doctorName) => {
      database.query.mockResolvedValueOnce({
        rowCount: 2,
        rows: [
          doctor('yasmin', { name: 'Dr. Yasmin Tariq', name_ar: 'د. ياسمين طارق' }),
          doctor('yasmina', { name: 'Dr. Yasmina Ali', name_ar: 'د. ياسمينا علي' }),
        ],
      });

      const result = await getDoctorRoutingOptions({ mode: 'by_name', doctorName, language: 'en' });

      expect(result.doctors).toEqual([expect.objectContaining({ doctorId: 'yasmin' })]);
    }
  );

  it.each(['د. ياسمين', 'دكتورة ياسمين', 'الدكتورة ياسمين'])(
    'matches an Arabic doctor name across safe honorific variants: %s',
    async (doctorName) => {
      database.query.mockResolvedValueOnce({
        rowCount: 2,
        rows: [
          doctor('yasmin', { name: 'Dr. Yasmin Tariq', name_ar: 'د. ياسمين طارق' }),
          doctor('yasmina', { name: 'Dr. Yasmina Ali', name_ar: 'د. ياسمينا علي' }),
        ],
      });

      const result = await getDoctorRoutingOptions({ mode: 'by_name', doctorName, language: 'ar' });

      expect(result.doctors).toEqual([expect.objectContaining({ doctorId: 'yasmin' })]);
    }
  );

  it('does not broaden a partial token into a different doctor name', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [doctor('yasmin', { name: 'Dr. Yasmin Tariq', name_ar: 'د. ياسمين طارق' })],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_name',
      doctorName: 'Yas',
      language: 'en',
    });

    expect(result).toMatchObject({ matchStatus: 'not_found', doctors: [] });
  });

  it('preserves by-department directory results', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [doctor('pediatrician', { department: 'Pediatrics' })],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_department',
      department: 'Pediatrics',
      language: 'en',
    });

    expect(database.query).toHaveBeenCalledWith(expect.any(String), ['Pediatrics']);
    expect(result).toMatchObject({
      matchStatus: 'directory_candidates',
      doctors: [{ doctorId: 'pediatrician' }],
    });
  });

  it('preserves by-language filtering and directory fallback', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        doctor('arabic-speaker', { languages: ['Arabic'] }),
        doctor('english-speaker', { languages: ['English'] }),
      ],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_language',
      spokenLanguage: 'Arabic',
      language: 'en',
    });

    expect(result).toMatchObject({
      matchStatus: 'directory_candidates',
      doctors: [{ doctorId: 'arabic-speaker' }],
    });
  });

  it.each(['ar', 'العربية', 'العربيه'])('normalizes Arabic language alias %s', async (alias) => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        doctor('arabic-speaker', { languages: ['Arabic'] }),
        doctor('english-speaker', { languages: ['English'] }),
      ],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'by_language',
      spokenLanguage: alias,
      language: 'ar',
    });

    expect(result.doctors).toEqual([expect.objectContaining({ doctorId: 'arabic-speaker' })]);
  });
});
