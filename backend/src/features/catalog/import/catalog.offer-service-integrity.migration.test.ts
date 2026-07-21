import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260721164000_catalog_offer_service_integrity.sql',
    import.meta.url
  ),
  'utf8'
);
const triggerFix = await readFile(
  new URL(
    '../../../../supabase/migrations/20260721194824_fix_offer_service_trigger.sql',
    import.meta.url
  ),
  'utf8'
);

describe('catalog offer-service integrity migration', () => {
  it('normalizes old invalid rows and enforces both directions at commit', () => {
    expect(migration).toContain("SET status = 'inactive'");
    expect(migration).toContain('private.enforce_active_offer_service_integrity');
    expect(migration).toContain('trg_offer_active_service_integrity');
    expect(migration).toContain('trg_service_active_offer_integrity');
    expect(migration.match(/DEFERRABLE INITIALLY DEFERRED/g)).toHaveLength(2);
    expect(migration).toContain("CONSTRAINT = 'offers_active_service_check'");
  });

  it('extends database catalog validation with the same invariant', () => {
    expect(migration).toContain('validate_outpatient_catalog_without_active_offer_service');
    expect(migration).toContain("SELECT 'active_offer_inactive_service'");
    expect(migration).toContain("offer.status = 'active'");
    expect(migration).toContain("service.status <> 'active'");
  });

  it('accesses only fields that exist on each trigger row shape', () => {
    expect(triggerFix).toContain("IF TG_TABLE_NAME = 'offers' THEN");
    expect(triggerFix).toContain('target_service_id := NEW.service_id;');
    expect(triggerFix).toContain("ELSIF TG_TABLE_NAME = 'catalog_services' THEN");
    expect(triggerFix).toContain('target_service_id := NEW.id;');
    expect(triggerFix).not.toContain('target_service_id := CASE');
  });
});
