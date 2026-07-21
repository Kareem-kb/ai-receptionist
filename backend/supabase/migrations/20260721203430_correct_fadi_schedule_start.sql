UPDATE private.doctor_schedule_rules AS schedule
SET start_local = TIME '10:30',
    updated_at = now()
FROM public.doctors AS doctor
WHERE schedule.doctor_id = doctor.id
  AND doctor.name = 'Dr. Fadi Haddad'
  AND schedule.start_local = TIME '10:00'
  AND schedule.end_local = TIME '18:00';

UPDATE public.doctors
SET schedule_summary = 'Sunday to Thursday (10:30 AM – 06:00 PM)'
WHERE name = 'Dr. Fadi Haddad';
