import { describe, expect, it } from 'vitest';
import { isDoctorScheduledAt, resolveDepartment, resolveDoctor } from './clinic-directory.js';

describe('clinic directory helpers', () => {
  it('resolves Arabic department and doctor aliases', () => {
    expect(resolveDepartment('أسنان').match?.name).toBe('Dental Clinic');
    expect(resolveDoctor('الدكتور فادي').match?.name).toBe('Dr. Fadi Haddad');
    expect(resolveDoctor('Dr. Yasmin Tariq').match?.name).toBe('Dr. Yasmin Tariq');
  });

  it('checks doctor-specific schedules in Jeddah time', () => {
    expect(isDoctorScheduledAt('Dr. Fadi Haddad', '2026-07-08T08:00:00+03:00')).toBe(false);
    expect(isDoctorScheduledAt('Dr. Fadi Haddad', '2026-07-08T10:00:00+03:00')).toBe(false);
    expect(isDoctorScheduledAt('Dr. Fadi Haddad', '2026-07-08T10:30:00+03:00')).toBe(true);
    expect(isDoctorScheduledAt('Dr. Yasmin Tariq', '2026-07-12T14:00:00+03:00')).toBe(false);
  });
});
