import { beforeEach, describe, expect, it, vi } from 'vitest';
const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { getCareGuidance } from './care-guidance.service.js';
import { getDoctorRoutingOptions } from './doctor-routing.service.js';
import {
  getServiceSalesOptions,
  inferConsultationRank,
  inferDepartmentFromText,
  offerIsEligible,
  selectPriceCandidates,
  type OfferRecord,
  type PriceCandidate,
} from './service-resolution.service.js';

const price = (
  id: string,
  scope: PriceCandidate['scope_type'],
  amount: number,
  overrides: Partial<PriceCandidate> = {},
): PriceCandidate => ({
  id,
  service_id: 'service-1',
  variant_id: scope ? `variant-${id}` : null,
  variant_code: `VARIANT.${id}`,
  scope_type: scope,
  variant_doctor_id: null,
  variant_department: null,
  variant_rank: null,
  variant_adult: null,
  variant_pediatric: null,
  variant_min_age_years: null,
  variant_max_age_years: null,
  variant_name_en: null,
  variant_name_ar: null,
  price_type: 'fixed',
  amount_min: amount,
  amount_max: amount,
  currency: 'SAR',
  insurance_note_en: '',
  insurance_note_ar: '',
  inclusions_en: [],
  inclusions_ar: [],
  exclusions_en: [],
  exclusions_ar: [],
  required_consumables_en: [],
  required_consumables_ar: [],
  approval_status: 'approved',
  ...overrides,
});

beforeEach(() => {
  database.query.mockReset();
});

describe('catalog price selection', () => {
  it('applies doctor, department, rank, then base precedence', () => {
    const candidates = [
      price('base', null, 100),
      price('rank', 'rank', 200, { variant_rank: 'Specialist' }),
      price('department', 'department', 250, { variant_department: 'Dental Clinic' }),
      price('doctor', 'doctor', 300, { variant_doctor_id: 'doctor-1' }),
    ];
    expect(selectPriceCandidates(candidates, {
      doctorId: 'doctor-1',
      department: 'Dental Clinic',
      rank: 'Specialist',
    }).selected?.id).toBe('doctor');
    expect(selectPriceCandidates(candidates, {
      department: 'Dental Clinic',
      rank: 'Specialist',
    }).selected?.id).toBe('department');
    expect(selectPriceCandidates(candidates, { rank: 'Specialist' }).selected?.id).toBe('rank');
    expect(selectPriceCandidates(candidates, {}).selected?.id).toBe('base');
  });

  it('returns all rank prices when consultation rank is unspecified', () => {
    const result = selectPriceCandidates([
      price('consultant', 'rank', 350, { variant_rank: 'Consultant' }),
      price('gp', 'rank', 100, { variant_rank: 'General Practitioner' }),
      price('specialist', 'rank', 200, { variant_rank: 'Specialist' }),
    ], {});
    expect(result.options?.map((row) => row.amount_min)).toEqual([100, 200, 350]);
  });

  it('does not select a price variant outside its numeric age range', () => {
    const result = selectPriceCandidates([
      price('base', null, 100),
      price('pediatric', 'department', 200, {
        variant_department: 'Pediatrics',
        variant_min_age_years: 0,
        variant_max_age_years: 17.99,
      }),
    ], { department: 'Pediatrics', ageGroup: 'pediatric', ageYears: 18 });
    expect(result).toEqual({ ageIneligible: true });
  });

  it.each([
    ['GP checkup', 'General Practitioner'],
    ['specialist appointment', 'Specialist'],
    ['consultant visit', 'Consultant'],
    ['كشف طبيب عام', 'General Practitioner'],
    ['كشف أخصائي', 'Specialist'],
    ['كشف استشاري', 'Consultant'],
  ])('infers consultation rank from %s', (query, expected) => {
    expect(inferConsultationRank(query)).toBe(expected);
  });

  it.each([
    ['pediatric consultation', 'Pediatrics'],
    ['skin doctor', 'Dermatology & Aesthetics'],
    ['orthopedic checkup', 'Orthopedics & Physiotherapy'],
    ['استشارة أطفال', 'Pediatrics'],
    ['كشف جلدية', 'Dermatology & Aesthetics'],
    ['طبيب عظام', 'Orthopedics & Physiotherapy'],
  ])('infers department from %s', (query, expected) => {
    expect(inferDepartmentFromText(query)).toBe(expected);
  });
});

describe('catalog age and safety enforcement', () => {
  it('routes deep cleaning to matching dental expertise and excludes endodontics', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        {
          doctor_id: 'yasmin', name: 'Dr. Yasmin Tariq', name_ar: 'د. ياسمين طارق', department: 'Dental Clinic', rank: 'General Dentist',
          biography_en: 'General dentist', biography_ar: 'طبيبة أسنان عامة', expertise_en: ['Deep cleaning', 'Dental cleaning'], expertise_ar: ['تنظيف عميق'],
          symptom_keywords_en: ['cleaning'], symptom_keywords_ar: ['تنظيف'], age_groups: ['adult'], languages: ['Arabic', 'English'], clinical_focus: 'Preventive dentistry', schedule_summary: '',
        },
        {
          doctor_id: 'fadi', name: 'Dr. Fadi Haddad', name_ar: 'د. فادي حداد', department: 'Dental Clinic', rank: 'Specialist Endodontist',
          biography_en: 'Endodontist', biography_ar: 'أخصائي علاج جذور', expertise_en: ['Root canal treatment'], expertise_ar: ['علاج الجذور'],
          symptom_keywords_en: ['root canal'], symptom_keywords_ar: ['عصب'], age_groups: ['adult'], languages: ['Arabic'], clinical_focus: 'Endodontics', schedule_summary: '',
        },
      ],
    });

    const result = await getDoctorRoutingOptions({ mode: 'match_need', patientNeed: 'deep cleaning', language: 'en' });
    expect(result.doctors.map((doctor) => doctor.doctorId)).toEqual(['yasmin']);
  });

  it('suppresses a service price when the patient is outside the service age limits', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{
        id: 'growth-package',
        code: 'PACKAGE.PEDIATRIC.GROWTH',
        name_en: 'Pediatric growth check',
        name_ar: 'فحص نمو الأطفال',
        description_en: '',
        description_ar: '',
        category: 'package',
        department: 'Pediatrics',
        unit: 'package',
        adult_applicable: false,
        pediatric_applicable: true,
        min_age_years: 2,
        max_age_years: 12,
        assessment_required: false,
        prescription_required: false,
        physician_order_required: false,
        safety_level: 'routine',
        safety_notes_en: '',
        safety_notes_ar: '',
        status: 'active',
        relevance: 0,
      }],
    });

    const result = await getServiceSalesOptions({
      query: 'pediatric growth check',
      language: 'en',
      ageGroup: 'pediatric',
      ageYears: 13,
    });

    expect(result.matchStatus).toBe('age_ineligible');
    expect(result.offer).toBeNull();
    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it('uses numeric minimum ages when routing pediatric dental patients', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        {
          doctor_id: 'dentist', name: 'Dentist', name_ar: 'طبيب أسنان', department: 'Dental Clinic', rank: 'Specialist',
          biography_en: 'Dentist', biography_ar: 'طبيب أسنان',
          expertise_en: ['Pediatric dentistry'], expertise_ar: ['أسنان الأطفال'],
          symptom_keywords_en: ['child dentist'], symptom_keywords_ar: ['أسنان أطفال'],
          age_groups: ['adult', 'pediatric_5_plus'],
        },
        {
          doctor_id: 'pediatrician', name: 'Pediatrician', name_ar: 'طبيب أطفال', department: 'Pediatrics', rank: 'Specialist',
          biography_en: 'Pediatrician', biography_ar: 'طبيب أطفال',
          expertise_en: ['Child health'], expertise_ar: ['صحة الطفل'],
          symptom_keywords_en: ['child'], symptom_keywords_ar: ['طفل'],
          age_groups: ['pediatric'],
        },
      ],
    });

    const result = await getDoctorRoutingOptions({
      symptoms: 'child dentist',
      language: 'en',
      ageGroup: 'pediatric',
      ageYears: 2,
    });

    expect(result.doctors.map((doctor) => doctor.doctorId)).toEqual(['pediatrician']);
  });

  it('promotes an approved care-card red flag to emergency and suppresses sales', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{
        id: 'headache-card',
        code: 'GUIDE.HEADACHE',
        topic_en: 'Headache',
        topic_ar: 'الصداع',
        comfort_guidance_en: ['Rest'],
        comfort_guidance_ar: ['الراحة'],
        red_flags_en: ['sudden worst headache'],
        red_flags_ar: ['صداع مفاجئ شديد جداً'],
        recommended_department: 'Family Medicine & General Practice',
        safety_level: 'urgent',
        escalation_en: 'Call 997 or go to the emergency department.',
        escalation_ar: 'اتصل على 997 أو توجه للطوارئ.',
      }],
    });

    const result = await getCareGuidance({
      patientMessage: 'This is a sudden worst headache',
      language: 'en',
    });

    expect(result).toEqual(expect.objectContaining({
      redFlagDetected: true,
      safetyLevel: 'emergency',
      suppressPricing: true,
      suppressOffers: true,
      approvedGuidance: [],
      cta: '997',
    }));
  });
});

describe('offer eligibility', () => {
  const offer = (eligibility: Record<string, unknown>): OfferRecord => ({
    id: 'offer-1',
    code: 'OFFER',
    name_en: 'Offer',
    name_ar: 'عرض',
    description_en: 'Offer',
    description_ar: 'عرض',
    discount_type: 'informational',
    discount_value: null,
    eligibility,
    priority: 10,
  });

  it('requires explicit cash eligibility for the lab offer', () => {
    expect(offerIsEligible(offer({ payment_type: 'cash', insurance: false }), 'cash')).toBe(true);
    expect(offerIsEligible(offer({ payment_type: 'cash', insurance: false }), 'insurance')).toBe(false);
    expect(offerIsEligible(offer({ payment_type: 'cash', insurance: false }), 'unknown')).toBe(false);
  });

  it('enforces the installment minimum', () => {
    const installment = offer({ payment_type: 'self_pay', minimum_price: 1000 });
    expect(offerIsEligible(installment, 'self_pay', price('high', null, 1200))).toBe(true);
    expect(offerIsEligible(installment, 'self_pay', price('low', null, 999))).toBe(false);
  });
});
