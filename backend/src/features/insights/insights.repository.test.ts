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

type CounterRow = Record<string, number>;

const emptyAi: CounterRow = {
  conversations: 0,
  inbound_messages: 0,
  ai_runs: 0,
  successful_runs: 0,
  failed_runs: 0,
  booked_conversations: 0,
  availability_checks: 0,
  booking_attempts: 0,
  booking_intent_conversations: 0,
  successful_actions: 0,
  total_actions: 0,
  actual_cost_microusd: 0,
  billable_cost_microusd: 0,
};

const emptyAppointments: CounterRow = {
  total: 0,
  scheduled: 0,
  cancelled: 0,
  rescheduled: 0,
  completed: 0,
  no_show: 0,
  unique_patients: 0,
  repeat_patients: 0,
  reminders_delivered: 0,
  reminders_sent: 0,
};

/* The repository issues its eight statements in a fixed left-to-right order:
   ai, bookings, daily, channel, intent, tool, department, health. */
const stubAll = (ai: CounterRow = {}, appointments: CounterRow = {}, department: unknown[] = []) => {
  database.query
    .mockResolvedValueOnce({ rows: [{ ...emptyAi, ...ai }] })
    .mockResolvedValueOnce({ rows: [{ ...emptyAppointments, ...appointments }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: department })
    .mockResolvedValueOnce({ rows: [{}] });
};

const week = { from: '2026-07-01', to: '2026-07-26', channel: 'instagram' as const };

describe('repeat patient share', () => {
  it('reports returning patients as a rounded percentage of unique patients', async () => {
    stubAll({}, { unique_patients: 10, repeat_patients: 3 });

    const result = await getDashboardInsights(week);

    expect(result.appointments.repeat_patient_share).toBe(30);
  });

  it('rounds rather than truncating', async () => {
    stubAll({}, { unique_patients: 7, repeat_patients: 2 });

    const result = await getDashboardInsights(week);

    expect(result.appointments.repeat_patient_share).toBe(29);
  });

  it('counts a repeat customer from an earlier booking outside the range', async () => {
    stubAll({}, { unique_patients: 4, repeat_patients: 4 });
    await getDashboardInsights(week);

    const bookingSql = String(database.query.mock.calls[1]?.[0]);
    expect(bookingSql).toContain('first_bookings');
    expect(bookingSql).toContain('repeat_customers');
    expect(bookingSql).toContain('min(created_at) AS first_in_range');
    expect(bookingSql).toContain('scheduling.bookings AS previous');
  });
});

describe('reminder delivery rate', () => {
  it('reports delivered reminders against sent reminders', async () => {
    stubAll({}, { reminders_sent: 8, reminders_delivered: 6 });

    const result = await getDashboardInsights(week);

    expect(result.appointments.reminder_delivery_rate).toBe(75);
  });

  it('counts read reminders as delivered too', async () => {
    stubAll({}, {});
    await getDashboardInsights(week);

    const bookingSql = String(database.query.mock.calls[1]?.[0]);
    expect(bookingSql).toContain("message.status IN ('delivered', 'read')");
    expect(bookingSql).toContain('reminder.delivered AS reminders_delivered');
    expect(bookingSql).toContain('reminder.sent AS reminders_sent');
  });
});

describe('every rate is guarded against dividing by zero', () => {
  it('returns zero rather than NaN when nothing was recorded', async () => {
    stubAll();

    const result = await getDashboardInsights(week);

    expect(result.ai.resolved_rate).toBe(0);
    expect(result.ai.action_success_rate).toBe(0);
    expect(result.funnel.booking_conversion_rate).toBe(0);
    expect(result.cost.cost_per_conversation_microusd).toBe(0);
    expect(result.cost.cost_per_successful_booking_microusd).toBe(0);
    expect(result.appointments.repeat_patient_share).toBe(0);
    expect(result.appointments.reminder_delivery_rate).toBe(0);
    expect(JSON.stringify(result)).not.toContain('null');
    expect(JSON.stringify(result)).not.toContain('NaN');
  });

  it('survives a completely empty database without inventing numbers', async () => {
    database.query.mockResolvedValue({ rows: [] });

    const result = await getDashboardInsights(week);

    expect(database.query).toHaveBeenCalledTimes(8);
    expect(result.ai.resolved_rate).toBe(0);
    expect(result.cost.actual_cost_microusd).toBe(0);
    expect(result.cost.markup_microusd).toBe(0);
    expect(result.appointments.repeat_patient_share).toBe(0);
    expect(result.appointments.reminder_delivery_rate).toBe(0);
    expect(result.daily_activity).toEqual([]);
    expect(result.department_activity).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('NaN');
  });

  it('still divides normally once there is real volume', async () => {
    stubAll({
      ai_runs: 4,
      successful_runs: 3,
      total_actions: 3,
      successful_actions: 2,
      booking_intent_conversations: 5,
      booked_conversations: 2,
      conversations: 4,
      actual_cost_microusd: 100,
      billable_cost_microusd: 200,
    });

    const result = await getDashboardInsights(week);

    expect(result.ai.resolved_rate).toBe(75);
    expect(result.ai.action_success_rate).toBe(67);
    expect(result.funnel.booking_conversion_rate).toBe(40);
    expect(result.cost.cost_per_conversation_microusd).toBe(50);
    expect(result.cost.cost_per_successful_booking_microusd).toBe(100);
    expect(result.cost.markup_microusd).toBe(100);
  });
});

describe('department activity is measured in Jeddah time and per channel', () => {
  it('buckets bookings by the clinic timezone, not the database timezone', async () => {
    stubAll();
    await getDashboardInsights(week);

    const sql = String(database.query.mock.calls[6]?.[0]);
    expect(sql).toContain('booking.created_at AT TIME ZONE profile.timezone');
    expect(sql).toContain('BETWEEN $1::date AND $2::date');
    expect(database.query.mock.calls[6]?.[1]).toEqual(['2026-07-01', '2026-07-26', 'instagram']);
  });

  it('narrows to one channel without dropping people who took no bookings', async () => {
    stubAll();
    await getDashboardInsights(week);

    const sql = String(database.query.mock.calls[6]?.[0]);
    expect(sql).toContain("COALESCE(person.professional_data->>'department', person.person_type) AS department");
    expect(sql).toContain('person.is_bookable');
    expect(sql).toContain('LEFT JOIN scheduling.bookings');
    expect(sql).toContain("COALESCE(message.provider_payload->>'channel', 'whatsapp') = $3");
  });

  it('returns the department rows unchanged', async () => {
    const rows = [
      { department: 'General Care', appointments: 12 },
      { department: 'Dermatology', appointments: 0 },
    ];
    stubAll({}, {}, rows);

    const result = await getDashboardInsights(week);

    expect(result.department_activity).toEqual(rows);
  });
});

describe('the eight statements share one range and channel', () => {
  it('scopes the per-day, intent, tool, and department queries to the range', async () => {
    stubAll();
    await getDashboardInsights(week);

    for (const index of [2, 4, 5, 6]) {
      expect(database.query.mock.calls[index]?.[1]).toEqual([
        '2026-07-01',
        '2026-07-26',
        'instagram',
      ]);
    }
  });

  it('keeps the default channel unfiltered rather than defaulting to one channel', async () => {
    stubAll();
    await getDashboardInsights({ from: '2026-07-01', to: '2026-07-26', channel: 'all' });

    const sql = String(database.query.mock.calls[6]?.[0]);
    expect(sql).toContain("$3 = 'all'");
    expect(database.query.mock.calls[6]?.[1]).toEqual(['2026-07-01', '2026-07-26', 'all']);
  });

  it('passes the billing markup only to the two cost statements', async () => {
    stubAll();
    await getDashboardInsights(week);

    expect(database.query.mock.calls[0]?.[1]).toEqual([
      '2026-07-01',
      '2026-07-26',
      'instagram',
      15,
    ]);
    expect(database.query.mock.calls[3]?.[1]).toEqual(['2026-07-01', '2026-07-26', 15]);
    expect(database.query.mock.calls[7]?.[1]).toBeUndefined();
  });
});
