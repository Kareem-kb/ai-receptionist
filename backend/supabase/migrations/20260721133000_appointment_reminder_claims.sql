-- Claim reminders without marking them sent before the WhatsApp provider accepts them.

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS reminder_claimed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS appointments_pending_reminder_idx
ON public.appointments (reminder_claimed_at, start_time)
WHERE status = 'scheduled' AND reminder_sent = false;
