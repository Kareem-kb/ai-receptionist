import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({
  pool: { query: database.query, connect: vi.fn() },
}));

import { checkAvailability } from './availability.service.js';

beforeEach(() => database.query.mockReset());

describe('structured availability modes', () => {
  it('returns real contiguous windows for one requested date instead of a misleading first-to-last span', async () => {
    database.query
      .mockResolvedValueOnce({ rows: [{ table_name: null }] })
      .mockResolvedValueOnce({ rows: [{ table_name: null }] })
      .mockResolvedValueOnce({
        rows: [
          {
            start_time: '2026-07-18T07:00:00.000Z',
            end_time: '2026-07-18T07:30:00.000Z',
            doctor_id: 'yasmin',
            doctor_name: 'Dr. Yasmin Tariq',
            department: 'Dental Clinic',
            doctor_rank: 'General Dentist',
          },
          {
            start_time: '2026-07-18T07:30:00.000Z',
            end_time: '2026-07-18T08:00:00.000Z',
            doctor_id: 'yasmin',
            doctor_name: 'Dr. Yasmin Tariq',
            department: 'Dental Clinic',
            doctor_rank: 'General Dentist',
          },
          {
            start_time: '2026-07-18T08:30:00.000Z',
            end_time: '2026-07-18T09:00:00.000Z',
            doctor_id: 'yasmin',
            doctor_name: 'Dr. Yasmin Tariq',
            department: 'Dental Clinic',
            doctor_rank: 'General Dentist',
          },
        ],
      });

    const result = await checkAvailability({ mode: 'date_summary', date: '2026-07-18' });
    expect(result).toEqual(
      expect.objectContaining({ ok: true, mode: 'date_summary', status: 'available' })
    );
    expect(
      (('choices' in result ? result.choices?.[0] : undefined) as { windows: unknown[] }).windows
    ).toHaveLength(2);
    expect(String(database.query.mock.calls.at(-1)?.[0])).toContain(
      "(slot_time AT TIME ZONE 'Asia/Riyadh')::date ="
    );
  });

  it('requires date and time for exact verification', async () => {
    await expect(checkAvailability({ mode: 'exact_time' })).resolves.toEqual(
      expect.objectContaining({ ok: false, status: 'missing_date_or_time' })
    );
  });
});
