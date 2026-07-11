-- This migration script adds support for automated WhatsApp appointment reminders.
-- Purpose: It adds a 'reminder_sent' boolean column to the appointments table to track 
-- which patients have already received their reminder, preventing duplicate messages.

-- Add a column to track if a WhatsApp reminder has been sent for this appointment
-- This prevents duplicate reminders from being sent if the server restarts.

ALTER TABLE public.appointments 
ADD COLUMN IF NOT EXISTS reminder_sent BOOLEAN DEFAULT FALSE;
