import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../supabase/migrations/20260721160000_receptionist_workflows.sql',
    import.meta.url
  ),
  'utf8'
);
const pendingActionForeignKeyMigration = await readFile(
  new URL(
    '../../../supabase/migrations/20260721162000_receptionist_workflow_pending_action_fk.sql',
    import.meta.url
  ),
  'utf8'
);

describe('receptionist workflow migration contract', () => {
  it('persists the repository fields by conversation and trusted channel identity', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS private.receptionist_workflows');
    expect(migration).toContain('conversation_id UUID PRIMARY KEY');
    expect(migration).toContain('REFERENCES private.conversations(id) ON DELETE CASCADE');
    expect(migration).toContain('channel_identity_id UUID NOT NULL');
    expect(migration).toContain('REFERENCES private.channel_identities(id) ON DELETE CASCADE');
    expect(migration).toContain('selected_service_id UUID');
    expect(migration).toContain('REFERENCES private.catalog_services(id) ON DELETE SET NULL');
    expect(migration).toContain("eligible_doctor_ids UUID[] NOT NULL DEFAULT '{}'::uuid[]");
    expect(migration).toContain('selected_slot JSONB');
    expect(migration).toContain('pending_action_id UUID');
    expect(migration).toContain('updated_at TIMESTAMPTZ NOT NULL DEFAULT now()');
  });

  it('is server-only and indexes identity-scoped recency checks', () => {
    expect(migration).toContain(
      'CREATE INDEX IF NOT EXISTS receptionist_workflows_identity_updated_idx'
    );
    expect(migration).toContain('(channel_identity_id, updated_at DESC)');
    expect(migration).toContain(
      'ALTER TABLE private.receptionist_workflows ENABLE ROW LEVEL SECURITY'
    );
    expect(migration).toContain(
      'REVOKE ALL ON TABLE private.receptionist_workflows FROM PUBLIC, anon, authenticated'
    );
  });

  it('clears legacy orphans and links a workflow to its pending appointment action', () => {
    expect(pendingActionForeignKeyMigration).toContain('SET pending_action_id = NULL');
    expect(pendingActionForeignKeyMigration).toContain(
      'REFERENCES private.pending_appointment_actions(id)'
    );
    expect(pendingActionForeignKeyMigration).toContain('ON DELETE SET NULL');
    expect(pendingActionForeignKeyMigration).toContain('NOT VALID');
    expect(pendingActionForeignKeyMigration).toContain(
      'VALIDATE CONSTRAINT receptionist_workflows_pending_action_id_fkey'
    );
    expect(pendingActionForeignKeyMigration).toContain(
      'CREATE INDEX IF NOT EXISTS receptionist_workflows_pending_action_idx'
    );
  });
});
