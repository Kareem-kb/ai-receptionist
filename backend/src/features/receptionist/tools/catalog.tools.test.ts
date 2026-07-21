import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveService: vi.fn(),
  listCatalogServices: vi.fn(),
  clearSelectedService: vi.fn(),
  getWorkflowState: vi.fn(),
  saveWorkflowState: vi.fn(),
}));

vi.mock('@/features/catalog/service-resolution.service.js', () => ({
  resolveService: mocks.resolveService,
  listCatalogServices: mocks.listCatalogServices,
  getServiceSalesOptions: vi.fn(),
  inferConsultationRank: (query: string) => (/consultant/i.test(query) ? 'Consultant' : undefined),
}));
vi.mock('@/features/catalog/care-guidance.service.js', () => ({ getCareGuidance: vi.fn() }));
vi.mock('@/features/catalog/doctor-routing.service.js', () => ({
  getDoctorRoutingOptions: vi.fn(),
}));
vi.mock('@/features/receptionist/workflow-state.repository.js', () => ({
  clearSelectedService: mocks.clearSelectedService,
  getWorkflowState: mocks.getWorkflowState,
  saveWorkflowState: mocks.saveWorkflowState,
}));

import { listServicesTool, resolveServiceTool } from './catalog.tools.js';

beforeEach(() => {
  mocks.resolveService.mockReset().mockResolvedValue({ ok: true, matchStatus: 'not_found' });
  mocks.listCatalogServices.mockReset().mockResolvedValue({ ok: true, departments: [] });
  mocks.clearSelectedService.mockReset();
  mocks.getWorkflowState.mockReset().mockResolvedValue(null);
  mocks.saveWorkflowState.mockReset();
});

describe('list_services catalog overview', () => {
  it('returns only the authoritative database-backed catalog summary', async () => {
    const result = await listServicesTool.invoke({ language: 'en' });

    expect(mocks.listCatalogServices).toHaveBeenCalledWith({ language: 'en' });
    expect(JSON.parse(result)).toEqual({ ok: true, departments: [] });
  });
});

describe('resolve_service pricing enforcement', () => {
  it.each(['How much is a cleaning?', 'كم سعر تنظيف الأسنان؟'])(
    'overrides includePricing=false for an explicit price question: %s',
    async (currentUserText) => {
      await resolveServiceTool.invoke(
        {
          query: 'cleaning',
          language: currentUserText.startsWith('How') ? 'en' : 'ar',
          paymentType: 'unknown',
          includePricing: false,
          includeOffers: false,
        },
        { configurable: { currentUserText } }
      );

      expect(mocks.resolveService).toHaveBeenCalledWith(
        expect.objectContaining({ includePricing: true })
      );
    }
  );

  it('forces pricing for an inclusion question because the approved answer lives on the price row', async () => {
    await resolveServiceTool.invoke(
      {
        query: 'cleaning',
        language: 'en',
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      },
      { configurable: { currentUserText: 'What does cleaning include?' } }
    );

    expect(mocks.resolveService).toHaveBeenCalledWith(
      expect.objectContaining({ includePricing: true })
    );
  });

  it('forces pricing and offer lookup when the patient asks for an offer', async () => {
    await resolveServiceTool.invoke(
      {
        query: 'cleaning',
        language: 'en',
        paymentType: 'cash',
        includePricing: false,
        includeOffers: false,
      },
      { configurable: { currentUserText: 'What is the cleaning price and current offer?' } }
    );

    expect(mocks.resolveService).toHaveBeenCalledWith(
      expect.objectContaining({ includePricing: true, includeOffers: true })
    );
  });

  it.each([
    ['Dr Yasmin?', { doctorName: 'Dr Yasmin' }],
    ['consultant?', { doctorRank: 'Consultant' }],
    ['for a child?', { ageGroup: 'pediatric' }],
  ] as const)(
    'keeps pricing enabled when a forced contextual resolver call refines the prior quote: %s',
    async (currentUserText, expectedRefinement) => {
      await resolveServiceTool.invoke(
        {
          query: 'consultation',
          language: 'en',
          paymentType: 'unknown',
          includePricing: false,
          includeOffers: false,
        },
        { configurable: { currentUserText } }
      );

      expect(mocks.resolveService).toHaveBeenCalledWith(
        expect.objectContaining({
          includePricing: true,
          includeOffers: false,
          ...expectedRefinement,
        })
      );
    }
  );

  it('reuses the trusted persisted service when the model sends only a doctor follow-up', async () => {
    mocks.getWorkflowState.mockResolvedValue({ selectedServiceId: 'service-1' });

    await resolveServiceTool.invoke(
      {
        query: 'Dr Yasmin?',
        language: 'en',
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      },
      {
        configurable: {
          currentUserText: 'Dr Yasmin?',
          thread_id: 'conversation-1',
          channelIdentityId: 'identity-1',
          trustedContextualSalesFollowUp: true,
        },
      }
    );

    expect(mocks.resolveService).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'Dr Yasmin?',
        serviceId: 'service-1',
        doctorName: 'Dr Yasmin',
        includePricing: true,
      })
    );
  });

  it('rechecks offers for the persisted service when payment type is the follow-up detail', async () => {
    mocks.getWorkflowState.mockResolvedValue({ selectedServiceId: 'service-1' });

    await resolveServiceTool.invoke(
      {
        query: 'cash?',
        language: 'en',
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      },
      { configurable: { currentUserText: 'cash?', trustedContextualSalesFollowUp: true } }
    );

    expect(mocks.resolveService).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceId: 'service-1',
        paymentType: 'cash',
        includePricing: true,
        includeOffers: true,
      })
    );
  });

  it('does not silently treat an ambiguous card reply as self-pay', async () => {
    await resolveServiceTool.invoke(
      {
        query: 'card?',
        language: 'en',
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      },
      { configurable: { currentUserText: 'card?' } }
    );

    expect(mocks.resolveService).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      })
    );
  });

  it('clears a stale service selection after a new unresolved catalog question', async () => {
    await resolveServiceTool.invoke(
      {
        query: 'unknown treatment',
        language: 'en',
        paymentType: 'unknown',
        includePricing: true,
        includeOffers: false,
      },
      {
        configurable: {
          currentUserText: 'How much is the unknown treatment?',
          thread_id: 'conversation-1',
          channelIdentityId: 'identity-1',
        },
      }
    );

    expect(mocks.clearSelectedService).toHaveBeenCalledWith(expect.anything());
  });

  it('does not clear the prior service when a contextual refinement cannot resolve', async () => {
    mocks.getWorkflowState.mockResolvedValue({ selectedServiceId: 'service-1' });

    await resolveServiceTool.invoke(
      {
        query: 'Dr Unknown?',
        language: 'en',
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      },
      {
        configurable: {
          currentUserText: 'Dr Unknown?',
          trustedContextualSalesFollowUp: true,
        },
      }
    );

    expect(mocks.clearSelectedService).not.toHaveBeenCalled();
  });

  it.each(['quote_required', 'price_not_listed'])(
    'persists the unambiguous service for a later follow-up when status is %s',
    async (matchStatus) => {
      mocks.resolveService.mockResolvedValue({
        ok: true,
        matchStatus,
        service: { serviceId: 'service-1' },
      });

      await resolveServiceTool.invoke(
        {
          query: 'special procedure',
          language: 'en',
          paymentType: 'unknown',
          includePricing: true,
          includeOffers: false,
        },
        { configurable: { currentUserText: 'What is the price of the special procedure?' } }
      );

      expect(mocks.saveWorkflowState).toHaveBeenCalledWith(expect.anything(), {
        selectedServiceId: 'service-1',
      });
    }
  );

  it.each(['Does insurance cover it?', 'Is it covered under insurance?', 'هل يغطيه التأمين؟'])(
    'reuses the persisted service for a trusted natural coverage follow-up: %s',
    async (text) => {
      mocks.getWorkflowState.mockResolvedValue({ selectedServiceId: 'service-1' });

      await resolveServiceTool.invoke(
        {
          query: text,
          language: /\p{Script=Arabic}/u.test(text) ? 'ar' : 'en',
          paymentType: 'unknown',
          includePricing: false,
          includeOffers: false,
        },
        {
          configurable: {
            currentUserText: text,
            trustedContextualSalesFollowUp: true,
          },
        }
      );

      expect(mocks.resolveService).toHaveBeenCalledWith(
        expect.objectContaining({
          serviceId: 'service-1',
          includePricing: true,
        })
      );
    }
  );

  it('does not reuse stale service state for an untrusted standalone modifier', async () => {
    mocks.getWorkflowState.mockResolvedValue({ selectedServiceId: 'stale-service' });

    await resolveServiceTool.invoke(
      {
        query: 'Does insurance cover it?',
        language: 'en',
        paymentType: 'unknown',
        includePricing: false,
        includeOffers: false,
      },
      { configurable: { currentUserText: 'Does insurance cover it?' } }
    );

    expect(mocks.getWorkflowState).not.toHaveBeenCalled();
    expect(mocks.resolveService).toHaveBeenCalledWith(
      expect.not.objectContaining({ serviceId: expect.anything() })
    );
    expect(mocks.clearSelectedService).toHaveBeenCalled();
  });
});
