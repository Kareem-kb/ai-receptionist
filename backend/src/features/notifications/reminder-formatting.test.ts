import { describe, expect, it } from 'vitest';
import { formatReminderAppointmentTime, stripDoctorHonorific } from './reminder-formatting.js';

describe('appointment reminder formatting', () => {
  it('removes repeated English and Arabic doctor honorifics', () => {
    expect(stripDoctorHonorific('Dr. Dr. Yasmin Tariq')).toBe('Yasmin Tariq');
    expect(stripDoctorHonorific('Doctor Dr Fadi Haddad')).toBe('Fadi Haddad');
    expect(stripDoctorHonorific('د. د. ياسمين طارق')).toBe('ياسمين طارق');
    expect(stripDoctorHonorific('الدكتورة ليلى محمود')).toBe('ليلى محمود');
  });

  it('formats English time before the date for a template that supplies "at"', () => {
    expect(formatReminderAppointmentTime(new Date('2026-07-20T18:00:00.000Z'), 'en')).toBe(
      '9:00 PM on Monday, July 20, 2026'
    );
  });

  it('formats Arabic reminder times naturally using the Gregorian calendar', () => {
    expect(formatReminderAppointmentTime(new Date('2026-07-20T18:00:00.000Z'), 'ar')).toBe(
      'الساعة 9:00 م يوم الاثنين، 20 يوليو 2026'
    );
  });
});
