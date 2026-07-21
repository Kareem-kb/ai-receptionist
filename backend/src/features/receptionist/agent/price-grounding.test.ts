import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import {
  groundPriceReply,
  hasContextualSalesModifier,
  hasOfferIntent,
  hasPriceIntent,
  isContextualSalesFollowUp,
  isServiceChoiceOfferFollowUp,
  isServiceChoicePriceFollowUp,
  isServiceChoiceSalesFollowUp,
  requirePriceResolutionToolArguments,
  shouldForcePriceResolution,
} from './price-grounding.js';

const resolutionMessages = (
  patient: string,
  resolution: Record<string, unknown> | string,
  draft = 'Draft reply'
): BaseMessage[] => [
  new HumanMessage(patient),
  new AIMessage({
    content: '',
    tool_calls: [
      { id: 'price-call', name: 'resolve_service', args: { query: patient, includePricing: true } },
    ],
  }),
  new ToolMessage({
    content: typeof resolution === 'string' ? resolution : JSON.stringify(resolution),
    name: 'resolve_service',
    tool_call_id: 'price-call',
  }),
  new AIMessage(draft),
];

describe('deterministic price routing', () => {
  it('does not confuse offering clinical services with promotional offers', () => {
    expect(hasOfferIntent('Hi, what services do you offer?')).toBe(false);
    expect(hasOfferIntent('What special offers or discounts are available?')).toBe(true);
  });

  it.each([
    'How much is a specialist consultation?',
    'What is the cleaning price?',
    'Does the service cost 200 SAR?',
    'What do I pay for the consultation?',
    'How much would cleaning be?',
    'How much will the consultation be?',
    'How much is a blood pressure check?',
    'How much is the glucose test?',
    'How much is cleaning, and how much time does it take?',
    'How much is an extra appointment?',
    'Is cleaning covered by insurance?',
    'Is cleaning covered by my insurance?',
    'Will my insurance cover cleaning?',
    'Is it covered under insurance?',
    'What does cleaning include?',
    'Are X-rays extra?',
    'Does this require separate consumables?',
    'كم سعر تنظيف الأسنان؟',
    'بكم كشف الاستشاري؟',
    'ما تكلفة الاستشارة؟',
    'كم أدفع مقابل الاستشارة؟',
    'هل يغطي التأمين تنظيف الأسنان؟',
    'هل التنظيف مغطى بالتأمين؟',
    'هل التنظيف مشمول في التأمين؟',
    'هل الأشعة مشمولة؟',
    'هل الأشعة شاملة؟',
    'كم سعرها؟',
    'كم سعره؟',
    'كم تكلفتها؟',
    'كم التنظيف؟',
    'التنظيف كم؟',
    'كم كشف الدكتور؟',
  ])('recognizes explicit English and Arabic price intent: %s', (message) => {
    expect(hasPriceIntent(message)).toBe(true);
  });

  it('does not classify ordinary booking quantities or times as prices', () => {
    expect(hasPriceIntent('Can I book two appointments at 9?')).toBe(false);
    expect(hasPriceIntent('How much time does cleaning take?')).toBe(false);
    expect(hasPriceIntent('How much is my blood pressure?')).toBe(false);
    expect(hasPriceIntent('أبغى أحجز موعدين الساعة ٩')).toBe(false);
    expect(hasPriceIntent('I have insurance, can I book tomorrow?')).toBe(false);
    expect(hasPriceIntent('Book an additional appointment.')).toBe(false);
    expect(hasPriceIntent('Please include my phone number.')).toBe(false);
    expect(hasPriceIntent('لدي تأمين وأريد حجز موعد غداً')).toBe(false);
    expect(hasPriceIntent('أريد حجز موعد إضافي')).toBe(false);
    expect(hasPriceIntent('Is an extra appointment available?')).toBe(false);
    expect(hasPriceIntent('Are extra appointments available?')).toBe(false);
    expect(hasPriceIntent('هل يمكنني حجز موعد إضافي؟')).toBe(false);
  });

  it.each([
    'How much experience does Dr Yasmin have?',
    'How much insulin should I take?',
    'How much water should a child drink?',
    'How much time does the doctor need?',
    'How much medication is safe?',
    'How much is my insulin?',
    'How much does the doctor experience?',
    'What amount of insulin should I use?',
  ])('does not treat a non-price how-much or dosage question as pricing: %s', (message) => {
    expect(hasPriceIntent(message)).toBe(false);
  });

  it.each([
    'How much is a consultation?',
    'How much would dental cleaning be?',
    'How much for a CBC test?',
    'How much to book a specialist consultation?',
  ])('preserves service-price how-much phrasing: %s', (message) => {
    expect(hasPriceIntent(message)).toBe(true);
  });

  it('forces resolution once for a price turn and stops after resolve_service returns', () => {
    const patient = new HumanMessage('How much is cleaning?');
    expect(shouldForcePriceResolution([patient])).toBe(true);
    expect(
      shouldForcePriceResolution(
        resolutionMessages(patient.content as string, {
          ok: true,
          matchStatus: 'not_found',
        })
      )
    ).toBe(false);
  });

  it('does not force pricing when deterministic care preflight suppresses it', () => {
    const messages: BaseMessage[] = [
      new SystemMessage(
        '[Deterministic Care Preflight] {"safetyLevel":"emergency","suppressPricing":true,"escalation":"Call 997 now or go to the nearest emergency department.","approvedGuidance":[]}'
      ),
      new HumanMessage('I have severe chest pain; how much is a consultation?'),
    ];

    expect(shouldForcePriceResolution(messages)).toBe(false);
  });

  it.each([
    'Dr Yasmin?',
    'consultant?',
    'for a child?',
    'Does insurance cover it?',
    'Is it covered under insurance?',
    'What does it include?',
    'د. ياسمين؟',
    'استشاري؟',
    'هل يغطيه التأمين؟',
    'ماذا يشمل؟',
  ])('forces a fresh catalog resolution for a contextual pricing refinement: %s', (followUp) => {
    const messages: BaseMessage[] = [
      new HumanMessage('How much is a consultation?'),
      new AIMessage('The currently approved consultation price is SAR 200.'),
      new HumanMessage(followUp),
    ];

    expect(isContextualSalesFollowUp(messages)).toBe(true);
    expect(shouldForcePriceResolution(messages)).toBe(true);
  });

  it('does not treat a doctor name as a price refinement without a preceding sales turn', () => {
    const messages: BaseMessage[] = [
      new HumanMessage('Which doctors work today?'),
      new AIMessage('Several doctors are available.'),
      new HumanMessage('Dr Yasmin?'),
    ];

    expect(isContextualSalesFollowUp(messages)).toBe(false);
    expect(shouldForcePriceResolution(messages)).toBe(false);
  });

  it.each(['card?', 'بطاقة؟'])(
    'does not silently classify an ambiguous card reply as self-pay: %s',
    (followUp) => {
      expect(hasContextualSalesModifier(followUp)).toBe(false);
    }
  );

  it('forces a fresh priced resolution when the patient uniquely selects an ambiguous service', () => {
    const messages: BaseMessage[] = [
      ...resolutionMessages(
        'How much is cleaning?',
        {
          ok: true,
          matchStatus: 'ambiguous',
          candidates: [{ name: 'Regular cleaning' }, { name: 'Deep cleaning' }],
        },
        'Which cleaning service do you mean?'
      ),
      new HumanMessage('deep cleaning'),
    ];

    expect(isServiceChoiceSalesFollowUp(messages)).toBe(true);
    expect(shouldForcePriceResolution(messages)).toBe(true);
  });

  it('does not force an ambiguous or unrelated reply as a service selection', () => {
    const prior = resolutionMessages(
      'How much is cleaning?',
      {
        ok: true,
        matchStatus: 'ambiguous',
        candidates: [{ name: 'Regular cleaning' }, { name: 'Deep cleaning' }],
      },
      'Which cleaning service do you mean?'
    );

    expect(isServiceChoiceSalesFollowUp([...prior, new HumanMessage('cleaning')])).toBe(false);
    expect(isServiceChoiceSalesFollowUp([...prior, new HumanMessage('thanks')])).toBe(false);
    expect(
      isServiceChoiceSalesFollowUp([
        new HumanMessage('Which cleaning services are available?'),
        ...prior.slice(1),
        new HumanMessage('deep cleaning'),
      ])
    ).toBe(false);
  });

  it('overrides model arguments so every forced resolver call requests approved pricing', () => {
    const message = new AIMessage({
      content: '',
      tool_calls: [
        {
          id: 'selected-service',
          name: 'resolve_service',
          args: { query: 'deep cleaning', includePricing: false },
        },
        { id: 'other', name: 'find_qualified_doctors', args: { patientNeed: 'cleaning' } },
      ],
    });

    requirePriceResolutionToolArguments(message, true);

    expect(message.tool_calls?.[0]?.args).toEqual({
      query: 'deep cleaning',
      includePricing: true,
    });
    expect(message.tool_calls?.[1]?.args).toEqual({ patientNeed: 'cleaning' });
  });

  it('preserves offer-only intent and tool arguments after a service clarification', () => {
    const prior = resolutionMessages(
      'Are there offers for cleaning?',
      {
        ok: true,
        matchStatus: 'ambiguous',
        candidates: [{ name: 'Regular cleaning' }, { name: 'Deep cleaning' }],
      },
      'Which cleaning service do you mean?'
    );
    const choiceMessages = [...prior, new HumanMessage('deep cleaning')];
    const call = new AIMessage({
      content: '',
      tool_calls: [
        {
          id: 'offer-choice',
          name: 'resolve_service',
          args: { query: 'deep cleaning', includePricing: false, includeOffers: false },
        },
      ],
    });

    expect(isServiceChoiceSalesFollowUp(choiceMessages)).toBe(true);
    expect(isServiceChoiceOfferFollowUp(choiceMessages)).toBe(true);
    expect(isServiceChoicePriceFollowUp(choiceMessages)).toBe(false);
    requirePriceResolutionToolArguments(call, true, true);
    expect(call.tool_calls?.[0]?.args).toEqual({
      query: 'deep cleaning',
      includePricing: true,
      includeOffers: true,
    });

    const completed: BaseMessage[] = [
      ...choiceMessages,
      call,
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Deep cleaning' },
          price: { priceType: 'fixed', amountMin: 400, amountMax: 400, currency: 'SAR' },
          offer: {
            name: 'Deep cleaning cash offer',
            description: 'For eligible cash patients.',
            discountType: 'percentage',
            discountValue: 20,
          },
        }),
        name: 'resolve_service',
        tool_call_id: 'offer-choice',
      }),
      new AIMessage('The offer is 90% off and the price is SAR 1.'),
    ];
    const reply = groundPriceReply('The offer is 90% off and the price is SAR 1.', completed, 'en');
    expect(reply).toContain('Deep cleaning cash offer — 20% discount');
    expect(reply).not.toMatch(/90%|SAR 400|SAR 1/);
  });

  it('renders both approved price and offer after a combined clarification', () => {
    const prior = resolutionMessages(
      'What is the price and offer for cleaning?',
      {
        ok: true,
        matchStatus: 'ambiguous',
        candidates: [{ name: 'Regular cleaning' }, { name: 'Deep cleaning' }],
      },
      'Which cleaning service do you mean?'
    );
    const choice = new HumanMessage('deep cleaning');
    const call = new AIMessage({
      content: '',
      tool_calls: [
        {
          id: 'combined-choice',
          name: 'resolve_service',
          args: { query: 'deep cleaning', includePricing: true, includeOffers: true },
        },
      ],
    });
    const messages: BaseMessage[] = [
      ...prior,
      choice,
      call,
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Deep cleaning' },
          price: { priceType: 'fixed', amountMin: 400, amountMax: 400, currency: 'SAR' },
          offer: {
            name: 'Deep cleaning cash offer',
            description: 'For eligible cash patients.',
            discountType: 'percentage',
            discountValue: 20,
          },
        }),
        name: 'resolve_service',
        tool_call_id: 'combined-choice',
      }),
      new AIMessage('Draft'),
    ];

    expect(isServiceChoicePriceFollowUp([...prior, choice])).toBe(true);
    expect(isServiceChoiceOfferFollowUp([...prior, choice])).toBe(true);
    const reply = groundPriceReply('Draft', messages, 'en');
    expect(reply).toContain('Deep cleaning is SAR 400');
    expect(reply).toContain('Deep cleaning cash offer — 20% discount');
  });
});

describe('fail-closed price replies', () => {
  it.each([
    ['not_found', "I couldn't find that service"],
    ['inactive', 'not currently confirmed'],
    ['price_not_listed', 'no approved price'],
    ['quote_required', 'requires an individual quote'],
    ['age_ineligible', 'cannot quote a price'],
    ['doctor_not_found', "couldn't find the specified doctor"],
    ['price_ambiguous', 'equally specific approved price'],
  ])('removes invented amounts when the status is %s', (matchStatus, expected) => {
    const messages = resolutionMessages(
      'How much is this service?',
      { ok: true, matchStatus },
      'It costs SAR 999.'
    );
    const reply = groundPriceReply('It costs SAR 999.', messages, 'en');
    expect(reply).toContain(expected);
    expect(reply).not.toMatch(/999|SAR\s*999/);
  });

  it('asks the patient to choose an ambiguous service without quoting a price', () => {
    const messages = resolutionMessages(
      'What is the price of the scan?',
      {
        ok: true,
        matchStatus: 'ambiguous',
        candidates: [{ name: 'Dental scan' }, { name: 'Bone scan' }],
      },
      'Dental scan is SAR 300.'
    );
    const reply = groundPriceReply('Dental scan is SAR 300.', messages, 'en');
    expect(reply).toContain('Dental scan, Bone scan');
    expect(reply).not.toContain('300');
  });

  it('asks the patient to choose an ambiguous doctor without quoting a price', () => {
    const messages = resolutionMessages(
      'What is the consultation price with Yasmin?',
      {
        ok: true,
        matchStatus: 'doctor_ambiguous',
        doctorCandidates: [{ name: 'Dr. Yasmin Tariq' }, { name: 'Dr. Yasmin Ali' }],
      },
      'The consultation is SAR 300.'
    );
    const reply = groundPriceReply('The consultation is SAR 300.', messages, 'en');
    expect(reply).toContain('Dr. Yasmin Tariq, Dr. Yasmin Ali');
    expect(reply).not.toContain('300');
  });

  it('fails closed when the resolver output is missing or invalid', () => {
    const messages = resolutionMessages('كم سعر التنظيف؟', 'not-json', 'السعر ٩٩٩ ريال.');
    const reply = groundPriceReply('السعر ٩٩٩ ريال.', messages, 'ar');
    expect(reply).toContain('لا يوجد سعر معتمد');
    expect(reply).not.toContain('٩٩٩');
  });

  it('renders even a correct amount deterministically from the database payload', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Specialist consultation' },
      price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
    };
    const draft = 'The approved price is SAR 200.';
    const messages = resolutionMessages(
      'How much is a specialist consultation?',
      resolution,
      draft
    );
    expect(groundPriceReply(draft, messages, 'en')).toBe(
      'The currently approved price for Specialist consultation is SAR 200.'
    );
  });

  it('replaces an unsupported amount with the approved database amount', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Specialist consultation' },
      price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
    };
    const messages = resolutionMessages(
      'How much is a specialist consultation?',
      resolution,
      'It costs SAR 250.'
    );
    const reply = groundPriceReply('It costs SAR 250.', messages, 'en');
    expect(reply).toBe('The currently approved price for Specialist consultation is SAR 200.');
  });

  it.each([
    [
      'en',
      'How much is laser treatment?',
      'Laser treatment',
      'The currently approved price for Laser treatment starts at SAR 500.',
    ],
    [
      'ar',
      'كم سعر العلاج بالليزر؟',
      'العلاج بالليزر',
      'يبدأ السعر المعتمد حالياً لخدمة العلاج بالليزر من 500 ر.س.',
    ],
  ] as const)(
    'renders a grammatical %s starting-at sentence',
    (language, patient, serviceName, expected) => {
      const resolution = {
        ok: true,
        matchStatus: 'priced',
        service: { name: serviceName },
        price: {
          priceType: 'starting_at',
          amountMin: 500,
          amountMax: null,
          currency: 'SAR',
        },
      };
      const messages = resolutionMessages(patient, resolution, 'It starts from SAR 99.');

      expect(groundPriceReply('It starts from SAR 99.', messages, language)).toBe(expected);
    }
  );

  it('grounds every resolved service when one turn asks for multiple prices', () => {
    const patient = 'How much are dental cleaning and a specialist consultation?';
    const messages: BaseMessage[] = [
      new HumanMessage(patient),
      new AIMessage({
        content: '',
        tool_calls: [
          { id: 'cleaning-price', name: 'resolve_service', args: { query: 'dental cleaning' } },
          {
            id: 'consultation-price',
            name: 'resolve_service',
            args: { query: 'specialist consultation' },
          },
        ],
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Dental cleaning' },
          price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
        }),
        name: 'resolve_service',
        tool_call_id: 'cleaning-price',
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Specialist consultation' },
          price: { priceType: 'fixed', amountMin: 300, amountMax: 300, currency: 'SAR' },
        }),
        name: 'resolve_service',
        tool_call_id: 'consultation-price',
      }),
      new AIMessage('Both services cost SAR 999.'),
    ];

    const reply = groundPriceReply('Both services cost SAR 999.', messages, 'en');
    expect(reply).toContain('Dental cleaning is SAR 200');
    expect(reply).toContain('Specialist consultation is SAR 300');
    expect(reply).not.toContain('999');
  });

  it('uses only the latest resolver retry batch while preserving its parallel results', () => {
    const patient = 'How much are dental cleaning and a specialist consultation?';
    const messages: BaseMessage[] = [
      new HumanMessage(patient),
      new AIMessage({
        content: '',
        tool_calls: [
          { id: 'stale-cleaning-price', name: 'resolve_service', args: { query: 'cleaning' } },
        ],
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Dental cleaning' },
          price: { priceType: 'fixed', amountMin: 100, amountMax: 100, currency: 'SAR' },
        }),
        name: 'resolve_service',
        tool_call_id: 'stale-cleaning-price',
      }),
      new AIMessage({
        content: '',
        tool_calls: [
          { id: 'latest-cleaning-price', name: 'resolve_service', args: { query: 'cleaning' } },
          {
            id: 'latest-consultation-price',
            name: 'resolve_service',
            args: { query: 'specialist consultation' },
          },
        ],
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Dental cleaning' },
          price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
        }),
        name: 'resolve_service',
        tool_call_id: 'latest-cleaning-price',
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Specialist consultation' },
          price: { priceType: 'fixed', amountMin: 300, amountMax: 300, currency: 'SAR' },
        }),
        name: 'resolve_service',
        tool_call_id: 'latest-consultation-price',
      }),
      new AIMessage('Both services cost SAR 999.'),
    ];

    const reply = groundPriceReply('Both services cost SAR 999.', messages, 'en');
    expect(reply).toContain('Dental cleaning is SAR 200');
    expect(reply).toContain('Specialist consultation is SAR 300');
    expect(reply).not.toContain('SAR 100');
    expect(reply).not.toContain('999');
  });

  it('does not mistake a thousands separator for a supported decimal amount', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Consultation' },
      price: { priceType: 'fixed', amountMin: 120, amountMax: 120, currency: 'SAR' },
    };
    const messages = resolutionMessages(
      'What is the consultation price?',
      resolution,
      'It costs SAR 1,200.'
    );
    const reply = groundPriceReply('It costs SAR 1,200.', messages, 'en');
    expect(reply).toBe('The currently approved price for Consultation is SAR 120.');
  });

  it('renders approved Arabic price options when the draft is ungrounded', () => {
    const resolution = {
      ok: true,
      matchStatus: 'price_options',
      priceOptions: [
        {
          variantName: 'أخصائي',
          priceType: 'fixed',
          amountMin: 200,
          amountMax: 200,
          currency: 'SAR',
        },
        {
          variantName: 'استشاري',
          priceType: 'fixed',
          amountMin: 300,
          amountMax: 300,
          currency: 'SAR',
        },
      ],
    };
    const messages = resolutionMessages('كم سعر الكشف؟', resolution, 'السعر ٩٩٩ ريال.');
    const reply = groundPriceReply('السعر ٩٩٩ ريال.', messages, 'ar');
    expect(reply).toContain('أخصائي: 200 ر.س');
    expect(reply).toContain('استشاري: 300 ر.س');
    expect(reply).not.toContain('٩٩٩');
  });

  it('keeps each option paired with its database amount when the draft swaps them', () => {
    const resolution = {
      ok: true,
      matchStatus: 'price_options',
      priceOptions: [
        {
          variantName: 'Specialist',
          priceType: 'fixed',
          amountMin: 200,
          amountMax: 200,
          currency: 'SAR',
        },
        {
          variantName: 'Consultant',
          priceType: 'fixed',
          amountMin: 300,
          amountMax: 300,
          currency: 'SAR',
        },
      ],
    };
    const messages = resolutionMessages(
      'What are the consultation prices?',
      resolution,
      'Specialist: SAR 300; Consultant: SAR 200.'
    );

    expect(groundPriceReply('Specialist: SAR 300; Consultant: SAR 200.', messages, 'en')).toBe(
      'The currently approved price options are Specialist: SAR 200; Consultant: SAR 300. Which option do you mean?'
    );
  });

  it('does not preserve an invented surcharge for an included service', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Follow-up' },
      price: { priceType: 'included', amountMin: null, amountMax: null, currency: 'SAR' },
    };
    const messages = resolutionMessages(
      'Is the follow-up included in the price?',
      resolution,
      'It is included, with an extra charge of 50.'
    );

    expect(groundPriceReply('It is included, with an extra charge of 50.', messages, 'en')).toBe(
      'Follow-up is included with no separate approved price.'
    );
  });

  it('describes an included service naturally in Arabic', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'المتابعة' },
      price: { priceType: 'included', amountMin: null, amountMax: null, currency: 'SAR' },
    };
    const messages = resolutionMessages('هل المتابعة مشمولة؟', resolution, 'سعرها صفر ريال.');

    expect(groundPriceReply('سعرها صفر ريال.', messages, 'ar')).toBe(
      'خدمة المتابعة مشمولة دون سعر منفصل معتمد.'
    );
  });

  it('answers insurance questions with the authoritative database note', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Dental cleaning' },
      price: {
        priceType: 'fixed',
        amountMin: 200,
        amountMax: 200,
        currency: 'SAR',
        insuranceNote: 'Coverage and copay depend on the patient policy.',
        inclusions: ['Cleaning'],
        exclusions: ['X-rays'],
      },
    };
    const messages = resolutionMessages(
      'Does my insurance cover dental cleaning?',
      resolution,
      'Yes, it is covered.'
    );

    const reply = groundPriceReply('Yes, it is covered.', messages, 'en');
    expect(reply).toContain('SAR 200');
    expect(reply).toContain('Insurance note: Coverage and copay depend on the patient policy.');
    expect(reply).not.toContain('Yes, it is covered');
  });

  it('keeps the insurance note when an exact amount requires a quote', () => {
    const resolution = {
      ok: true,
      matchStatus: 'quote_required',
      service: { name: 'CBC test' },
      price: {
        priceType: 'quote_required',
        amountMin: null,
        amountMax: null,
        currency: 'SAR',
        insuranceNote: 'Coverage and approval depend on the patient policy.',
      },
    };
    const messages = resolutionMessages(
      'Does insurance cover a CBC test?',
      resolution,
      'It costs SAR 50.'
    );

    const reply = groundPriceReply('It costs SAR 50.', messages, 'en');
    expect(reply).toContain('requires an individual quote');
    expect(reply).toContain('Insurance note: Coverage and approval depend on the patient policy.');
    expect(reply).not.toContain('SAR 50');
  });

  it('answers inclusion questions from the structured inclusion and exclusion fields', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Dental cleaning' },
      price: {
        priceType: 'fixed',
        amountMin: 200,
        amountMax: 200,
        currency: 'SAR',
        inclusions: ['Cleaning', 'Polishing'],
        exclusions: ['X-rays'],
      },
    };
    const messages = resolutionMessages(
      'What is included in the price, and are X-rays extra?',
      resolution,
      'Everything is included.'
    );

    const reply = groundPriceReply('Everything is included.', messages, 'en');
    expect(reply).toContain('Includes: Cleaning, Polishing');
    expect(reply).toContain('Not included: X-rays');
    expect(reply).not.toContain('Everything is included');
  });

  it('includes only the eligible dashboard offer when price and offer are requested together', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Dental cleaning' },
      price: {
        priceType: 'fixed',
        amountMin: 200,
        amountMax: 200,
        currency: 'SAR',
      },
      offer: {
        name: 'Cash cleaning offer',
        description: 'Available to eligible cash patients.',
        discountType: 'percentage',
        discountValue: 15,
      },
    };
    const messages = resolutionMessages(
      'What is the cleaning price, and is there an offer?',
      resolution,
      'It is SAR 99 with a 50% discount.'
    );

    const reply = groundPriceReply('It is SAR 99 with a 50% discount.', messages, 'en');
    expect(reply).toContain('SAR 200');
    expect(reply).toContain(
      'Eligible offer: Cash cleaning offer — 15% discount — Available to eligible cash patients'
    );
    expect(reply).not.toMatch(/SAR 99|50%/);
  });

  it('does not invent an offer when none is eligible for the supplied details', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Dental cleaning' },
      price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
      offer: null,
    };
    const messages = resolutionMessages(
      'What is the cleaning price and discount?',
      resolution,
      'The price is SAR 200 with a 10% discount.'
    );

    const reply = groundPriceReply('The price is SAR 200 with a 10% discount.', messages, 'en');
    expect(reply).toContain('SAR 200');
    expect(reply).toContain('could not verify an active eligible offer');
    expect(reply).not.toContain('10%');
  });

  it('asks cash versus insurance when offer eligibility needs payment type', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Dental cleaning' },
      price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
      offer: null,
      offerEligibility: { status: 'needs_input', missingFields: ['paymentType'] },
    };
    const messages = resolutionMessages(
      'Are there any offers for dental cleaning?',
      resolution,
      'Yes, everyone gets 50% off.'
    );

    const reply = groundPriceReply('Yes, everyone gets 50% off.', messages, 'en');
    expect(reply).toContain('will you pay cash/self-pay or use insurance?');
    expect(reply).not.toContain('?.');
    expect(reply).not.toContain('50%');
  });

  it('returns the eligible offer after cash is supplied as the contextual follow-up', () => {
    const messages: BaseMessage[] = [
      new HumanMessage('Are there any offers for dental cleaning?'),
      new AIMessage('Will you pay cash/self-pay or use insurance?'),
      new HumanMessage('cash?'),
      new AIMessage({
        content: '',
        tool_calls: [
          {
            id: 'cash-offer-follow-up',
            name: 'resolve_service',
            args: { query: 'dental cleaning', paymentType: 'cash', includeOffers: true },
          },
        ],
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Dental cleaning' },
          price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
          offer: {
            name: 'Cash cleaning offer',
            description: 'For cash patients.',
            discountType: 'percentage',
            discountValue: 15,
          },
          offerEligibility: { status: 'eligible', missingFields: [] },
        }),
        name: 'resolve_service',
        tool_call_id: 'cash-offer-follow-up',
      }),
      new AIMessage('The offer is 90%.'),
    ];

    const reply = groundPriceReply('The offer is 90%.', messages, 'en');
    expect(reply).toContain('Cash cleaning offer — 15% discount — For cash patients');
    expect(reply).not.toContain('90%');
    expect(reply).not.toContain('SAR 200');
  });

  it('renders broad active offers returned without a service match', () => {
    const resolution = {
      ok: true,
      matchStatus: 'offers',
      offers: [
        {
          name: 'Laboratory cash offer',
          description: 'For eligible cash patients.',
          discountType: 'percentage',
          discountValue: 15,
        },
        {
          name: 'Installments',
          description: 'For eligible treatments.',
          discountType: 'informational',
          discountValue: null,
        },
      ],
      offerEligibility: { status: 'eligible', missingFields: [] },
    };
    const messages = resolutionMessages('What offers are available?', resolution, '90% off.');

    const reply = groundPriceReply('90% off.', messages, 'en');
    expect(reply).toContain('Laboratory cash offer — 15% discount');
    expect(reply).toContain('Installments — For eligible treatments');
    expect(reply).not.toContain('90%');
  });

  it('lists catalog package components before any additional price inclusions', () => {
    const resolution = {
      ok: true,
      matchStatus: 'priced',
      service: { name: 'Child growth package' },
      packageComponents: [
        { name: 'Pediatric consultation', quantity: 2, notes: 'Scheduled visits' },
        { name: 'CBC test', quantity: 1, notes: '' },
      ],
      price: {
        priceType: 'fixed',
        amountMin: 800,
        amountMax: 800,
        currency: 'SAR',
        inclusions: ['Registration'],
      },
    };
    const messages = resolutionMessages(
      'How much is the child growth package and what does it include?',
      resolution,
      'It includes unlimited visits for SAR 99.'
    );

    const reply = groundPriceReply('It includes unlimited visits for SAR 99.', messages, 'en');
    expect(reply).toContain(
      'Package components: 2 × Pediatric consultation (Scheduled visits), CBC test'
    );
    expect(reply).toContain('Additional approved price inclusions: Registration');
    expect(reply.indexOf('Package components')).toBeLessThan(
      reply.indexOf('Additional approved price inclusions')
    );
    expect(reply).not.toContain('unlimited');
    expect(reply).not.toContain('SAR 99');
  });

  it('grounds a contextual doctor follow-up from the latest resolver result', () => {
    const messages: BaseMessage[] = [
      new HumanMessage('How much is a consultation?'),
      new AIMessage('The currently approved consultation price is SAR 200.'),
      new HumanMessage('Dr Yasmin?'),
      new AIMessage({
        content: '',
        tool_calls: [
          {
            id: 'doctor-follow-up',
            name: 'resolve_service',
            args: { query: 'consultation', doctorName: 'Yasmin', includePricing: true },
          },
        ],
      }),
      new ToolMessage({
        content: JSON.stringify({
          ok: true,
          matchStatus: 'priced',
          service: { name: 'Consultation with Dr. Yasmin' },
          price: { priceType: 'fixed', amountMin: 300, amountMax: 300, currency: 'SAR' },
        }),
        name: 'resolve_service',
        tool_call_id: 'doctor-follow-up',
      }),
      new AIMessage('It is still SAR 200.'),
    ];

    expect(groundPriceReply('It is still SAR 200.', messages, 'en')).toBe(
      'The currently approved price for Consultation with Dr. Yasmin is SAR 300.'
    );
  });

  it.each([
    ['Are there any offers for cleaning?', 'en'],
    ['هل توجد عروض لتنظيف الأسنان؟', 'ar'],
  ] as const)('forces deterministic resolution for an offer-only turn: %s', (patient, language) => {
    const human = new HumanMessage(patient);
    expect(shouldForcePriceResolution([human])).toBe(true);
    const messages = resolutionMessages(patient, {
      ok: true,
      matchStatus: 'priced',
      service: { name: language === 'ar' ? 'تنظيف الأسنان' : 'Dental cleaning' },
      price: { priceType: 'fixed', amountMin: 200, amountMax: 200, currency: 'SAR' },
      offer: {
        name: language === 'ar' ? 'خصم التنظيف النقدي' : 'Cash cleaning offer',
        description:
          language === 'ar'
            ? 'متاح للمرضى المؤهلين بالدفع النقدي.'
            : 'Available to eligible cash patients.',
        discountType: 'percentage',
        discountValue: 15,
      },
    });

    const reply = groundPriceReply('There is a 90% offer.', messages, language);
    expect(reply).toContain(language === 'ar' ? 'خصم 15%' : '15% discount');
    expect(reply).not.toMatch(/90%|SAR 200|200 ر\.س/);
  });

  it('does not alter non-price replies', () => {
    const messages: BaseMessage[] = [
      new HumanMessage('Can I book tomorrow?'),
      new AIMessage('Yes.'),
    ];
    expect(groundPriceReply('Yes.', messages, 'en')).toBe('Yes.');
  });

  it('keeps urgent care guidance ahead of pricing and removes any drafted amount', () => {
    const messages: BaseMessage[] = [
      new SystemMessage(
        '[Deterministic Care Preflight] {"safetyLevel":"emergency","suppressPricing":true,"escalation":"Call 997 now or go to the nearest emergency department.","approvedGuidance":[]}'
      ),
      new HumanMessage('I have severe chest pain; how much is a consultation?'),
      new AIMessage('Call 997 now. A consultation costs SAR 200.'),
    ];

    expect(groundPriceReply('Call 997 now. A consultation costs SAR 200.', messages, 'en')).toBe(
      'Call 997 now or go to the nearest emergency department.'
    );
  });

  it('forces the deterministic emergency response for a pure symptom turn', () => {
    const messages: BaseMessage[] = [
      new SystemMessage(
        '[Deterministic Care Preflight] {"redFlagDetected":true,"safetyLevel":"emergency","suppressPricing":true,"suppressOffers":true,"escalation":"Call 997 now or go to the nearest emergency department.","approvedGuidance":[]}'
      ),
      new HumanMessage('A sudden curtain came over my vision.'),
      new AIMessage('This may be nothing serious; wait and see how you feel.'),
    ];

    expect(
      groundPriceReply('This may be nothing serious; wait and see how you feel.', messages, 'en')
    ).toBe('Call 997 now or go to the nearest emergency department.');
  });
});
