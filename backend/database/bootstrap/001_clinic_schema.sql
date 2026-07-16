-- This migration script sets up the initial foundational schema for the clinic application.
-- Purpose: It creates extensions like UUIDs, creates the initial tables (doctors, appointments, etc.),
-- and sets up the basic structure needed for the application to function when it was first built.

-- Enable the extension for UUID generation if it isn't already
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Create the Doctors table
CREATE TABLE IF NOT EXISTS doctors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  department TEXT NOT NULL,
  rank TEXT NOT NULL,
  languages TEXT[] NOT NULL,
  clinical_focus TEXT NOT NULL,
  schedule_summary TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Create the Slots table
CREATE TABLE IF NOT EXISTS slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID REFERENCES doctors(id) ON DELETE CASCADE,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  is_booked BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. Create the Bookings table
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id UUID REFERENCES slots(id) ON DELETE RESTRICT,
  patient_phone TEXT NOT NULL,
  patient_name TEXT,
  visit_reason TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'cancelled', 'rescheduled')),
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(slot_id)
);

-- Insert initial doctors from the knowledge base
INSERT INTO doctors (name, department, rank, languages, clinical_focus, schedule_summary) VALUES
('Dr. Khalid Al-Faisal', 'Family Medicine & General Practice', 'Consultant Family Medicine', ARRAY['Arabic', 'English'], 'Chronic disease management (Diabetes, Hypertension), preventative healthcare, executive wellness checks, complex multi-system diagnostics.', 'Sunday to Wednesday (09:00 AM – 05:00 PM)'),
('Dr. Sarah Othman', 'Family Medicine & General Practice', 'General Practitioner (GP)', ARRAY['Arabic', 'English', 'Urdu'], 'Routine check-ups, acute illnesses (colds, flu, infections), minor wound suturing, medical fitness reports.', 'Monday to Thursday (02:00 PM – 10:00 PM), Saturday (10:00 AM – 06:00 PM)'),
('Dr. Mohammed Al-Dosari', 'Pediatrics', 'Consultant Pediatrician', ARRAY['Arabic', 'English'], 'Pediatric asthma and respiratory disorders, neonatal follow-ups, complex developmental delays, childhood obesity.', 'Sunday, Tuesday, Thursday (10:00 AM – 06:00 PM)'),
('Dr. Laila Mahmoud', 'Pediatrics', 'Specialist Pediatrician', ARRAY['Arabic', 'English', 'Tagalog'], 'Routine vaccinations, well-baby milestones, acute pediatric infections, eczema, childhood nutritional guidance.', 'Sunday to Thursday (01:00 PM – 09:00 PM)'),
('Dr. Rania El-Sayed', 'Obstetrics & Gynecology (OB/GYN)', 'Senior Specialist OB/GYN', ARRAY['Arabic', 'English', 'French'], 'High-risk pregnancies, PCOS management, irregular menstruation, 3D/4D fetal ultrasound, menopausal care.', 'Sunday to Wednesday (09:00 AM – 05:00 PM), Saturday (10:00 AM – 02:00 PM)'),
('Dr. Noura Al-Juhani', 'Dermatology & Aesthetics', 'Specialist Dermatologist', ARRAY['Arabic', 'English'], 'Medical dermatology (cystic acne, psoriasis, vitiligo), Botox/fillers, PRP hair therapy, laser treatment supervision.', 'Monday to Thursday (02:00 PM – 10:00 PM)'),
('Dr. Tariq Abdullah', 'Orthopedics & Physiotherapy', 'Consultant Orthopedic Surgeon', ARRAY['Arabic', 'English'], 'Sports injuries, osteoarthritis management, joint intra-articular injections, post-surgical rehabilitation oversight.', 'Sunday, Tuesday, Wednesday (04:00 PM – 10:00 PM)'),
('Dr. Fadi Haddad', 'Dental Clinic', 'Specialist Endodontist', ARRAY['Arabic', 'English'], 'Complex root canal therapies, dental trauma, periapical surgeries.', 'Sunday to Thursday (10:00 AM – 06:00 PM)'),
('Dr. Yasmin Tariq', 'Dental Clinic', 'General Dentist (Cosmetic Focus)', ARRAY['Arabic', 'English'], 'Routine cleanings, composite fillings, Zoom laser teeth whitening, pediatric dentistry (ages 5+), porcelain veneers.', 'Monday to Wednesday (02:00 PM – 10:00 PM), Saturday (10:00 AM – 06:00 PM)');
