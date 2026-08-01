import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { listActivePromotions, resolveService } from './service-resolution.service.js';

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
