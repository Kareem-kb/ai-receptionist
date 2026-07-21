import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const resetScript = await readFile(
  new URL('../../../scripts/reset-database.ts', import.meta.url),
  'utf8'
);
const reviewDeliveryMigration = await readFile(
  new URL(
    '../../../supabase/migrations/20260718051627_add_review_request_delivery.sql',
    import.meta.url
  ),
  'utf8'
);

describe('repeatable local database reset contract', () => {
  it('recreates analytics tables that lose appointment foreign keys during the reset', () => {
    expect(resetScript).toContain('DROP TABLE IF EXISTS private.channel_messages CASCADE');
    expect(resetScript).toContain('DROP TABLE IF EXISTS private.ai_tool_calls CASCADE');
    expect(resetScript).toContain('DROP TABLE IF EXISTS private.appointment_events CASCADE');
    expect(
      resetScript.indexOf('DROP TABLE IF EXISTS private.channel_messages CASCADE')
    ).toBeLessThan(resetScript.indexOf("'supabase/bootstrap/003_refactor_appointments.sql'"));
  });

  it('drops persisted receptionist state before replaying its migration', () => {
    expect(resetScript).toContain('DROP TABLE IF EXISTS private.receptionist_workflows CASCADE');
    expect(
      resetScript.indexOf('DROP TABLE IF EXISTS private.receptionist_workflows CASCADE')
    ).toBeLessThan(resetScript.indexOf('DROP TABLE IF EXISTS private.conversations CASCADE'));
  });

  it('can safely reapply the review-delivery migration', () => {
    expect(reviewDeliveryMigration).toContain('ADD COLUMN IF NOT EXISTS review_request_claimed_at');
    expect(reviewDeliveryMigration).toContain('ADD COLUMN IF NOT EXISTS review_request_sent_at');
    expect(reviewDeliveryMigration).toContain(
      'CREATE INDEX IF NOT EXISTS appointments_pending_review_request_idx'
    );
    expect(reviewDeliveryMigration).toContain(
      'DROP CONSTRAINT IF EXISTS channel_messages_purpose_check'
    );
  });
});
