import { pool } from './src/db/pool.js';
import fs from 'fs/promises';
import path from 'path';

async function update() {
  try {
    const sqlPath = path.join(process.cwd(), 'src/db/003_refactor_appointments.sql');
    const sqlContent = await fs.readFile(sqlPath, 'utf8');
    
    // We only need to run the CREATE OR REPLACE FUNCTION part, but since the file has DROP TRIGGER and CREATE TRIGGER, running the whole 003 file is fine and idempotent (it won't delete the table because there's no DROP TABLE in it, wait... there is DROP TABLE IF EXISTS bookings CASCADE... and appointments CASCADE!).
    // WAIT!
    // NO, DO NOT RUN THE WHOLE 003 FILE! It drops appointments table.
    
    // I will extract just the function and trigger part
    const functionSql = `
      CREATE OR REPLACE FUNCTION public.enforce_appointment_rules()
      RETURNS trigger AS $$
      DECLARE
          slot_hour INT;
          slot_minute INT;
          slot_second INT;
          slot_dow INT;
      BEGIN
          IF NEW.status IN ('cancelled', 'rescheduled') THEN
              RETURN NEW;
          END IF;
          slot_hour := EXTRACT(HOUR FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
          slot_minute := EXTRACT(MINUTE FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
          slot_second := EXTRACT(SECOND FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
          slot_dow := EXTRACT(DOW FROM NEW.start_time AT TIME ZONE 'Asia/Riyadh');
          IF slot_minute NOT IN (0, 30) OR slot_second != 0 THEN
              RAISE EXCEPTION 'Appointment start_time must be exactly on the hour or half-hour (minute 00 or 30).';
          END IF;
          IF NEW.start_time < NOW() THEN
              RAISE EXCEPTION 'Appointment start_time cannot be in the past.';
          END IF;
          IF NEW.start_time > (NOW() + INTERVAL '90 days') THEN
              RAISE EXCEPTION 'Appointment start_time cannot be more than 90 days in the future.';
          END IF;
          NEW.end_time := NEW.start_time + INTERVAL '30 minutes';
          IF slot_dow = 5 THEN
              RAISE EXCEPTION 'Clinic is closed on Fridays.';
          END IF;
          IF slot_hour = 12 THEN
              RAISE EXCEPTION 'Cannot book during the 12:00 PM to 1:00 PM lunch break.';
          END IF;
          IF slot_dow = 6 THEN
              IF slot_hour < 10 OR (slot_hour = 17 AND slot_minute > 30) OR slot_hour > 17 THEN
                  RAISE EXCEPTION 'Saturday working hours are 10:00 AM to 06:00 PM.';
              END IF;
          ELSE
              IF slot_hour < 8 OR (slot_hour = 21 AND slot_minute > 30) OR slot_hour > 21 THEN
                  RAISE EXCEPTION 'Sunday to Thursday working hours are 08:00 AM to 10:00 PM.';
              END IF;
          END IF;
          RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `;
    
    await pool.query(functionSql);
    console.log('Trigger function updated successfully.');
  } catch(e) { console.error(e); }
  process.exit(0);
}
update();
