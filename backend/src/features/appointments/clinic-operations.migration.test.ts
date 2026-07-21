import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../supabase/migrations/20260721193755_persist_clinic_operations.sql',
    import.meta.url
  ),
  'utf8'
);
const scheduleCorrection = await readFile(
  new URL(
    '../../../supabase/migrations/20260721203430_correct_fadi_schedule_start.sql',
    import.meta.url
  ),
  'utf8'
);

describe('persisted clinic operations migration contract', () => {
  it.each(['clinic_settings', 'clinic_closures', 'doctor_schedule_rules', 'service_scheduling'])(
    'creates and protects private.%s',
    (table) => {
      expect(migration).toContain(`CREATE TABLE private.${table}`);
      expect(migration).toContain(
        `REVOKE ALL ON TABLE private.${table} FROM PUBLIC, anon, authenticated;`
      );
    }
  );

  it('moves clinic policy, recurring doctor hours, and default service durations into data', () => {
    expect(migration).toContain("'Asia/Riyadh'");
    expect(migration).toContain("'Dr. Yasmin Tariq', 6, TIME '10:00', TIME '18:00'");
    expect(migration).toContain('INSERT INTO private.service_scheduling');
    expect(migration).toContain('trg_catalog_service_default_scheduling');
  });

  it('keeps database booking validation aligned with the persisted policy', () => {
    expect(migration).toContain('settings.booking_horizon_days');
    expect(migration).toContain('settings.slot_interval_minutes');
    expect(migration).toContain('private.clinic_closures');
    expect(migration).toContain('private.doctor_schedule_rules');
    expect(migration).toContain('Appointment is outside the configured doctor schedule.');
  });

  it('moves Fadi recurring hours to the documented 10:30 start', () => {
    expect(scheduleCorrection).toContain("SET start_local = TIME '10:30'");
    expect(scheduleCorrection).toContain("doctor.name = 'Dr. Fadi Haddad'");
    expect(scheduleCorrection).toContain('Sunday to Thursday (10:30 AM – 06:00 PM)');
  });
});
