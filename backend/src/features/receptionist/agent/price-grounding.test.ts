import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import {
  getSalesResolutionToolRequirements,
  groundPriceReply,
  hasBroadOfferIntent,
  hasContextualSalesModifier,
  hasOfferIntent,
  hasPriceIntent,
  isContextualSalesFollowUp,
  isServiceChoiceSalesFollowUp,
  isUnmatchedServiceSalesFollowUp,
  requirePriceResolutionToolArguments,
  shouldForceActivePromotionList,
  shouldForcePriceResolution,
} from './price-grounding.js';

const matchedResolution = {
  matchStatus: 'matched' as const,
  service: {
    serviceId: 'service-1',
    title: 'Dental cleaning',
    price: 250,
    currency: 'SAR',
  },
  packageComponents: [],
  promotions: [],
  clinicalRules: [],
};

const toolExchange = (
  humanText: string,
  resolution: Record<string, unknown>,
  options: {
    callId?: string;
    ok?: boolean;
    preflight?: Record<string, unknown>;
  } = {}
): BaseMessage[] => {
  const callId = options.callId ?? 'resolve-1';
  return [
    ...(options.preflight
      ? [new SystemMessage(`[Deterministic Care Preflight] ${JSON.stringify(options.preflight)}`)]
      : []),
    new HumanMessage(humanText),
    new AIMessage({
      content: '',
      tool_calls: [
        {
          id: callId,
          name: 'resolve_service',
          args: {
            query: humanText,
            language: 'en',
            serviceId: null,
            department: null,
            includePricing: true,
            includeOffers: false,
          },
          type: 'tool_call',
        },
      ],
    }),
    new ToolMessage({
      content:
        options.ok === false
          ? JSON.stringify({
              ok: false,
              status: 'tool_unavailable',
              error: {
                code: 'tool_unavailable',
                message: 'The requested operation is temporarily unavailable.',
                retryable: true,
              },
            })
          : JSON.stringify({
              ok: true,
              status:
                typeof resolution.matchStatus === 'string' ? resolution.matchStatus : 'completed',
              data: resolution,
            }),
      name: 'resolve_service',
      tool_call_id: callId,
    }),
  ];
};

const promotionListExchange = (
  humanText: string,
  result: Record<string, unknown>,
  options: { ok?: boolean; preflight?: Record<string, unknown> } = {}
): BaseMessage[] => [
  ...(options.preflight
    ? [new SystemMessage(`[Deterministic Care Preflight] ${JSON.stringify(options.preflight)}`)]
    : []),
  new HumanMessage(humanText),
  new AIMessage({
    content: '',
    tool_calls: [
      {
        id: 'promotions-1',
        name: 'list_active_promotions',
        args: { language: 'en' },
        type: 'tool_call',
      },
    ],
  }),
  new ToolMessage({
    content:
      options.ok === false
        ? JSON.stringify({
            ok: false,
            status: 'tool_unavailable',
            error: {
              code: 'tool_unavailable',
              message: 'The requested operation is temporarily unavailable.',
              retryable: true,
            },
          })
        : JSON.stringify({
            ok: true,
            status:
              Array.isArray(result.promotions) && result.promotions.length ? 'available' : 'none',
            data: result,
          }),
    name: 'list_active_promotions',
    tool_call_id: 'promotions-1',
  }),
];

describe('current catalog sales intent', () => {
  it.each([
    'What is the price of a consultation?',
    'How much is the glucose test?',
    'Does my insurance cover cleaning?',
    'كم سعر تنظيف الأسنان؟',
    'هل التأمين يغطي الكشف؟',
  ])('recognizes a grounded pricing question: %s', (text) => {
    expect(hasPriceIntent(text)).toBe(true);
  });

  it.each([
    'How much insulin should I take?',
    'How much water should I drink?',
    'I need two extra appointments',
    'My blood glucose is 180',
  ])('does not confuse clinical quantities with price: %s', (text) => {
    expect(hasPriceIntent(text)).toBe(false);
  });

  it.each(['Any promotions for cleaning?', 'هل توجد عروض لتنظيف الأسنان؟'])(
    'recognizes promotion intent: %s',
    (text) => {
      expect(hasOfferIntent(text)).toBe(true);
    }
  );

  it('recognizes the observed teeth-whitening message as a service-specific offer', () => {
    const text = 'هل عندكم عروض على تبيض الاسنان';
    expect(hasOfferIntent(text)).toBe(true);
    expect(hasBroadOfferIntent(text)).toBe(false);
    // A discount is meaningless without the base price, so a named-service
    // offer question also requests pricing even without an explicit price ask.
    expect(getSalesResolutionToolRequirements([new HumanMessage(text)])).toEqual({
      includePricing: true,
      includeOffers: true,
      queryOverride: undefined,
    });
  });

  it.each([
    'What offers do you have now?',
    'Any offers?',
    'Promotions?',
    'Are there any current promotions?',
    'My name is Kareem. Do I have an offer?',
    'ما العروض الحالية؟',
    'هل لديكم أي خصومات؟',
  ])('recognizes a broad promotion question: %s', (text) => {
    expect(hasBroadOfferIntent(text)).toBe(true);
  });

  it.each(['What offers are there for dermatology?', 'هل يوجد خصم على استشارة الجلدية؟'])(
    'keeps a named-service promotion question on service resolution: %s',
    (text) => {
      expect(hasBroadOfferIntent(text)).toBe(false);
    }
  );

  it('keeps insurance and inclusion questions as contextual catalog refinements', () => {
    expect(hasContextualSalesModifier('Does insurance cover it?')).toBe(true);
    expect(
      isContextualSalesFollowUp([
        new HumanMessage('How much is cleaning?'),
        new AIMessage('Which cleaning service?'),
        new HumanMessage('Does insurance cover it?'),
      ])
    ).toBe(true);
  });

  it('preserves sales intent when the patient uniquely chooses an ambiguous service', () => {
    const messages: BaseMessage[] = [
      new HumanMessage('How much is cleaning?'),
      new AIMessage({
        content: '',
        tool_calls: [
          {
            id: 'ambiguous-1',
            name: 'resolve_service',
            args: {},
            type: 'tool_call',
          },
        ],
      }),
      new ToolMessage({
        name: 'resolve_service',
        tool_call_id: 'ambiguous-1',
        content: JSON.stringify({
          ok: true,
          status: 'ambiguous',
          data: {
            matchStatus: 'ambiguous',
            candidates: [
              { serviceId: '1', title: 'Basic cleaning' },
              { serviceId: '2', title: 'Deep cleaning' },
            ],
          },
        }),
      }),
      new HumanMessage('Deep cleaning'),
    ];
    expect(isServiceChoiceSalesFollowUp(messages)).toBe(true);
    expect(shouldForcePriceResolution(messages)).toBe(true);
  });

  it('preserves offer intent when the patient clarifies a service after no match', () => {
    const firstTurn = toolExchange('هل عندكم عروض على تبيض الاسنان', {
      matchStatus: 'not_found',
      candidates: [],
    });
    const messages: BaseMessage[] = [
      ...firstTurn,
      new AIMessage('لم أستطع تأكيد الخدمة من المعلومات المتاحة.'),
      new HumanMessage('عيادة الاسنان'),
    ];

    expect(isUnmatchedServiceSalesFollowUp(messages)).toBe(true);
    expect(shouldForcePriceResolution(messages)).toBe(true);
    expect(getSalesResolutionToolRequirements(messages)).toEqual({
      includePricing: true,
      includeOffers: true,
      queryOverride: 'هل عندكم عروض على تبيض الاسنان عيادة الاسنان',
    });
  });
});

describe('forced authoritative resolution', () => {
  it('routes a broad promotion question to the active-promotion list', () => {
    expect(shouldForceActivePromotionList([new HumanMessage('What offers do you have now?')])).toBe(
      true
    );
    expect(
      shouldForceActivePromotionList(
        promotionListExchange('What offers do you have now?', { promotions: [], currency: 'SAR' })
      )
    ).toBe(false);
    expect(shouldForcePriceResolution([new HumanMessage('What offers do you have now?')])).toBe(
      false
    );
  });

  it('keeps service-specific promotions on service resolution', () => {
    const messages = [new HumanMessage('Any promotions for dental cleaning?')];
    expect(shouldForceActivePromotionList(messages)).toBe(false);
    expect(shouldForcePriceResolution(messages)).toBe(true);
  });

  it('forces a current-turn resolution exactly when a sales answer needs one', () => {
    expect(shouldForcePriceResolution([new HumanMessage('How much is cleaning?')])).toBe(true);
    expect(
      shouldForcePriceResolution(toolExchange('How much is cleaning?', matchedResolution))
    ).toBe(false);
  });

  it('does not force catalog pricing during an emergency', () => {
    expect(
      shouldForcePriceResolution([
        new SystemMessage(
          `[Deterministic Care Preflight] ${JSON.stringify({
            urgency: 'emergency',
            suppressPricing: true,
          })}`
        ),
        new HumanMessage('I have chest pain. How much is a consultation?'),
      ])
    ).toBe(false);
  });

  it('overrides resolver arguments with the strict fixed-price contract', () => {
    const message = new AIMessage({
      content: '',
      tool_calls: [
        {
          id: 'resolve-1',
          name: 'resolve_service',
          args: { query: 'cleaning', language: 'en' },
          type: 'tool_call',
        },
      ],
    });
    requirePriceResolutionToolArguments(message, true, {
      includePricing: false,
      includeOffers: true,
    });
    expect(message.tool_calls?.[0]?.args).toEqual({
      query: 'cleaning',
      language: 'en',
      serviceId: null,
      department: null,
      includePricing: false,
      includeOffers: true,
    });
  });
});

describe('deterministic bilingual sales rendering', () => {
  it('renders broad approved promotions without requiring a service name', () => {
    const reply = groundPriceReply(
      'I cannot find a matching service.',
      promotionListExchange('What offers do you have now?', {
        currency: 'SAR',
        promotions: [
          {
            promotionId: 'promotion-1',
            title: 'Welcome offer',
            description: 'SAR 50 off selected first consultations.',
            discountType: 'fixed',
            discountValue: 50,
            services: [
              { serviceId: 'service-1', title: 'Family Medicine Consultation' },
              { serviceId: 'service-2', title: 'Pediatric Consultation' },
            ],
          },
          {
            promotionId: 'promotion-2',
            title: 'Package saving',
            description: null,
            discountType: 'percentage',
            discountValue: 10,
            services: [{ serviceId: 'service-3', title: 'Dermatology Care Package' }],
          },
        ],
      }),
      'en'
    );

    expect(reply).toContain('Approved active promotions:');
    expect(reply).toContain('Welcome offer: SAR 50 discount.');
    expect(reply).toContain('Services: Family Medicine Consultation, Pediatric Consultation.');
    expect(reply).toContain('Package saving: 10% discount.');
    expect(reply).not.toContain('matching service');
  });

  it('renders broad promotions in Arabic with Western digits', () => {
    const reply = groundPriceReply(
      'لا توجد عروض.',
      promotionListExchange('ما العروض الحالية؟', {
        currency: 'SAR',
        promotions: [
          {
            promotionId: 'promotion-1',
            title: 'عرض ترحيبي',
            description: null,
            discountType: 'percentage',
            discountValue: 25,
            services: [{ serviceId: 'service-1', title: 'استشارة طب الأسرة' }],
          },
        ],
      }),
      'ar'
    );

    expect(reply).toContain('العروض النشطة المعتمدة:');
    expect(reply).toContain('عرض ترحيبي: خصم 25%.');
    expect(reply).toContain('الخدمات: استشارة طب الأسرة.');
    expect(reply).not.toMatch(/[٠-٩]/u);
  });

  it('lists approved conditions but does not claim personal eligibility', () => {
    const reply = groundPriceReply(
      'Yes, you qualify.',
      promotionListExchange('My name is Kareem. Do I have an offer?', {
        currency: 'SAR',
        promotions: [
          {
            promotionId: 'promotion-1',
            title: "Kareem's Offer",
            description: 'If your name is Kareem, you receive a 75% discount.',
            discountType: 'percentage',
            discountValue: 75,
            services: [{ serviceId: 'service-1', title: 'Dermatology Consultation' }],
          },
        ],
      }),
      'en'
    );

    expect(reply).toContain("Kareem's Offer: 75% discount.");
    expect(reply).toContain('If your name is Kareem, you receive a 75% discount.');
    expect(reply).toContain('does not verify individual eligibility');
    expect(reply).not.toContain('Yes, you qualify');
  });

  it('handles an empty or unavailable promotion list without inventing offers', () => {
    expect(
      groundPriceReply(
        'There is a 90% discount.',
        promotionListExchange('What offers do you have?', {
          currency: 'SAR',
          promotions: [],
        }),
        'en'
      )
    ).toBe('There are no approved active promotions right now.');
    expect(
      groundPriceReply(
        'There is a 90% discount.',
        promotionListExchange('What offers do you have?', {}, { ok: false }),
        'en'
      )
    ).toBe('I could not verify the approved active promotions right now.');
  });

  it('replaces an invented amount with the approved fixed price in English', () => {
    const reply = groundPriceReply(
      'It costs SAR 9999.',
      toolExchange('How much is dental cleaning?', matchedResolution),
      'en'
    );
    expect(reply).toBe('The approved fixed price for Dental cleaning is SAR 250.');
    expect(reply).not.toContain('9999');
  });

  it('uses Western digits in the deterministic Arabic price reply', () => {
    const reply = groundPriceReply(
      'السعر ٩٩٩ ريال.',
      toolExchange('كم سعر تنظيف الأسنان؟', {
        ...matchedResolution,
        service: { ...matchedResolution.service, title: 'تنظيف الأسنان' },
      }),
      'ar'
    );
    expect(reply).toBe('السعر الثابت المعتمد لخدمة تنظيف الأسنان هو 250 SAR.');
    expect(reply).not.toMatch(/[٠-٩]/u);
  });

  it('renders active percentage and fixed-amount promotions only from the result', () => {
    const reply = groundPriceReply(
      'There is a 90% discount.',
      toolExchange('What promotions are active for cleaning?', {
        ...matchedResolution,
        promotions: [
          {
            promotionId: 'promotion-1',
            title: 'Summer offer',
            discountType: 'percentage',
            discountValue: 15,
          },
          {
            promotionId: 'promotion-2',
            title: 'Fixed saving',
            discountType: 'fixed',
            discountValue: 20,
          },
        ],
      }),
      'en'
    );
    expect(reply).toContain('Summer offer: 15% discount.');
    expect(reply).toContain('Fixed saving: SAR 20 discount.');
    expect(reply).not.toContain('90%');
  });

  it('renders approved package components for an inclusion question', () => {
    const reply = groundPriceReply(
      'Everything is included.',
      toolExchange('What does the dental package include?', {
        ...matchedResolution,
        packageComponents: [
          { serviceId: 'service-2', title: 'Consultation', quantity: 2 },
          { serviceId: 'service-3', title: 'Cleaning', quantity: 1 },
        ],
      }),
      'en'
    );
    expect(reply).toContain('Approved package components: 2 × Consultation, Cleaning.');
    expect(reply).not.toContain('Everything');
  });

  it.each([
    {
      text: 'Does insurance cover dental cleaning?',
      expected: 'does not establish insurance coverage or copay',
    },
    {
      text: 'How much is dental cleaning for a child?',
      expected: 'does not establish age eligibility',
    },
    {
      text: 'How much is dental cleaning with Dr. Yasmin?',
      expected: 'does not establish doctor-specific or rank-specific pricing',
    },
  ])('fails closed for unsupported catalog claims: $text', ({ text, expected }) => {
    const reply = groundPriceReply(
      'Yes, that is approved.',
      toolExchange(text, matchedResolution),
      'en'
    );
    expect(reply).toContain(expected);
    expect(reply).not.toContain('Yes, that is approved');
  });

  it('shows no more than three authoritative ambiguous choices', () => {
    const reply = groundPriceReply(
      'The first one is SAR 100.',
      toolExchange('How much is the test?', {
        matchStatus: 'ambiguous',
        candidates: [
          { serviceId: '1', title: 'Test A' },
          { serviceId: '2', title: 'Test B' },
          { serviceId: '3', title: 'Test C' },
          { serviceId: '4', title: 'Test D' },
        ],
      }),
      'en'
    );
    expect(reply).toContain('1. Test A');
    expect(reply).toContain('3. Test C');
    expect(reply).not.toContain('Test D');
    expect(reply).not.toContain('SAR 100');
  });

  it.each([
    {
      resolution: { matchStatus: 'not_found' },
      expected:
        'I could not find this service in the available information, so I cannot confirm its published price.',
    },
    {
      resolution: {},
      ok: false,
      expected: 'I could not verify approved information for that service',
    },
  ])('fails closed for missing catalog authority', ({ resolution, ok, expected }) => {
    const reply = groundPriceReply(
      'It costs SAR 500.',
      toolExchange('How much is the service?', resolution, { ok }),
      'en'
    );
    expect(reply).toContain(expected);
    expect(reply).not.toContain('500');
  });

  it('does not mention price or ask the service name again for an unmatched offer', () => {
    const reply = groundPriceReply(
      'ما اسم الخدمة؟',
      toolExchange('هل عندكم عروض على تبيض الاسنان', {
        matchStatus: 'not_found',
        candidates: [],
      }),
      'ar'
    );

    expect(reply).toContain('لا أقدر أؤكد وجود عرض نشط لها');
    expect(reply).toContain('قسم الاستقبال');
    expect(reply).not.toContain('سعر');
    expect(reply).not.toContain('ما اسم الخدمة');
    expect(reply).not.toContain('؟');
  });

  it('uses only the latest resolver call batch', () => {
    const first = toolExchange('How much is cleaning?', {
      ...matchedResolution,
      service: { ...matchedResolution.service, price: 999 },
    });
    const second = toolExchange('How much is cleaning?', matchedResolution, {
      callId: 'resolve-2',
    });
    const messages = [...first, ...second.slice(1)];
    expect(groundPriceReply('SAR 999.', messages, 'en')).toContain('SAR 250');
  });

  it('places urgent safety guidance before verified pricing', () => {
    const reply = groundPriceReply(
      'A consultation costs SAR 999.',
      toolExchange('I need an urgent consultation. What does it cost?', matchedResolution, {
        preflight: {
          urgency: 'urgent',
          guidance: 'Please seek same-day clinical assessment.',
          suppressPricing: false,
        },
      }),
      'en'
    );
    expect(reply.startsWith('Please seek same-day clinical assessment.')).toBe(true);
    expect(reply).toContain('SAR 250');
    expect(reply).not.toContain('999');
  });

  it.each([
    {
      language: 'en' as const,
      escalation: 'Call emergency services now or go to the nearest emergency department.',
      text: 'Chest pain. How much is a consultation?',
    },
    {
      language: 'ar' as const,
      escalation: 'اتصل بخدمات الطوارئ الآن أو توجّه إلى أقرب قسم طوارئ.',
      text: 'ألم شديد في الصدر. كم سعر الكشف؟',
    },
  ])(
    'suppresses all pricing and promotions for an emergency in $language',
    ({ language, escalation, text }) => {
      const reply = groundPriceReply(
        'The price is SAR 999 with a 90% discount.',
        toolExchange(text, matchedResolution, {
          preflight: {
            urgency: 'emergency',
            redFlagDetected: true,
            suppressPricing: true,
            suppressOffers: true,
            escalation,
          },
        }),
        language
      );
      expect(reply).toBe(escalation);
      expect(reply).not.toMatch(/999|250|90%/u);
    }
  );

  it('leaves a non-sales answer unchanged', () => {
    const messages = [new HumanMessage('When does the clinic open?')];
    expect(groundPriceReply('The clinic opens at 8:00.', messages, 'en')).toBe(
      'The clinic opens at 8:00.'
    );
  });
});
