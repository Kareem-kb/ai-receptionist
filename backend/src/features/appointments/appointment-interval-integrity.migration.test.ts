import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../supabase/migrations/20260721163000_appointment_interval_integrity.sql',
    import.meta.url
  ),
  'utf8'
);

describe('appointment interval-integrity migration contract', () => {
  it('keeps explicit service durations and defaults only missing end times', () => {
    expect(migration).toContain('IF NEW.end_time IS NULL THEN');
    expect(migration).toContain("NEW.end_time := NEW.start_time + INTERVAL '30 minutes'");
    expect(migration).toContain('IF NEW.end_time <= NEW.start_time THEN');
    expect(migration).not.toMatch(
      /NEW\.end_time\s*:=\s*NEW\.start_time\s*\+\s*INTERVAL '30 minutes';\s*\n\s*IF slot_dow/
    );
  });

  it('validates the complete local interval against clinic days, hours, and breaks', () => {
    expect(migration).toContain("NEW.start_time AT TIME ZONE 'Asia/Riyadh'");
    expect(migration).toContain("NEW.end_time AT TIME ZONE 'Asia/Riyadh'");
    expect(migration).toContain('NEW.end_time <= NEW.start_time');
    expect(migration).toContain('local_start::date <> local_end::date');
    expect(migration).toContain("opening_time := TIME '08:00'");
    expect(migration).toContain("closing_time := TIME '22:00'");
    expect(migration).toContain("opening_time := TIME '10:00'");
    expect(migration).toContain("closing_time := TIME '18:00'");
    expect(migration).toContain("local_start::time < TIME '13:00'");
    expect(migration).toContain("local_end::time > TIME '12:00'");
    expect(migration).toContain('Appointment end time must be after its start time.');
    expect(migration).toContain(
      'Appointment start time must fall exactly on the hour or half-hour.'
    );
    expect(migration).toContain('Appointment end time must fall on a whole minute.');
    expect(migration).toContain('Appointment start time cannot be in the past.');
    expect(migration).toContain(
      'Appointment start time cannot be more than four months in the future.'
    );
    expect(migration).toContain(
      'Appointment start and end times must fall on the same clinic day.'
    );
    expect(migration).toContain('Saturday working hours are 10:00 AM to 06:00 PM.');
    expect(migration).toContain('Sunday to Thursday working hours are 08:00 AM to 10:00 PM.');
    expect(migration).not.toMatch(/Appointment (?:start_time|end_time)/);
  });

  it('prevents every overlapping active doctor interval atomically', () => {
    expect(migration).toContain('CREATE EXTENSION IF NOT EXISTS btree_gist');
    expect(migration).toContain('appointments_doctor_scheduled_time_excl');
    expect(migration).toContain('EXCLUDE USING gist');
    expect(migration).toContain('doctor_id WITH =');
    expect(migration).toContain("tstzrange(start_time, end_time, '[)') WITH &&");
    expect(migration).toContain("WHERE (status = 'scheduled')");
    expect(migration).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(migration).toContain('DROP INDEX IF EXISTS public.unique_active_appointment');
  });

  it('fails with an actionable preflight error when legacy active rows already overlap', () => {
    expect(migration).toContain('existing_overlap RECORD');
    expect(migration).toContain('second_appointment.id > first_appointment.id');
    expect(migration).toContain("second_appointment.status = 'scheduled'");
    expect(migration).toContain("first_appointment.status = 'scheduled'");
    expect(migration).toContain("ERRCODE = 'check_violation'");
    expect(migration).toContain(
      'Cannot enable appointment interval integrity: scheduled appointments %s and %s overlap'
    );
    expect(migration.indexOf('existing_overlap RECORD')).toBeLessThan(
      migration.indexOf('ADD CONSTRAINT appointments_doctor_scheduled_time_excl')
    );
  });

  it('runs only when scheduling fields change', () => {
    expect(migration).toContain(
      'BEFORE INSERT OR UPDATE OF doctor_id, start_time, end_time, status'
    );
    expect(migration).toContain("IF NEW.status <> 'scheduled' THEN");
  });
});
