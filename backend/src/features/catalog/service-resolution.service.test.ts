import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import {
  listActivePromotions,
  listCatalogServices,
  resolveService,
} from './service-resolution.service.js';

const discovery = {
  service_id: '00000000-0000-0000-0000-000000000101',
  title: 'Dental cleaning',
  category_name: 'Dental',
  keywords: ['cleaning'],
  relevance: 1,
};

const details = {
  service_id: discovery.service_id,
  title: discovery.title,
  description: 'Approved cleaning service',
  category_name: 'Dental',
  keywords: ['cleaning'],
  price: '250.00',
  currency: 'SAR',
  duration_minutes: 30,
  buffer_before_minutes: 5,
  buffer_after_minutes: 10,
  promotions: [
    {
      promotionId: 'promotion-1',
      title: 'Summer offer',
      description: null,
      discountType: 'percentage',
      discountValue: '15',
      startsAt: null,
      endsAt: null,
    },
    {
      promotionId: 'promotion-2',
      title: 'Fixed saving',
      description: null,
      discountType: 'fixed',
      discountValue: '20',
      startsAt: null,
      endsAt: null,
    },
  ],
  package_components: [
    {
      serviceId: '00000000-0000-0000-0000-000000000102',
      title: 'Consultation',
      quantity: '2',
    },
  ],
  clinical_rules: [
    {
      ruleId: 'rule-1',
      ruleType: 'preparation',
      ruleText: 'Arrive ten minutes early.',
      ruleData: {},
    },
  ],
};

beforeEach(() => {
  database.query.mockReset();
});

describe('authoritative service resolution contract', () => {
  it.each([
    {
      language: 'en' as const,
      expectedCategory: 'Dermatology',
      expectedService: 'Dermatology Consultation',
    },
    {
      language: 'ar' as const,
      expectedCategory: 'الجلدية',
      expectedService: 'استشارة جلدية',
    },
  ])('localizes service discovery labels for $language', async (input) => {
    database.query.mockResolvedValueOnce({
      rows: [
        {
          category_name: 'Dermatology',
          service_count: '1',
          examples: [
            {
              title: 'Dermatology Consultation',
              keywords: ['skin doctor', 'استشارة جلدية', 'طبيب جلدية'],
            },
          ],
        },
      ],
      rowCount: 1,
    });

    await expect(listCatalogServices({ language: input.language })).resolves.toEqual({
      ok: true,
      totalCategories: 1,
      categories: [
        {
          name: input.expectedCategory,
          serviceCount: 1,
          examples: [input.expectedService],
        },
      ],
    });
    expect(database.query.mock.calls[0]?.[0]).toContain("'keywords', keywords");
  });

  it('returns the three observed service examples entirely in Arabic', async () => {
    database.query.mockResolvedValueOnce({
      rows: [
        {
          category_name: 'Dermatology',
          service_count: '1',
          examples: [
            {
              title: 'Dermatology Consultation',
              keywords: ['skin doctor', 'استشارة جلدية'],
            },
          ],
        },
        {
          category_name: 'Family Medicine',
          service_count: '1',
          examples: [
            {
              title: 'Family Medicine Consultation',
              keywords: ['family doctor', 'استشارة طب الأسرة'],
            },
          ],
        },
        {
          category_name: 'Pediatrics',
          service_count: '1',
          examples: [
            {
              title: 'Pediatric Consultation',
              keywords: ['child doctor', 'استشارة أطفال'],
            },
          ],
        },
      ],
      rowCount: 3,
    });

    const result = await listCatalogServices({ language: 'ar' });

    expect(result.categories).toEqual([
      { name: 'الجلدية', serviceCount: 1, examples: ['استشارة جلدية'] },
      { name: 'طب الأسرة', serviceCount: 1, examples: ['استشارة طب الأسرة'] },
      { name: 'طب الأطفال', serviceCount: 1, examples: ['استشارة أطفال'] },
    ]);
    const visibleLabels = result.categories
      .flatMap((category) => [category.name, ...category.examples])
      .join(' ');
    expect(visibleLabels).not.toMatch(/[A-Za-z]/u);
  });

  it('lists active promotions and their approved services in one round trip', async () => {
    database.query.mockResolvedValueOnce({
      rows: [
        {
          promotion_id: 'promotion-1',
          title: 'Welcome offer',
          description: 'SAR 50 off selected consultations.',
          discount_type: 'fixed',
          discount_value: '50',
          currency: 'SAR',
          services: [
            { serviceId: 'service-1', title: 'Family Medicine Consultation' },
            { serviceId: 'service-2', title: 'Pediatric Consultation' },
          ],
        },
      ],
      rowCount: 1,
    });

    await expect(listActivePromotions({ language: 'en' })).resolves.toEqual({
      ok: true,
      status: 'available',
      currency: 'SAR',
      promotions: [
        {
          promotionId: 'promotion-1',
          title: 'Welcome offer',
          description: 'SAR 50 off selected consultations.',
          discountType: 'fixed',
          discountValue: 50,
          services: [
            { serviceId: 'service-1', title: 'Family Medicine Consultation' },
            { serviceId: 'service-2', title: 'Pediatric Consultation' },
          ],
        },
      ],
    });
    expect(database.query).toHaveBeenCalledTimes(1);
    expect(database.query.mock.calls[0]?.[0]).toContain('approved_promotions_v');
    expect(database.query.mock.calls[0]?.[0]).toContain('LIMIT 3');
  });

  it('returns an authoritative empty active-promotion list', async () => {
    database.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await expect(listActivePromotions({ language: 'ar' })).resolves.toEqual({
      ok: true,
      status: 'none',
      currency: 'SAR',
      promotions: [],
    });
    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it('uses Arabic service aliases and suppresses untranslated promotion copy', async () => {
    database.query.mockResolvedValueOnce({
      rows: [
        {
          promotion_id: 'promotion-1',
          title: 'Welcome offer',
          description: 'SAR 50 off selected consultations.',
          discount_type: 'fixed',
          discount_value: '50',
          currency: 'SAR',
          services: [
            {
              serviceId: 'service-1',
              title: 'Family Medicine Consultation',
              keywords: ['family doctor', 'استشارة طب الأسرة'],
            },
          ],
        },
      ],
      rowCount: 1,
    });

    await expect(listActivePromotions({ language: 'ar' })).resolves.toEqual({
      ok: true,
      status: 'available',
      currency: 'SAR',
      promotions: [
        {
          promotionId: 'promotion-1',
          title: 'عرض معتمد',
          description: null,
          discountType: 'fixed',
          discountValue: 50,
          services: [{ serviceId: 'service-1', title: 'استشارة طب الأسرة' }],
        },
      ],
    });
  });

  it('uses exactly two round trips for a matched service and returns current capabilities', async () => {
    database.query
      .mockResolvedValueOnce({ rows: [discovery], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [details], rowCount: 1 });

    const result = await resolveService({
      query: 'Dental cleaning',
      language: 'en',
      includePricing: true,
      includeOffers: true,
    });

    expect(database.query).toHaveBeenCalledTimes(2);
    expect(database.query.mock.calls[1]?.[0]).toContain('approved_promotions_v');
    expect(database.query.mock.calls[1]?.[0]).toContain('service_components');
    expect(database.query.mock.calls[1]?.[0]).toContain('approved_service_rules_v');
    expect(result).toEqual({
      ok: true,
      matchStatus: 'matched',
      service: {
        serviceId: discovery.service_id,
        title: 'Dental cleaning',
        description: 'Approved cleaning service',
        categoryName: 'Dental',
        keywords: ['cleaning'],
        durationMinutes: 30,
        bufferBeforeMinutes: 5,
        bufferAfterMinutes: 10,
        price: 250,
        currency: 'SAR',
      },
      packageComponents: [
        {
          serviceId: '00000000-0000-0000-0000-000000000102',
          title: 'Consultation',
          quantity: 2,
        },
      ],
      promotions: [
        expect.objectContaining({
          promotionId: 'promotion-1',
          discountType: 'percentage',
          discountValue: 15,
        }),
        expect.objectContaining({
          promotionId: 'promotion-2',
          discountType: 'fixed',
          discountValue: 20,
        }),
      ],
      clinicalRules: details.clinical_rules,
    });
  });

  it('returns Arabic display labels while preserving the English lookup authority', async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [
          {
            ...discovery,
            keywords: ['cleaning', 'تنظيف الأسنان'],
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            ...details,
            keywords: ['cleaning', 'تنظيف الأسنان'],
            category_name: 'Dental',
            package_components: [
              {
                serviceId: '00000000-0000-0000-0000-000000000102',
                title: 'Consultation',
                keywords: ['consultation', 'استشارة أسنان'],
                quantity: '2',
              },
            ],
          },
        ],
        rowCount: 1,
      });

    const result = await resolveService({
      query: 'تنظيف الأسنان',
      language: 'ar',
      includePricing: true,
      includeOffers: true,
    });

    expect(result).toMatchObject({
      matchStatus: 'matched',
      service: {
        title: 'تنظيف الأسنان',
        categoryName: 'الأسنان',
        description: null,
      },
      packageComponents: [{ title: 'استشارة أسنان' }],
      promotions: [
        { title: 'عرض معتمد', description: null },
        { title: 'عرض معتمد', description: null },
      ],
    });
    expect(database.query.mock.calls[0]?.[1]).toEqual(['تنظيف الأسنان', null, null]);
  });

  it('fails closed by omitting pricing and promotions when they were not requested', async () => {
    database.query
      .mockResolvedValueOnce({ rows: [discovery], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [details], rowCount: 1 });

    const result = await resolveService({
      query: 'Dental cleaning',
      language: 'en',
      includePricing: false,
      includeOffers: false,
    });

    expect(result.service).not.toHaveProperty('price');
    expect(result.service).not.toHaveProperty('currency');
    expect(result.promotions).toEqual([]);
    expect(result).not.toHaveProperty('insurance');
    expect(result).not.toHaveProperty('ageEligibility');
    expect(result).not.toHaveProperty('priceRange');
  });

  it('uses one discovery round trip for ambiguous services', async () => {
    database.query.mockResolvedValueOnce({
      rows: [
        discovery,
        {
          ...discovery,
          service_id: '00000000-0000-0000-0000-000000000103',
          title: 'Deep cleaning',
        },
      ],
      rowCount: 2,
    });

    await expect(
      resolveService({ query: 'cleaning', language: 'en', includePricing: true })
    ).resolves.toMatchObject({
      ok: true,
      matchStatus: 'ambiguous',
      candidates: [{ title: 'Dental cleaning' }, { title: 'Deep cleaning' }],
    });
    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it('uses one discovery round trip for missing services', async () => {
    database.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(
      resolveService({ query: 'unknown service', language: 'en', includePricing: true })
    ).resolves.toEqual({ ok: true, matchStatus: 'not_found', candidates: [] });
    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it('does not serialize a database failure into a pseudo-authoritative result', async () => {
    database.query.mockRejectedValueOnce(new Error('database connection refused'));
    await expect(
      resolveService({ query: 'cleaning', language: 'en', includePricing: true })
    ).rejects.toThrow('database connection refused');
  });
});
