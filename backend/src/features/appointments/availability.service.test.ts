import { addDaysToYmd, getClinicYmd } from '@/platform/time/clinic-time.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getClinicSettings: vi.fn(),
}));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: mocks.query } }));
vi.mock('@/features/clinic/clinic.service.js', () => ({
  getClinicSettings: mocks.getClinicSettings,
}));

import { checkAvailability } from './availability.service.js';

const serviceId = '00000000-0000-0000-0000-000000000101';
const doctorId = '00000000-0000-0000-0000-000000000201';
const requestedDate = addDaysToYmd(getClinicYmd(), 1);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APPOINTMENT_ACTION_SECRET = 'a'.repeat(32);
  mocks.getClinicSettings.mockResolvedValue({
    settings: {
      timezone: 'Asia/Riyadh',
      booking_horizon_days: 30,
    },
    source: 'database',
  });
  mocks.query.mockResolvedValueOnce({
    rowCount: 1,
    rows: [
      {
        duration_minutes: 30,
        buffer_before_minutes: 5,
        buffer_after_minutes: 10,
      },
    ],
  });
});

describe('mode-specific availability queries', () => {
  it('limits earliest availability to the first three SQL rows', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          start_time: `${requestedDate}T07:00:00.000Z`,
          end_time: `${requestedDate}T07:30:00.000Z`,
          slot_minute: 600,
          doctor_id: doctorId,
          doctor_name: 'Dr. Rowan',
          department: 'Dental',
          doctor_rank: 'consultant',
        },
      ],
    });

    const result = await checkAvailability({
      mode: 'earliest',
      serviceId,
    });

    expect(result).toMatchObject({ ok: true, status: 'available' });
    const sql = String(mocks.query.mock.calls[1]?.[0]);
    expect(sql).toMatch(/ORDER BY start_time, doctor_name\s+LIMIT 3/u);
  });

  it('ranks exact and nearest times in SQL and returns at most three', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          start_time: `${requestedDate}T07:00:00.000Z`,
          end_time: `${requestedDate}T07:30:00.000Z`,
          slot_minute: 600,
          doctor_id: doctorId,
          doctor_name: 'Dr. Rowan',
          department: 'Dental',
          doctor_rank: 'consultant',
        },
      ],
    });

    const result = await checkAvailability({
      mode: 'exact_time',
      serviceId,
      date: requestedDate,
      exactTime: '10:00',
    });

    expect(result).toMatchObject({ ok: true, status: 'available' });
    const [sql, values] = mocks.query.mock.calls[1] ?? [];
    // Exact matches are selected in their own branch and ranked ahead of the
    // nearest alternatives, so a slot at the requested minute is never pushed
    // out of the result by three closer-but-different times.
    expect(String(sql)).toContain('WHERE slot_minute = $11::int');
    expect(String(sql)).toContain('UNION ALL');
    expect(String(sql)).toMatch(/ORDER BY exactness, start_time, doctor_name/u);
    expect(values?.[10]).toBe(600);
  });

  it('queries only the requested date and aggregates windows in SQL', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          doctor_id: doctorId,
          doctor_name: 'Dr. Rowan',
          department: 'Dental',
          doctor_rank: 'consultant',
          slot_count: 4,
          windows: [
            {
              start: `${requestedDate}T07:00:00.000Z`,
              end: `${requestedDate}T09:00:00.000Z`,
            },
          ],
        },
      ],
    });

    const result = await checkAvailability({
      mode: 'date_summary',
      serviceId,
      date: requestedDate,
    });

    expect(result).toMatchObject({
      ok: true,
      status: 'available',
      choices: [{ doctorName: 'Dr. Rowan', slotCount: 4 }],
    });
    const [sql, values] = mocks.query.mock.calls[1] ?? [];
    expect(values?.[0]).toBe(requestedDate);
    expect(values?.[1]).toBe(requestedDate);
    expect(String(sql)).toContain('availability_windows AS');
    expect(String(sql)).toContain('jsonb_agg');
  });
});

const slot = (slotMinute: number, doctorName: string, hour: number) => ({
  start_time: `${requestedDate}T${String(hour).padStart(2, '0')}:00:00.000Z`,
  end_time: `${requestedDate}T${String(hour).padStart(2, '0')}:30:00.000Z`,
  slot_minute: slotMinute,
  doctor_id: doctorId,
  doctor_name: doctorName,
  department: 'Dental',
  doctor_rank: 'consultant',
});

describe('an exact-time request prefers the exact match', () => {
  it('returns only the exact slot even when nearer times are listed first', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [slot(615, 'Dr. Late', 10), slot(600, 'Dr. Exact', 10), slot(585, 'Dr. Early', 9)],
    });

    const result = await checkAvailability({
      mode: 'exact_time',
      serviceId,
      date: requestedDate,
      exactTime: '10:00',
    });

    expect(result).toMatchObject({ ok: true, status: 'available' });
    expect(result.choices).toHaveLength(1);
    expect(result.choices).toEqual([expect.objectContaining({ doctorName: 'Dr. Exact' })]);
  });

  it('caps the returned exact matches at three', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        slot(600, 'Dr. A', 10),
        slot(600, 'Dr. B', 10),
        slot(600, 'Dr. C', 10),
        slot(600, 'Dr. D', 10),
        slot(600, 'Dr. E', 10),
      ],
    });

    const result = await checkAvailability({
      mode: 'exact_time',
      serviceId,
      date: requestedDate,
      exactTime: '10:00',
    });

    expect(result.choices).toHaveLength(3);
  });

  it('offers the nearest alternatives but never claims the requested time is free', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [slot(615, 'Dr. Late', 10), slot(585, 'Dr. Early', 9), slot(630, 'Dr. Later', 10)],
    });

    const result = await checkAvailability({
      mode: 'exact_time',
      serviceId,
      date: requestedDate,
      exactTime: '10:00',
    });

    // ok stays false so a caller cannot book a nearby slot while believing the
    // patient asked for, and got, 10:00.
    expect(result).toMatchObject({ ok: false, status: 'requested_time_unavailable' });
    expect(result.choices).toHaveLength(3);
    expect(JSON.stringify(result.choices)).not.toContain('Dr. Exact');
    expect(JSON.stringify(result.choices)).toContain('Dr. Late');
  });

  it('reports no slots without inventing alternatives', async () => {
    mocks.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const result = await checkAvailability({
      mode: 'exact_time',
      serviceId,
      date: requestedDate,
      exactTime: '10:00',
    });

    expect(result).toMatchObject({
      ok: false,
      status: 'no_available_slots',
      choices: [],
    });
  });

  it('orders earliest slots by start time and still limits to three', async () => {
    mocks.query.mockResolvedValueOnce({
      rowCount: 1,
      rows: [slot(480, 'Dr. A', 8), slot(510, 'Dr. B', 8), slot(540, 'Dr. C', 9)],
    });

    const result = await checkAvailability({
      mode: 'earliest',
      serviceId,
      date: requestedDate,
    });

    expect(result.choices).toHaveLength(3);
    const sql = String(mocks.query.mock.calls[1]?.[0]);
    expect(sql).toContain('ORDER BY start_time, doctor_name');
    expect(sql).toContain('LIMIT 3');
  });

  it('hides a database failure behind a safe system error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.query.mockRejectedValueOnce(new Error('postgres://admin:secret@private-host'));

    const result = await checkAvailability({
      mode: 'exact_time',
      serviceId,
      date: requestedDate,
      exactTime: '10:00',
    });

    expect(result).toMatchObject({ ok: false, status: 'system_error', choices: [] });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});
