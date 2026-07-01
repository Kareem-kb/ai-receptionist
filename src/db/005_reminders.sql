-- Add a column to track if a WhatsApp reminder has been sent for this appointment
-- This prevents duplicate reminders from being sent if the server restarts.

ALTER TABLE public.appointments 
ADD COLUMN IF NOT EXISTS reminder_sent BOOLEAN DEFAULT FALSE;
