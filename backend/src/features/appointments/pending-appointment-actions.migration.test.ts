import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../supabase/migrations/20260721161000_pending_appointment_actions.sql',
    import.meta.url
  ),
  'utf8'
);
const appointmentService = await readFile(
  new URL('./appointments.service.ts', import.meta.url),
  'utf8'
);
const resetScript = await readFile(
  new URL('../../../scripts/reset-database.ts', import.meta.url),
  'utf8'
);

describe('pending appointment actions migration contract', () => {
  it('defines every field read or written by the proposal and confirmation flows', () => {
    for (const column of [
      'id',
      'conversation_id',
      'channel_identity_id',
      'customer_id',
      'proposed_ai_run_id',
      'executed_ai_run_id',
      'action_type',
      'payload',
      'status',
      'expires_at',
      'consumed_at',
      'created_at',
    ]) {
      expect(migration).toMatch(new RegExp(`\\b${column}\\b`));
      expect(appointmentService).toMatch(new RegExp(`\\b${column}\\b`));
    }
  });

  it('enforces action, payload, expiry, and later-run consumption invariants', () => {
    expect(migration).toContain("action_type IN ('book', 'cancel', 'reschedule')");
    expect(migration).toContain("jsonb_typeof(payload) = 'object'");
    expect(migration).toContain("status IN ('proposed', 'consumed', 'expired')");
    expect(migration).toContain('expires_at > created_at');
    expect(migration).toContain('executed_ai_run_id <> proposed_ai_run_id');
    expect(migration).toContain("status = 'consumed'");
    expect(migration).toContain('consumed_at IS NOT NULL');
    expect(migration).toContain('executed_ai_run_id IS NOT NULL');
  });

  it('ties every principal and AI-run reference to its private parent table', () => {
    for (const parent of [
      'private.conversations(id)',
      'private.channel_identities(id)',
      'private.customers(id)',
      'private.ai_runs(id)',
    ]) {
      expect(migration).toContain(`REFERENCES ${parent}`);
    }
  });

  it('supports confirmation lookup, expiry cleanup, and foreign-key deletion paths', () => {
    for (const index of [
      'pending_appointment_actions_lookup_idx',
      'pending_appointment_actions_expiry_idx',
      'pending_appointment_actions_identity_idx',
      'pending_appointment_actions_customer_idx',
      'pending_appointment_actions_proposed_run_idx',
      'pending_appointment_actions_executed_run_idx',
    ]) {
      expect(migration).toContain(`CREATE INDEX ${index}`);
    }
    expect(migration).toContain("WHERE status = 'proposed'");
    expect(migration).toContain('created_at DESC');
  });

  it('keeps patient proposal data unavailable to browser/API roles', () => {
    expect(migration).toContain(
      'ALTER TABLE private.pending_appointment_actions ENABLE ROW LEVEL SECURITY'
    );
    expect(migration).toContain('REVOKE ALL ON TABLE private.pending_appointment_actions');
    expect(migration).toContain('FROM PUBLIC, anon, authenticated');
  });

  it('drops the dependent table before resetting its AI-run and conversation parents', () => {
    const pendingDrop = resetScript.indexOf(
      'DROP TABLE IF EXISTS private.pending_appointment_actions CASCADE'
    );
    expect(pendingDrop).toBeGreaterThanOrEqual(0);
    expect(pendingDrop).toBeLessThan(
      resetScript.indexOf('DROP TABLE IF EXISTS private.ai_runs CASCADE')
    );
    expect(pendingDrop).toBeLessThan(
      resetScript.indexOf('DROP TABLE IF EXISTS private.conversations CASCADE')
    );
  });
});
