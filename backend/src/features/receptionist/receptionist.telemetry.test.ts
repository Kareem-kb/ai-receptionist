import { describe, expect, it } from 'vitest';
import {
  extractAppointmentId,
  extractSafeCatalogMetadata,
  getModelName,
  getUsage,
} from './receptionist.telemetry.js';

describe('receptionist telemetry mapping', () => {
  it('keeps only safe structured catalog metadata', () => {
    expect(
      extractSafeCatalogMetadata(
        'resolve_service',
        JSON.stringify({
          ok: true,
          status: 'matched',
          data: {
            matchStatus: 'matched',
            service: { serviceId: 'service-1', title: 'Consultation', price: 200 },
            promotions: [{ promotionId: 'promotion-1', title: 'Offer' }],
            clinicalRules: [{ ruleType: 'preparation', ruleText: 'Approved rule' }],
            internalNote: 'do not record',
          },
        })
      )
    ).toEqual(
      expect.objectContaining({
        source_authority: 'resolve_service',
        service_id: 'service-1',
        promotion_ids: ['promotion-1'],
        clinical_rule_types: ['preparation'],
        match_status: 'matched',
      })
    );
    expect(
      extractSafeCatalogMetadata(
        'resolve_service',
        JSON.stringify({
          ok: true,
          status: 'matched',
          data: { matchStatus: 'matched', internalNote: 'secret' },
        })
      )
    ).not.toHaveProperty('internalNote');
  });

  it('keeps all resolved promotion ids for promotion audit tracing', () => {
    expect(
      extractSafeCatalogMetadata(
        'resolve_service',
        JSON.stringify({
          ok: true,
          status: 'matched',
          data: {
            matchStatus: 'matched',
            promotions: [{ promotionId: 'promotion-1' }, { promotionId: 'promotion-2' }],
          },
        })
      )
    ).toEqual(expect.objectContaining({ promotion_ids: ['promotion-1', 'promotion-2'] }));
  });

  it('keeps promotion ids from the broad active-promotion list', () => {
    expect(
      extractSafeCatalogMetadata(
        'list_active_promotions',
        JSON.stringify({
          ok: true,
          status: 'available',
          data: {
            promotions: [
              { promotionId: 'promotion-1', title: 'Offer 1' },
              { promotionId: 'promotion-2', title: 'Offer 2' },
            ],
          },
        })
      )
    ).toEqual(
      expect.objectContaining({
        source_authority: 'list_active_promotions',
        promotion_ids: ['promotion-1', 'promotion-2'],
        choices_returned: 2,
      })
    );
  });

  it('normalizes provider metadata and usage variants', () => {
    expect(getModelName({ response_metadata: { model_name: 'gpt-5.6-terra-2026-07-09' } })).toBe(
      'gpt-5.6-terra'
    );
    expect(getModelName({ response_metadata: { model_name: 'models/gemini-3.8-flash' } })).toBe(
      'gemini-3.8-flash'
    );
    expect(getModelName({ response_metadata: {} })).toBe('gemini-3.8-flash');
    expect(getUsage({ usage_metadata: { inputTokens: 12, output_tokens: 4 } })).toEqual({
      inputTokens: 12,
      cachedInputTokens: 0,
      outputTokens: 4,
    });
    expect(
      getUsage({
        usage_metadata: {
          input_tokens: 100,
          output_tokens: 10,
          input_token_details: { cache_read: 80 },
        },
      })
    ).toEqual({ inputTokens: 100, cachedInputTokens: 80, outputTokens: 10 });
  });

  it('extracts appointment identifiers only from successful mutation tools', () => {
    const id = '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d';
    expect(
      extractAppointmentId(
        'book_appointment',
        JSON.stringify({
          ok: true,
          status: 'booked',
          data: { appointmentId: id },
        }),
        false
      )
    ).toBe(id);
    expect(
      extractAppointmentId(
        'book_appointment',
        JSON.stringify({
          ok: true,
          status: 'booked',
          data: { appointmentId: id },
        }),
        true
      )
    ).toBeUndefined();
  });
});
