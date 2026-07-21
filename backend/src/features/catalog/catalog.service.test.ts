import { beforeEach, describe, expect, it, vi } from 'vitest';
const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { getCareGuidance } from './care-guidance.service.js';
import { getDoctorRoutingOptions } from './doctor-routing.service.js';
import {
  getServiceSalesOptions,
  evaluateOfferEligibility,
  inferCategoryFromText,
  inferConsultationRank,
  inferDepartmentFromText,
  listCatalogServices,
  offerIsEligible,
  resolveService,
  resolveCatalogDepartmentFromText,
  selectPriceCandidates,
  type OfferRecord,
  type PriceCandidate,
} from './service-resolution.service.js';

const price = (
  id: string,
  scope: PriceCandidate['scope_type'],
  amount: number,
  overrides: Partial<PriceCandidate> = {}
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

describe('catalog service discovery', () => {
  it('returns localized active-service groups without inventing categories', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          department_en: 'Dental Clinic',
          department_ar: 'عيادة الأسنان',
          service_count: '12',
          examples_en: ['Dental consultation'],
          examples_ar: ['استشارة أسنان'],
        },
      ],
    });

    await expect(listCatalogServices({ language: 'ar' })).resolves.toEqual({
      ok: true,
      totalDepartments: 1,
      departments: [{ name: 'عيادة الأسنان', serviceCount: 12, examples: ['استشارة أسنان'] }],
      tracking: { catalogVersion: null },
    });
    expect(database.query.mock.calls[0][0]).toContain("service.status = 'active'");
  });
});

describe('catalog price selection', () => {
  it('applies doctor, department, rank, then base precedence', () => {
    const candidates = [
      price('base', null, 100),
      price('rank', 'rank', 200, { variant_rank: 'Specialist' }),
      price('department', 'department', 250, { variant_department: 'Dental Clinic' }),
      price('doctor', 'doctor', 300, { variant_doctor_id: 'doctor-1' }),
    ];
    expect(
      selectPriceCandidates(candidates, {
        doctorId: 'doctor-1',
        department: 'Dental Clinic',
        rank: 'Specialist',
      }).selected?.id
    ).toBe('doctor');
    expect(
      selectPriceCandidates(candidates, {
        department: 'Dental Clinic',
        rank: 'Specialist',
      }).selected?.id
    ).toBe('department');
    expect(selectPriceCandidates(candidates, { rank: 'Specialist' }).selected?.id).toBe('rank');
    expect(selectPriceCandidates(candidates, {}).selected?.id).toBe('base');
  });

  it('returns all rank prices when consultation rank is unspecified', () => {
    const result = selectPriceCandidates(
      [
        price('consultant', 'rank', 350, { variant_rank: 'Consultant' }),
        price('gp', 'rank', 100, { variant_rank: 'General Practitioner' }),
        price('specialist', 'rank', 200, { variant_rank: 'Specialist' }),
      ],
      {}
    );
    expect(result.options?.map((row) => row.amount_min)).toEqual([100, 200, 350]);
  });

  it('returns rank options when a department is known but has no matching department price', () => {
    const result = selectPriceCandidates(
      [
        price('consultant', 'rank', 350, { variant_rank: 'Consultant' }),
        price('specialist', 'rank', 200, { variant_rank: 'Specialist' }),
        price('other-department', 'department', 250, {
          variant_department: 'Dermatology & Aesthetics',
        }),
      ],
      { department: 'Dental Clinic' }
    );

    expect(result.options?.map((row) => row.id)).toEqual(['specialist', 'consultant']);
  });

  it('fails closed when equally specific prices compete', () => {
    const result = selectPriceCandidates(
      [
        price('department-a', 'department', 200, { variant_department: 'Dental Clinic' }),
        price('department-b', 'department', 250, { variant_department: 'Dental Clinic' }),
        price('base', null, 100),
      ],
      { department: 'Dental Clinic' }
    );

    expect(result.selected).toBeUndefined();
    expect(result.ambiguous?.map((candidate) => candidate.id)).toEqual([
      'department-a',
      'department-b',
    ]);
  });

  it('does not treat two unknown rank labels as a match', () => {
    const result = selectPriceCandidates(
      [
        price('base', null, 100),
        price('unknown-rank', 'rank', 400, { variant_rank: 'Senior Physician' }),
      ],
      { rank: 'Visiting Physician' }
    );

    expect(result.selected?.id).toBe('base');
    expect(inferConsultationRank('consultation', 'Visiting Physician')).toBeUndefined();
  });

  it('does not select a price variant outside its numeric age range', () => {
    const result = selectPriceCandidates(
      [
        price('base', null, 100),
        price('pediatric', 'department', 200, {
          variant_department: 'Pediatrics',
          variant_min_age_years: 0,
          variant_max_age_years: 17.99,
        }),
      ],
      { department: 'Pediatrics', ageGroup: 'pediatric', ageYears: 18 }
    );
    expect(result).toEqual({ ageIneligible: true });
  });

  it('does not quote an adult-only rank variant to a pediatric patient', () => {
    const result = selectPriceCandidates(
      [
        price('base', null, 100),
        price('adult-specialist', 'rank', 200, {
          variant_rank: 'Specialist',
          variant_adult: true,
          variant_pediatric: false,
        }),
      ],
      { rank: 'Specialist', ageGroup: 'pediatric', ageYears: 12 }
    );

    expect(result).toEqual({ ageIneligible: true });
  });

  it('filters adult-only variants out of generic pediatric rank options', () => {
    const result = selectPriceCandidates(
      [
        price('adult-specialist', 'rank', 200, {
          variant_rank: 'Specialist',
          variant_adult: true,
          variant_pediatric: false,
        }),
        price('pediatric-specialist', 'rank', 225, {
          variant_rank: 'Specialist',
          variant_adult: false,
          variant_pediatric: true,
        }),
        price('pediatric-consultant', 'rank', 325, {
          variant_rank: 'Consultant',
          variant_adult: false,
          variant_pediatric: true,
        }),
      ],
      { ageGroup: 'pediatric', ageYears: 12 }
    );

    expect(result.options?.map((candidate) => candidate.id)).toEqual([
      'pediatric-specialist',
      'pediatric-consultant',
    ]);
  });

  it('does not fall back to rank options when a scoped department price is age-ineligible', () => {
    const result = selectPriceCandidates(
      [
        price('adult-dental', 'department', 250, {
          variant_department: 'Dental Clinic',
          variant_adult: true,
          variant_pediatric: false,
        }),
        price('pediatric-specialist', 'rank', 225, {
          variant_rank: 'Specialist',
          variant_adult: false,
          variant_pediatric: true,
        }),
        price('pediatric-consultant', 'rank', 325, {
          variant_rank: 'Consultant',
          variant_adult: false,
          variant_pediatric: true,
        }),
      ],
      { department: 'Dental Clinic', ageGroup: 'pediatric', ageYears: 12 }
    );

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

describe('catalog service resolution safety', () => {
  const service = (overrides: Record<string, unknown> = {}) => ({
    id: 'service-1',
    code: 'CONSULTATION.TEST',
    name_en: 'Test consultation',
    name_ar: 'استشارة تجريبية',
    description_en: '',
    description_ar: '',
    category: 'consultation',
    department: 'Dental Clinic',
    unit: 'consultation',
    adult_applicable: true,
    pediatric_applicable: true,
    min_age_years: null,
    max_age_years: null,
    assessment_required: false,
    prescription_required: false,
    physician_order_required: false,
    safety_level: 'routine',
    safety_notes_en: '',
    safety_notes_ar: '',
    status: 'active',
    relevance: 0,
    ...overrides,
  });

  it('asks for clarification for every equally relevant service match', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        service({ id: 'service-1', code: 'SERVICE.ONE', relevance: 2 }),
        service({ id: 'service-2', code: 'SERVICE.TWO', relevance: 2, status: 'inactive' }),
      ],
    });

    const result = await resolveService({
      query: 'shared alias',
      language: 'en',
      includePricing: true,
    });

    expect(result.matchStatus).toBe('ambiguous');
    expect(result.price).toBeNull();
    expect('candidates' in result ? result.candidates : []).toHaveLength(2);
  });

  it('resolves a trusted persisted service id when follow-up text is not a service name', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) {
        return { rowCount: 1, rows: [service()] };
      }
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'Dr Yasmin?',
      serviceId: 'service-1',
      language: 'en',
    });
    const serviceCall = database.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM private.catalog_services s')
    );

    expect(result.matchStatus).toBe('resolved');
    expect(serviceCall?.[1]).toEqual(['Dr Yasmin?', 'service-1']);
    expect(serviceCall?.[0]).toContain('WITH ranked_services AS');
    expect(serviceCall?.[0]).toContain('FROM ranked_services');
    expect(serviceCall?.[0]).not.toContain('ORDER BY CASE WHEN s.id');
  });

  it('keeps a child refinement on the persisted service instead of treating it as broad offers', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) {
        return { rowCount: 1, rows: [service()] };
      }
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      if (sql.includes('FROM private.service_price_versions')) {
        return { rowCount: 1, rows: [price('pediatric', null, 225)] };
      }
      if (sql.includes('FROM private.offers offer')) return { rowCount: 0, rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'for a child?',
      serviceId: 'service-1',
      language: 'en',
      ageGroup: 'pediatric',
      includePricing: true,
      includeOffers: true,
      paymentType: 'cash',
    });

    expect(result).toMatchObject({
      matchStatus: 'priced',
      service: { serviceId: 'service-1' },
      price: { amountMin: 225 },
    });
  });

  it('quotes only active same-service variants using the clinic-local date', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services')) {
        return { rowCount: 1, rows: [service()] };
      }
      if (sql.includes('FROM private.catalog_departments')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      if (sql.includes('FROM private.service_price_versions')) {
        return {
          rowCount: 1,
          rows: [
            price('quote', null, 0, {
              variant_id: null,
              variant_code: null,
              price_type: 'quote_required',
              amount_min: null,
              amount_max: null,
            }),
          ],
        };
      }
      if (sql.includes('FROM private.offers')) return { rowCount: 0, rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await getServiceSalesOptions({ query: 'Test consultation', language: 'ar' });
    const priceCall = database.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM private.service_price_versions')
    );

    expect(result.matchStatus).toBe('quote_required');
    expect(result.price?.amountMin).toBeNull();
    expect(result.message).toBe(
      'تتطلب هذه الخدمة عرض سعر مؤكداً من الاستقبال، ولا يوجد مبلغ معتمد لعرضه حالياً.'
    );
    expect(priceCall?.[0]).toContain('p.variant_id IS NULL OR v.id IS NOT NULL');
    expect(priceCall?.[0]).toContain('v.service_id = p.service_id');
    expect(priceCall?.[0]).toContain('now() AT TIME ZONE $2');
    expect(priceCall?.[1]).toEqual(['service-1', 'Asia/Riyadh']);
  });

  it('uses only active doctor profiles and lets one exact Arabic name beat partial matches', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services')) {
        return { rowCount: 1, rows: [service()] };
      }
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      if (sql.includes('FROM public.doctors doctors')) {
        return {
          rowCount: 2,
          rows: [
            {
              id: 'yasmin',
              name: 'Dr. Yasmin Tariq',
              name_ar: 'د. ياسمين طارق',
              department: 'Dental Clinic',
              rank: 'General Dentist',
              relevance: 0,
            },
            {
              id: 'yasmin-other',
              name: 'Dr. Yasmin Tariq Ali',
              name_ar: 'د. ياسمين طارق علي',
              department: 'Dental Clinic',
              rank: 'Specialist',
              relevance: 1,
            },
          ],
        };
      }
      if (sql.includes('FROM private.service_price_versions')) {
        return { rowCount: 1, rows: [price('base', null, 150)] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'Test consultation',
      language: 'ar',
      doctorName: 'د. ياسمين طارق',
      includePricing: true,
    });
    const doctorCall = database.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM public.doctors doctors')
    );

    expect(result.matchStatus).toBe('priced');
    expect(doctorCall?.[0]).toContain('JOIN private.doctor_profiles profiles');
    expect(doctorCall?.[0]).toContain("profiles.status = 'active'");
    expect(doctorCall?.[0]).toContain('profiles.name_ar');
    expect(doctorCall?.[1]).toEqual(['د. ياسمين طارق', 'ياسمين طارق']);
  });

  it.each(['دكتور ياسمين', 'دكتورة ياسمين'])(
    'returns localized ambiguous candidates and strips the full Arabic doctor title: %s',
    async (doctorName) => {
      database.query.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM private.catalog_services')) {
          return { rowCount: 1, rows: [service()] };
        }
        if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
        if (sql.includes("to_regclass('private.service_scheduling')")) {
          return { rowCount: 1, rows: [{ table_name: null }] };
        }
        if (sql.includes('FROM public.doctors doctors')) {
          return {
            rowCount: 2,
            rows: [
              {
                id: 'yasmin-one',
                name: 'Dr. Yasmin Tariq',
                name_ar: 'د. ياسمين طارق',
                department: 'Dental Clinic',
                rank: 'General Dentist',
                relevance: 1,
              },
              {
                id: 'yasmin-two',
                name: 'Dr. Yasmin Ali',
                name_ar: 'د. ياسمين علي',
                department: 'Dental Clinic',
                rank: 'Specialist',
                relevance: 1,
              },
            ],
          };
        }
        throw new Error(`Unexpected query: ${sql}`);
      });

      const result = await resolveService({
        query: 'Test consultation',
        language: 'ar',
        doctorName,
        includePricing: true,
      });
      const doctorCall = database.query.mock.calls.find(([sql]) =>
        String(sql).includes('FROM public.doctors doctors')
      );

      expect(doctorCall?.[1]).toEqual([doctorName, 'ياسمين']);
      expect(result).toMatchObject({
        matchStatus: 'doctor_ambiguous',
        doctorCandidates: [{ name: 'د. ياسمين طارق' }, { name: 'د. ياسمين علي' }],
      });
    }
  );

  it.each([
    ['What current offers are available?', null, null],
    ['Are there any laboratory offers?', 'laboratory', null],
  ] as const)(
    'queries active eligible offers without requiring a service match: %s',
    async (query, expectedCategory, expectedDepartment) => {
      database.query.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM private.catalog_services s')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM private.catalog_departments')) return { rowCount: 0, rows: [] };
        if (sql.includes('FROM private.offers offer')) {
          return {
            rowCount: 1,
            rows: [
              {
                id: 'offer-1',
                code: 'OFFER.ACTIVE',
                name_en: 'Current offer',
                name_ar: 'العرض الحالي',
                description_en: 'Available now.',
                description_ar: 'متاح الآن.',
                discount_type: 'percentage',
                discount_value: 10,
                eligibility: {},
                priority: 1,
              },
            ],
          };
        }
        throw new Error(`Unexpected query: ${sql}`);
      });

      const result = await resolveService({
        query,
        language: 'en',
        includePricing: true,
        includeOffers: true,
        paymentType: 'cash',
      });
      const offerCall = database.query.mock.calls.find(([sql]) =>
        String(sql).includes('FROM private.offers offer')
      );

      expect(result).toMatchObject({
        matchStatus: 'offers',
        offers: [{ code: 'OFFER.ACTIVE' }],
      });
      expect(offerCall?.[1]).toEqual([null, expectedCategory, expectedDepartment]);
      expect(offerCall?.[0]).toContain(
        'offer.service_id IS NULL AND offer.category IS NULL AND offer.department IS NULL'
      );
      expect(offerCall?.[0]).toContain(
        '$1::uuid IS NULL AND $2::text IS NULL AND $3::text IS NULL'
      );
      expect(offerCall?.[0]).toContain('offer.category = $2 AND offer.department IS NULL');
      expect(offerCall?.[0]).toContain(
        'offer.category IS NULL AND lower(offer.department) = lower($3)'
      );
      expect(offerCall?.[0]).toContain('scoped_service.category = $2');
    }
  );

  it('resolves a newly added Arabic department from the database for a broad offer query', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM private.catalog_departments')) {
        return {
          rowCount: 1,
          rows: [{ name_en: 'Cardiology', name_ar: 'عيادة القلب', relevance: 1 }],
        };
      }
      if (sql.includes('FROM private.offers offer')) {
        return { rowCount: 0, rows: [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'هل توجد عروض في عيادة القلب؟',
      language: 'ar',
      includePricing: true,
      includeOffers: true,
      paymentType: 'cash',
    });
    const offerCall = database.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM private.offers offer')
    );

    expect(result.matchStatus).toBe('offers_not_found');
    expect(offerCall?.[1]).toEqual([null, null, 'Cardiology']);
    expect(await resolveCatalogDepartmentFromText('عيادة القلب')).toBe('Cardiology');
  });

  it('returns a verified unrestricted offer without suppressing it for other unknown-payment offers', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM private.catalog_departments')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM private.offers offer')) {
        return {
          rowCount: 2,
          rows: [
            {
              id: 'unrestricted',
              code: 'OFFER.OPEN',
              name_en: 'Open offer',
              name_ar: 'عرض عام',
              description_en: 'Available to everyone.',
              description_ar: 'متاح للجميع.',
              discount_type: 'percentage',
              discount_value: 5,
              eligibility: {},
              priority: 1,
            },
            {
              id: 'cash-only',
              code: 'OFFER.CASH',
              name_en: 'Cash offer',
              name_ar: 'عرض نقدي',
              description_en: 'Cash only.',
              description_ar: 'نقدي فقط.',
              discount_type: 'percentage',
              discount_value: 15,
              eligibility: { payment_type: 'cash' },
              priority: 2,
            },
          ],
        };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'What offers are available?',
      language: 'en',
      includePricing: true,
      includeOffers: true,
      paymentType: 'unknown',
    });

    expect(result).toMatchObject({
      matchStatus: 'offers',
      offers: [{ code: 'OFFER.OPEN' }],
      offerEligibility: { status: 'eligible', missingFields: [] },
    });
  });

  it('uses the inferred request department when selecting a service offer', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) {
        return { rowCount: 1, rows: [service({ department: 'Dental Clinic' })] };
      }
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      if (sql.includes('FROM private.service_price_versions')) {
        return { rowCount: 1, rows: [price('base', null, 200)] };
      }
      if (sql.includes('FROM private.offers offer')) return { rowCount: 0, rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    });

    await resolveService({
      query: 'skin consultation',
      language: 'en',
      includePricing: true,
      includeOffers: true,
      paymentType: 'cash',
    });
    const offerCall = database.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM private.offers offer')
    );

    expect(offerCall?.[1]).toEqual(['service-1', 'consultation', 'Dermatology & Aesthetics']);
    expect(offerCall?.[0]).toContain("scoped_service.status = 'active'");
  });

  it('uses a new bilingual database department for scoped pricing when none is supplied', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) {
        return {
          rowCount: 1,
          rows: [service({ department: 'Family Medicine & General Practice' })],
        };
      }
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      if (sql.includes('FROM private.catalog_departments')) {
        return {
          rowCount: 1,
          rows: [{ name_en: 'Cardiology', name_ar: 'طب القلب', relevance: 1 }],
        };
      }
      if (sql.includes('FROM private.service_price_versions')) {
        return {
          rowCount: 2,
          rows: [
            price('cardiology', 'department', 300, {
              variant_department: 'Cardiology',
            }),
            price('base', null, 100),
          ],
        };
      }
      if (sql.includes('FROM private.offers offer')) return { rowCount: 0, rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'سعر استشارة طب القلب',
      language: 'ar',
      includePricing: true,
      includeOffers: true,
      paymentType: 'cash',
    });
    const offerCall = database.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM private.offers offer')
    );

    expect(result).toMatchObject({ matchStatus: 'priced', price: { amountMin: 300 } });
    expect(offerCall?.[1]).toEqual(['service-1', 'consultation', 'Cardiology']);
  });

  it('returns missing payment input instead of silently rejecting a possible offer', async () => {
    database.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM private.catalog_services s')) {
        return { rowCount: 1, rows: [service()] };
      }
      if (sql.includes('FROM private.catalog_departments')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM private.service_variants')) return { rowCount: 0, rows: [] };
      if (sql.includes("to_regclass('private.service_scheduling')")) {
        return { rowCount: 1, rows: [{ table_name: null }] };
      }
      if (sql.includes('FROM private.service_price_versions')) {
        return { rowCount: 1, rows: [price('base', null, 200)] };
      }
      if (sql.includes('FROM private.offers offer')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'cash-offer',
              code: 'CASH.OFFER',
              name_en: 'Cash offer',
              name_ar: 'عرض نقدي',
              description_en: 'Cash patients only.',
              description_ar: 'للدفع النقدي فقط.',
              discount_type: 'percentage',
              discount_value: 15,
              eligibility: { payment_type: 'cash', insurance: false },
              priority: 1,
            },
          ],
        };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const result = await resolveService({
      query: 'Test consultation',
      language: 'en',
      includePricing: true,
      includeOffers: true,
      paymentType: 'unknown',
    });

    expect(result).toMatchObject({
      matchStatus: 'priced',
      offer: null,
      offerEligibility: { status: 'needs_input', missingFields: ['paymentType'] },
    });
  });
});

describe('catalog age and safety enforcement', () => {
  it('routes deep cleaning to matching dental expertise and excludes endodontics', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        {
          doctor_id: 'yasmin',
          name: 'Dr. Yasmin Tariq',
          name_ar: 'د. ياسمين طارق',
          department: 'Dental Clinic',
          rank: 'General Dentist',
          biography_en: 'General dentist',
          biography_ar: 'طبيبة أسنان عامة',
          expertise_en: ['Deep cleaning', 'Dental cleaning'],
          expertise_ar: ['تنظيف عميق'],
          symptom_keywords_en: ['cleaning'],
          symptom_keywords_ar: ['تنظيف'],
          age_groups: ['adult'],
          languages: ['Arabic', 'English'],
          clinical_focus: 'Preventive dentistry',
          schedule_summary: '',
        },
        {
          doctor_id: 'fadi',
          name: 'Dr. Fadi Haddad',
          name_ar: 'د. فادي حداد',
          department: 'Dental Clinic',
          rank: 'Specialist Endodontist',
          biography_en: 'Endodontist',
          biography_ar: 'أخصائي علاج جذور',
          expertise_en: ['Root canal treatment'],
          expertise_ar: ['علاج الجذور'],
          symptom_keywords_en: ['root canal'],
          symptom_keywords_ar: ['عصب'],
          age_groups: ['adult'],
          languages: ['Arabic'],
          clinical_focus: 'Endodontics',
          schedule_summary: '',
        },
      ],
    });

    const result = await getDoctorRoutingOptions({
      mode: 'match_need',
      patientNeed: 'deep cleaning',
      language: 'en',
    });
    expect(result.doctors.map((doctor) => doctor.doctorId)).toEqual(['yasmin']);
  });

  it('suppresses a service price when the patient is outside the service age limits', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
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
        },
      ],
    });

    const result = await getServiceSalesOptions({
      query: 'pediatric growth check',
      language: 'ar',
      ageGroup: 'pediatric',
      ageYears: 13,
    });

    expect(result.matchStatus).toBe('age_ineligible');
    expect(result.message).toBe(
      'بالنسبة إلى هذا العمر، هذه الخدمة غير مدرجة كخدمة متاحة. يمكن للاستقبال التحقق منها أو المساعدة في اختيار خدمة مناسبة للعمر.'
    );
    expect(result.message).not.toContain('13 سنة');
    expect(result.offer).toBeNull();
    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it('uses numeric minimum ages when routing pediatric dental patients', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        {
          doctor_id: 'dentist',
          name: 'Dentist',
          name_ar: 'طبيب أسنان',
          department: 'Dental Clinic',
          rank: 'Specialist',
          biography_en: 'Dentist',
          biography_ar: 'طبيب أسنان',
          expertise_en: ['Pediatric dentistry'],
          expertise_ar: ['أسنان الأطفال'],
          symptom_keywords_en: ['child dentist'],
          symptom_keywords_ar: ['أسنان أطفال'],
          age_groups: ['adult', 'pediatric_5_plus'],
        },
        {
          doctor_id: 'pediatrician',
          name: 'Pediatrician',
          name_ar: 'طبيب أطفال',
          department: 'Pediatrics',
          rank: 'Specialist',
          biography_en: 'Pediatrician',
          biography_ar: 'طبيب أطفال',
          expertise_en: ['Child health'],
          expertise_ar: ['صحة الطفل'],
          symptom_keywords_en: ['child'],
          symptom_keywords_ar: ['طفل'],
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
      rows: [
        {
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
        },
      ],
    });

    const result = await getCareGuidance({
      patientMessage: 'This is a sudden worst headache',
      language: 'en',
    });

    expect(result).toEqual(
      expect.objectContaining({
        redFlagDetected: true,
        safetyLevel: 'emergency',
        suppressPricing: true,
        suppressOffers: true,
        approvedGuidance: [],
        cta: '997',
      })
    );
  });

  it('scans every overlapping approved card before choosing routine guidance', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 2,
      rows: [
        {
          id: 'general-headache-card',
          code: 'GUIDE.HEADACHE',
          topic_en: 'Headache',
          topic_ar: 'الصداع',
          comfort_guidance_en: ['Rest'],
          comfort_guidance_ar: ['الراحة'],
          red_flags_en: ['loss of consciousness'],
          red_flags_ar: ['فقدان الوعي'],
          recommended_department: 'Family Medicine & General Practice',
          safety_level: 'urgent',
          escalation_en: 'Contact 937.',
          escalation_ar: 'تواصل مع 937.',
        },
        {
          id: 'meningitis-red-flag-card',
          code: 'GUIDE.STIFF_NECK',
          topic_en: 'Stiff neck',
          topic_ar: 'تيبس الرقبة',
          comfort_guidance_en: [],
          comfort_guidance_ar: [],
          red_flags_en: ['stiff neck'],
          red_flags_ar: ['تيبس الرقبة'],
          recommended_department: 'Emergency Medicine',
          safety_level: 'routine',
          escalation_en: 'Call 997 now.',
          escalation_ar: 'اتصل على 997 الآن.',
        },
      ],
    });

    const result = await getCareGuidance({
      patientMessage: 'I have a headache and stiff neck',
      language: 'en',
    });

    expect(result).toEqual(
      expect.objectContaining({
        guidanceCardId: 'meningitis-red-flag-card',
        redFlagDetected: true,
        safetyLevel: 'emergency',
        suppressPricing: true,
        suppressOffers: true,
        cta: '997',
      })
    );
    expect(database.query).toHaveBeenCalledWith(
      expect.stringContaining('unnest(red_flags_en || red_flags_ar)'),
      ['I have a headache and stiff neck']
    );
    expect(database.query).toHaveBeenCalledWith(
      expect.stringContaining('unnest(red_flags_en) red_flag'),
      ['I have a headache and stiff neck']
    );
    expect(database.query).toHaveBeenCalledWith(
      expect.stringContaining('unnest(red_flags_ar) red_flag'),
      ['I have a headache and stiff neck']
    );
    expect(database.query).toHaveBeenCalledWith(expect.stringContaining('LIMIT 50'), [
      'I have a headache and stiff neck',
    ]);
  });

  it('checks Arabic and English red flags regardless of the response language', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: 'bilingual-card',
          code: 'GUIDE.BILINGUAL',
          topic_en: 'Headache',
          topic_ar: 'الصداع',
          comfort_guidance_en: ['Rest'],
          comfort_guidance_ar: ['الراحة'],
          red_flags_en: ['stiff neck'],
          red_flags_ar: ['تيبس الرقبة'],
          recommended_department: 'Emergency Medicine',
          safety_level: 'routine',
          escalation_en: 'Call 997 now.',
          escalation_ar: 'اتصل على 997 الآن.',
        },
      ],
    });

    const result = await getCareGuidance({
      patientMessage: 'عندي صداع مع تيبس الرقبة',
      language: 'en',
    });

    expect(result).toEqual(
      expect.objectContaining({
        guidanceCardId: 'bilingual-card',
        redFlagDetected: true,
        safetyLevel: 'emergency',
        escalation: 'Call 997 now.',
      })
    );
  });

  it.each([
    ['sudden loss of balance', 'sudden loss of balance', 'en'],
    ['فقدان مفاجئ للتوازن', 'فقدان مفاجئ للتوازن', 'ar'],
  ] as const)(
    'escalates a DB-approved red-flag-only phrase even without a symptom keyword: %s',
    async (patientMessage, redFlag, language) => {
      database.query.mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 'red-flag-only-card',
            code: 'GUIDE.RED_FLAG_ONLY',
            topic_en: 'Neurologic warning',
            topic_ar: 'علامة عصبية تحذيرية',
            comfort_guidance_en: [],
            comfort_guidance_ar: [],
            red_flags_en: [redFlag],
            red_flags_ar: [redFlag],
            recommended_department: 'Emergency Medicine',
            safety_level: 'urgent',
            escalation_en: 'Call 997 now.',
            escalation_ar: 'اتصل على 997 الآن.',
          },
        ],
      });

      const result = await getCareGuidance({ patientMessage, language });

      expect(result).toMatchObject({
        guidanceCardId: 'red-flag-only-card',
        redFlagDetected: true,
        safetyLevel: 'emergency',
        suppressPricing: true,
      });
    }
  );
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
    expect(offerIsEligible(offer({ payment_type: 'cash', insurance: false }), 'insurance')).toBe(
      false
    );
    expect(offerIsEligible(offer({ payment_type: 'cash', insurance: false }), 'unknown')).toBe(
      false
    );
  });

  it('enforces the installment minimum', () => {
    const installment = offer({ payment_type: 'self_pay', minimum_price: 1000 });
    expect(offerIsEligible(installment, 'self_pay', price('high', null, 1200))).toBe(true);
    expect(offerIsEligible(installment, 'self_pay', price('low', null, 999))).toBe(false);
  });

  it('shows insurance-only offers only for an insurance payment type', () => {
    const insuranceOnly = offer({ insurance: true });
    expect(offerIsEligible(insuranceOnly, 'insurance')).toBe(true);
    expect(offerIsEligible(insuranceOnly, 'cash')).toBe(false);
    expect(offerIsEligible(insuranceOnly, 'unknown')).toBe(false);
  });

  it('does not assume self-pay eligibility when payment type is unknown', () => {
    const selfPayOnly = offer({ insurance: false });
    expect(offerIsEligible(selfPayOnly, 'cash')).toBe(true);
    expect(offerIsEligible(selfPayOnly, 'self_pay')).toBe(true);
    expect(offerIsEligible(selfPayOnly, 'unknown')).toBe(false);
  });

  it('reports unknown payment type as required input for a payment-restricted offer', () => {
    expect(
      evaluateOfferEligibility(offer({ payment_type: 'cash', insurance: false }), 'unknown')
    ).toEqual({ status: 'needs_input', missingFields: ['paymentType'] });
  });

  it('fails closed for unsupported or malformed eligibility rules', () => {
    expect(offerIsEligible(offer({ membership_tier: 'gold' }), 'cash')).toBe(false);
    expect(offerIsEligible(offer({ payment_type: 'card' }), 'cash')).toBe(false);
    expect(
      offerIsEligible(offer({ minimum_price: 'not-a-number' }), 'cash', price('base', null, 100))
    ).toBe(false);
  });
});

describe('catalog scope inference', () => {
  it.each([
    ['laboratory offers', 'laboratory'],
    ['عروض التحاليل', 'laboratory'],
    ['aesthetic promotions', 'aesthetic'],
    ['خصومات الباقات', 'package'],
  ])('infers the offer category from %s', (query, expected) => {
    expect(inferCategoryFromText(query)).toBe(expected);
  });
});
