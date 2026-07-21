import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260721152019_catalog_admin_integrity.sql',
    import.meta.url
  ),
  'utf8'
);

describe('catalog admin-integrity migration contract', () => {
  it('canonicalizes equivalent doctor ranks before checking route overlap', () => {
    expect(migration).toContain('private.canonical_catalog_doctor_rank');
    expect(migration).toContain("THEN 'General Practitioner'");
    expect(migration).toContain("WHERE scope_type = 'rank'");
    expect(migration).toContain('private.canonical_catalog_doctor_rank(existing.doctor_rank)');
    expect(migration).toContain(
      'NEW.doctor_rank := private.canonical_catalog_doctor_rank(NEW.doctor_rank)'
    );
    expect(migration).toContain('service_variants_canonical_doctor_rank_check');
    expect(migration).toContain(
      "doctor_rank IN ('General Practitioner', 'Specialist', 'Consultant')"
    );
    expect(migration).toContain('private.canonical_catalog_doctor_rank(doctor_rank) IS NULL');
  });

  it('backfills dashboard ownership and all recoverable removal tombstones from audit history', () => {
    expect(migration).toContain('private.catalog_change_events');
    expect(migration).toContain("event.action IN ('service_created', 'service_updated')");
    expect(migration).toContain("event.action = 'package_components_updated'");
    expect(migration).toContain("event.action = 'service_deleted'");
    expect(migration).toContain("event.action = 'doctor_profile_removed'");
    expect(migration).toContain("event.action = 'guidance_deleted'");
    expect(migration).toContain(
      'jsonb_populate_record(NULL::private.catalog_services, event.before_data)'
    );
    expect(migration).toContain('"managed_by":"dashboard","tombstone":true');
  });

  it('does not tombstone or reconstruct an entity restored after an older delete', () => {
    expect(migration).toContain('WITH latest_service_event AS');
    expect(migration).toContain('WITH latest_doctor_event AS');
    expect(migration).toContain('WITH latest_guidance_event AS');
    expect(migration).toContain(
      "event.action IN ('service_created', 'service_updated', 'service_deleted')"
    );
    expect(migration).toContain("event.action <> 'service_deleted'");
    expect(migration).toContain("event.action <> 'doctor_profile_removed'");
    expect(migration).toContain("event.action <> 'guidance_deleted'");
    expect(migration).toContain('JOIN private.catalog_import_tombstones tombstone');
    expect(migration).toContain('event.created_at DESC, event.id DESC');
  });

  it('keeps doctor import identity independent of editable display names', () => {
    expect(migration).toContain('CREATE TABLE private.catalog_doctor_import_keys');
    expect(migration).toContain('import_key TEXT PRIMARY KEY');
    expect(migration).toContain('REFERENCES public.doctors(id) ON DELETE CASCADE');
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain(
      'REVOKE ALL ON private.catalog_doctor_import_keys FROM PUBLIC, anon, authenticated'
    );
    expect(migration).toContain("event.before_data->'doctor'->>'name'");
    expect(migration).toContain("event.after_data->'doctor'->>'name'");
    expect(migration).toContain('JOIN public.doctors doctor ON doctor.id = event.entity_id');
  });

  it('rejects redundant and overlapping active variant routes, including intersecting ages', () => {
    expect(migration).toContain('service_variants_nonredundant_scope_check');
    expect(migration).toContain('service_variants_reachable_age_rule_check');
    expect(migration).toContain('private.enforce_active_variant_route_nonoverlap');
    expect(migration).toContain("numrange(existing.min_age_years, existing.max_age_years, '[]')");
    expect(migration).toContain('pg_advisory_xact_lock');
    expect(migration).toContain('service_variants_active_route_nonoverlap');
    expect(migration).toContain('trg_service_variant_route_nonoverlap');
  });

  it('enforces a single offer target and immutable imported identity keys', () => {
    expect(migration).toContain('offers_single_target_check');
    expect(migration).toContain('num_nonnulls(service_id, category, department) <= 1');
    expect(migration).toContain('trg_service_variant_code_immutability');
    expect(migration).toContain('trg_offer_code_immutability');
  });

  it('synchronizes every existing department-bearing catalog source', () => {
    for (const source of [
      'private.catalog_services',
      'private.offers',
      'private.service_variants',
      'private.care_guidance_cards',
      'public.doctors',
    ]) {
      expect(migration).toContain(source);
    }
    expect(migration).toContain('INSERT INTO private.catalog_departments');
  });
});
