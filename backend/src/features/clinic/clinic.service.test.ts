import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import {
  getClinicIdentity,
  getClinicSettings,
  invalidateClinicProfileCache,
} from './clinic.service.js';

const profileRow = {
  business_type: 'clinic',
  name: 'Clinic',
  currency: 'SAR',
  default_language: 'ar',
  timezone: 'Asia/Riyadh',
  phone: null,
  address_text: null,
  map_url: null,
  parking_text: null,
  booking_horizon_days: 30,
  slot_interval_minutes: 15,
  updated_at: new Date('2026-01-01T00:00:00Z'),
  opening_hours: [{ day_of_week: 1, start_local: '08:00', end_local: '17:00' }],
  upcoming_closures: [{ closed_on: '2026-08-01', reason: 'Holiday' }],
};

beforeEach(() => {
  database.query.mockReset();
  invalidateClinicProfileCache();
});

describe('clinic settings repository query', () => {
  it('loads profile, opening hours, and closures in one explicit query', async () => {
    database.query.mockResolvedValueOnce({ rowCount: 1, rows: [profileRow] });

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

  it('serves repeat reads of the profile row from cache', async () => {
    database.query.mockResolvedValue({ rowCount: 1, rows: [profileRow] });

    await getClinicSettings();
    await getClinicSettings();
    await getClinicIdentity();

    expect(database.query).toHaveBeenCalledTimes(1);
  });

  it('reloads the profile row after an admin write invalidates the cache', async () => {
    database.query.mockResolvedValue({ rowCount: 1, rows: [profileRow] });

    await getClinicSettings();
    invalidateClinicProfileCache();
    await getClinicSettings();

    expect(database.query).toHaveBeenCalledTimes(2);
  });

  it('reloads once the cached entry outlives its TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    process.env.CLINIC_CACHE_TTL_SECONDS = '180';
    database.query.mockResolvedValue({ rowCount: 1, rows: [profileRow] });

    try {
      await getClinicSettings();
      vi.advanceTimersByTime(179_000);
      await getClinicSettings();
      expect(database.query).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(2_000);
      await getClinicSettings();
      expect(database.query).toHaveBeenCalledTimes(2);
    } finally {
      delete process.env.CLINIC_CACHE_TTL_SECONDS;
      vi.useRealTimers();
    }
  });
});
