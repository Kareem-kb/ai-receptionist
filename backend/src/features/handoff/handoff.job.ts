import {
  closeInactiveHandoffs,
  closeUnclaimedHandoffs,
  deleteExpiredClosedHandoffs,
} from '@/features/handoff/handoff.service.js';
import { sendWhatsAppMessage } from '@/features/messaging/channels/whatsapp.js';
import cron from 'node-cron';

const positiveIntFromEnv = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const handoffInactivityMinutes = (): number =>
  positiveIntFromEnv(process.env.HANDOFF_INACTIVITY_MINUTES, 30);

export const handoffEscalationMinutes = (): number =>
  positiveIntFromEnv(process.env.HANDOFF_ESCALATION_MINUTES, 15);

export const runHandoffSweep = async (): Promise<void> => {
  const closedInactive = await closeInactiveHandoffs(
    handoffInactivityMinutes(),
    sendWhatsAppMessage
  );
  const closedUnclaimed = await closeUnclaimedHandoffs(
    handoffEscalationMinutes(),
    sendWhatsAppMessage
  );
  if (closedInactive + closedUnclaimed > 0) {
    console.log(
      `[Handoff] Sweep closed ${closedInactive} inactive and ${closedUnclaimed} unclaimed chats.`
    );
  }
  // Retention runs every sweep, not only when something closed today: rows
  // closed months ago still need pruning on a quiet clinic.
  await deleteExpiredClosedHandoffs();
};

export const startHandoffService = (): void => {
  // Relative cutoffs, so an every-minute sweep keeps both timeouts honest
  // regardless of timezone. noOverlap prevents a slow sweep from stacking.
  cron.schedule(
    '* * * * *',
    () => {
      void runHandoffSweep().catch((error) => {
        console.error(
          '[Handoff] Sweep failed:',
          error instanceof Error ? error.message : 'unknown error'
        );
      });
    },
    { name: 'handoff-sweep', noOverlap: true }
  );
};
