import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { getBillingMarkupPercent, getDashboardInsights } from './insights.repository.js';

beforeEach(() => {
  database.query.mockReset();
});

describe('usage-based dashboard cost estimates', () => {
  it('defaults billing markup to 15 percent and rejects invalid overrides', () => {
    expect(getBillingMarkupPercent({})).toBe(15);
    expect(getBillingMarkupPercent({ BILLING_MARKUP_PERCENT: '20' })).toBe(20);
    expect(getBillingMarkupPercent({ BILLING_MARKUP_PERCENT: '-1' })).toBe(15);
    expect(getBillingMarkupPercent({ BILLING_MARKUP_PERCENT: 'invalid' })).toBe(15);
  });

  it('aggregates provider cost before joining tool-event summaries', async () => {
    database.query
      .mockResolvedValueOnce({
        rows: [
          {
            conversations: 1,
            inbound_messages: 2,
            ai_runs: 1,
            successful_runs: 1,
            failed_runs: 0,
            booked_conversations: 1,
            availability_checks: 1,
            booking_attempts: 1,
            booking_intent_conversations: 1,
            successful_actions: 1,
            total_actions: 1,
            actual_cost_microusd: 100,
            billable_cost_microusd: 115,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{}] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{}] });

    const result = await getDashboardInsights({
      from: '2026-07-01',
      to: '2026-07-26',
      channel: 'all',
    });

    expect(database.query).toHaveBeenCalledTimes(8);
    const channelSql = String(database.query.mock.calls[3]?.[0]);
    expect(channelSql).toContain('run_summary AS');
    expect(channelSql).toContain('booking_summary AS');
    expect(channelSql).toContain('sum(provider_cost_microusd)');
    expect(channelSql).not.toMatch(/FROM runs\s+(?:AS\s+run\s+)?JOIN tool_events/iu);
    expect(result.cost).toEqual(
      expect.objectContaining({
        actual_cost_microusd: 100,
        markup_microusd: 15,
        billable_cost_microusd: 115,
      })
    );
  });
});
