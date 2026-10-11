import { startHandoffService } from '@/features/handoff/handoff.job.js';
import { startReminderService } from '@/features/notifications/reminders.job.js';
import { startReviewRequestService } from '@/features/notifications/review-requests.job.js';
import { startDataRetentionService } from '@/platform/database/data-retention.job.js';

export const startBackgroundJobs = async (): Promise<void> => {
  startReminderService();
  await startReviewRequestService();
  startHandoffService();
  startDataRetentionService();
};
