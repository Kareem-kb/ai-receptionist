import { startUsageRollupService } from '@/features/insights/usage-rollup.job.js';
import { startReminderService } from '@/features/notifications/reminders.job.js';
import { startReviewRequestService } from '@/features/notifications/review-requests.job.js';
import { startDataRetentionService } from '@/platform/database/data-retention.job.js';

export const startBackgroundJobs = (): void => {
  startReminderService();
  startReviewRequestService();
  startUsageRollupService();
  startDataRetentionService();
};
