import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../supabase/migrations/20260721142000_notification_attempt_safety.sql',
    import.meta.url
  ),
  'utf8'
);

describe('notification attempt migration contract', () => {
  it('migrates in-flight claims to durable at-most-once attempt markers', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS reminder_attempted_at');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS reminder_attempt_start_time');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS review_request_attempted_at');
    expect(migration).toContain(
      'reminder_attempted_at = COALESCE(reminder_attempted_at, reminder_claimed_at)'
    );
    expect(migration).toContain('review_request_claimed_at\n)');
  });

  it('indexes only review requests that have never been attempted', () => {
    expect(migration).toContain('review_request_attempted_at IS NULL');
    expect(migration).not.toContain("interval '30 minutes'");
  });
});
