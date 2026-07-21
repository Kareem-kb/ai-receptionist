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
          matchStatus: 'priced',
          tracking: { serviceId: 'service-1', priceVersionId: 'price-1' },
          internalNote: 'do not record',
        })
      )
    ).toEqual(
      expect.objectContaining({
        source_authority: 'resolve_service',
        service_id: 'service-1',
        price_version_id: 'price-1',
      })
    );
  });

  it('keeps all globally resolved offer ids for offer-only audit tracing', () => {
    expect(
      extractSafeCatalogMetadata(
        'resolve_service',
        JSON.stringify({
          matchStatus: 'offers',
          tracking: { offerIds: ['offer-1', 'offer-2'] },
        })
      )
    ).toEqual(expect.objectContaining({ offer_ids: ['offer-1', 'offer-2'] }));
  });

  it('normalizes provider metadata and usage variants', () => {
    expect(getModelName({ response_metadata: { model_name: 'gpt-5.4-mini-2026-01-01' } })).toBe(
      'gpt-5.4-mini'
    );
    expect(getUsage({ usage_metadata: { inputTokens: 12, output_tokens: 4 } })).toEqual({
      inputTokens: 12,
      outputTokens: 4,
    });
  });

  it('extracts appointment identifiers only from successful mutation tools', () => {
    const id = '1f2fbb6e-b74a-48bf-9f4e-5b9f0870809d';
    expect(
      extractAppointmentId('book_appointment', JSON.stringify({ appointmentId: id }), false)
    ).toBe(id);
    expect(
      extractAppointmentId('book_appointment', JSON.stringify({ appointmentId: id }), true)
    ).toBeUndefined();
  });
});
