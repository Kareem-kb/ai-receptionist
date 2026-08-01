import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { getClinicSettings } from './clinic.service.js';

beforeEach(() => {
  database.query.mockReset();
});

describe('clinic settings repository query', () => {
  it('loads profile, opening hours, and closures in one explicit query', async () => {
    database.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          name: 'Clinic',
          timezone: 'Asia/Riyadh',
          booking_horizon_days: 30,
          slot_interval_minutes: 15,
          opening_hours: [{ day_of_week: 1, start_local: '08:00', end_local: '17:00' }],
          upcoming_closures: [{ closed_on: '2026-08-01', reason: 'Holiday' }],
        },
      ],
    });

    const result = await getClinicSettings();

    expect(database.query).toHaveBeenCalledTimes(1);
    const sql = String(database.query.mock.calls[0]?.[0]);
    expect(sql).toContain('FROM business.profile AS profile');
    expect(sql).toContain('FROM scheduling.opening_hours');
    expect(sql).toContain('FROM scheduling.closures');
    expect(sql).not.toMatch(/SELECT\s+\*/iu);
    expect(result.settings.openingHours).toHaveLength(1);
    expect(result.settings.upcomingClosures).toHaveLength(1);
  });
});
