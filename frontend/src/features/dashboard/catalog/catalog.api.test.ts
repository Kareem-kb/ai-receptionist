import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  replaceClosures,
  replaceOpeningHours,
  replacePackageComponents,
  replacePersonWorkingHours,
  saveClinicalRule,
  saveKnowledgeDocument,
  savePerson,
  savePromotion,
  saveService,
  updateProfile,
} from './catalog.api';

const token = 'access-token';
const serviceId = '11111111-1111-4111-8111-111111111111';
const personId = '22222222-2222-4222-8222-222222222222';

describe('current catalog API contracts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const capture = async (action: () => Promise<unknown>) => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await action();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url, init, body: init.body ? JSON.parse(String(init.body)) : undefined };
  };

  it('saves clinic profile, opening hours, and closures', async () => {
    const profile = await capture(() => updateProfile(token, {
      businessType: 'clinic',
      name: 'AI Clinic',
      currency: 'SAR',
      defaultLanguage: 'en',
      timezone: 'Asia/Riyadh',
      phone: null,
      whatsappAccountId: null,
      addressText: null,
      mapUrl: null,
      parkingText: null,
      bookingHorizonDays: 60,
      slotIntervalMinutes: 15,
    }));
    expect(profile).toMatchObject({
      url: '/api/dashboard/catalog/profile',
      init: { method: 'PATCH' },
    });

    const hours = await capture(() => replaceOpeningHours(token, [
      { dayOfWeek: 0, startLocal: '09:00', endLocal: '17:00' },
    ]));
    expect(hours.url).toBe('/api/dashboard/catalog/opening-hours');
    expect(hours.body.openingHours).toHaveLength(1);

    const closures = await capture(() => replaceClosures(token, [
      { closedOn: '2026-09-23', reason: 'Holiday' },
    ]));
    expect(closures.url).toBe('/api/dashboard/catalog/closures');
    expect(closures.body.closures[0].closedOn).toBe('2026-09-23');
  });

  it('saves a fixed-price service and package components', async () => {
    const service = await capture(() => saveService(token, {
      categoryId: '33333333-3333-4333-8333-333333333333',
      title: 'Consultation',
      description: null,
      keywords: ['consultation'],
      price: 150,
      durationMinutes: 30,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      publicationStatus: 'approved',
    }, serviceId));
    expect(service).toMatchObject({
      url: `/api/dashboard/catalog/services/${serviceId}`,
      init: { method: 'PATCH' },
    });
    expect(service.body.price).toBe(150);
    expect(service.body).not.toHaveProperty('priceType');

    const components = await capture(() => replacePackageComponents(token, serviceId, [
      { serviceId: '44444444-4444-4444-8444-444444444444', quantity: 2 },
    ]));
    expect(components.url).toBe(`/api/dashboard/catalog/packages/${serviceId}/components`);
    expect(components.body.components).toHaveLength(1);
  });

  it('saves only supported promotion fields', async () => {
    const result = await capture(() => savePromotion(token, {
      title: 'Summer offer',
      description: null,
      discountType: 'percentage',
      discountValue: 10,
      startsAt: null,
      endsAt: null,
      publicationStatus: 'approved',
      serviceIds: [serviceId],
    }));
    expect(result.url).toBe('/api/dashboard/catalog/promotions');
    expect(result.body).toMatchObject({
      discountType: 'percentage',
      discountValue: 10,
      serviceIds: [serviceId],
    });
    expect(result.body).not.toHaveProperty('eligibility');
  });

  it('saves whitelisted person routing data and working hours', async () => {
    const person = await capture(() => savePerson(token, {
      personType: 'doctor',
      displayName: 'Doctor One',
      description: null,
      spokenLanguages: ['Arabic', 'English'],
      isBookable: true,
      professionalData: {
        display_name_ar: 'الطبيب الأول',
        department: 'General Care',
        specialty: 'Family Medicine',
        rank: 'Consultant',
        expertise_en: ['Preventive care'],
        expertise_ar: ['الرعاية الوقائية'],
      },
      serviceIds: [serviceId],
    }, personId));
    expect(person.url).toBe(`/api/dashboard/catalog/people/${personId}`);
    expect(person.body.professionalData).not.toHaveProperty('ageGroups');

    const hours = await capture(() => replacePersonWorkingHours(token, personId, [
      { dayOfWeek: 1, startLocal: '09:00', endLocal: '17:00' },
    ]));
    expect(hours.url).toBe(`/api/dashboard/catalog/people/${personId}/working-hours`);
  });

  it('saves clinical rules and knowledge documents', async () => {
    const rule = await capture(() => saveClinicalRule(token, {
      serviceId,
      ruleType: 'preparation',
      ruleText: 'Fast for eight hours.',
      ruleData: {},
      publicationStatus: 'approved',
    }));
    expect(rule.url).toBe('/api/dashboard/catalog/clinical-rules');
    expect(rule.body.ruleType).toBe('preparation');

    const knowledge = await capture(() => saveKnowledgeDocument(token, {
      documentType: 'clinic_policy',
      serviceId,
      personId: null,
      sourceContent: 'Approved clinic information.',
      publicationStatus: 'approved',
    }));
    expect(knowledge.url).toBe('/api/dashboard/catalog/knowledge-documents');
    expect(knowledge.body.sourceContent).toBe('Approved clinic information.');
  });
});
