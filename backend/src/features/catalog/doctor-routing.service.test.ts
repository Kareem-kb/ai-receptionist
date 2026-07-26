import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/platform/database/pool.js', () => ({ pool: { query: database.query } }));

import { getDoctorRoutingOptions, normalizeDoctorName } from './doctor-routing.service.js';

beforeEach(() => {
  database.query.mockReset();
});

describe('doctor routing on business people', () => {
  it('normalizes common doctor honorifics', () => {
    expect(normalizeDoctorName('Dr. Yasmin')).toBe('yasmin');
    expect(normalizeDoctorName('دكتورة ياسمين')).toBe('ياسمين');
  });

  it('returns bookable qualified people from the new schemas', async () => {
    database.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [
        {
          id: '00000000-0000-0000-0000-000000000101',
          display_name: 'Dr. Rowan Example',
          display_name_ar: null,
          description: 'General care',
          spoken_languages: ['English'],
          department: 'General Care',
          specialty: 'General Care',
          doctor_rank: 'consultant',
          expertise_en: ['Preventive care'],
          expertise_ar: null,
          service_ids: ['00000000-0000-0000-0000-000000000301'],
        },
      ],
    });
    const result = await getDoctorRoutingOptions({
      mode: 'by_name',
      doctorName: 'Dr. Rowan Example',
      language: 'en',
      serviceIds: ['00000000-0000-0000-0000-000000000301'],
    });
    expect(result).toMatchObject({
      matchStatus: 'matched',
      doctors: [
        {
          doctorId: '00000000-0000-0000-0000-000000000101',
          department: 'General Care',
          rank: 'consultant',
          expertise: ['Preventive care'],
          serviceIds: ['00000000-0000-0000-0000-000000000301'],
        },
      ],
    });
    expect(database.query).toHaveBeenLastCalledWith(
      expect.stringContaining('FROM business.people'),
      ['rowan example', null, null, ['00000000-0000-0000-0000-000000000301'], null]
    );
  });
});
