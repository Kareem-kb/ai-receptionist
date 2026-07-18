import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL('../../../../supabase/migrations/20260714190240_outpatient_catalog_v2.sql', import.meta.url),
  'utf8',
);
const importer = await readFile(new URL('./catalog.importer.ts', import.meta.url), 'utf8');

describe('outpatient catalog migration contract', () => {
  it.each([
    'catalog_imports',
    'catalog_services',
    'service_variants',
    'service_price_versions',
    'package_components',
    'offers',
    'doctor_profiles',
    'care_guidance_cards',
    'catalog_change_events',
  ])('creates and protects private.%s', (table) => {
    expect(migration).toContain(`CREATE TABLE private.${table}`);
    expect(migration).toContain(`'${table}'`);
  });

  it('keeps nullable base-service prices idempotently unique', () => {
    expect(migration).toContain('UNIQUE NULLS NOT DISTINCT (service_id, variant_id, version)');
  });

  it('enforces immutable price-version content while allowing lifecycle retirement', () => {
    expect(migration).toContain('private.enforce_price_version_immutability');
    expect(migration).toContain('Price version content is immutable; insert a new version instead.');
    expect(migration).toContain('trg_service_price_immutability');
    expect(importer).toContain('different immutable content');
    expect(importer).not.toContain('price_type=EXCLUDED.price_type');
  });

  it('keeps import and dashboard audit history append-only', () => {
    expect(migration).toContain('private.reject_catalog_history_mutation');
    expect(migration).toContain('trg_catalog_imports_append_only');
    expect(migration).toContain('trg_catalog_change_events_append_only');
  });

  it('indexes foreign-key columns used by joins and cascade checks', () => {
    expect(migration).toContain('service_variants_doctor_id_idx');
    expect(migration).toContain('service_price_versions_variant_id_idx');
    expect(migration).toContain('package_components_component_service_id_idx');
    expect(migration).toContain('offers_service_id_idx');
  });

  it('reconciles omitted catalog rows into non-quotable lifecycle states', () => {
    expect(importer).toContain("UPDATE private.catalog_services SET status = 'retired'");
    expect(importer).toContain("UPDATE private.service_price_versions SET approval_status = 'retired'");
    expect(importer).toContain("UPDATE private.offers SET status = 'inactive'");
    expect(importer).toContain("UPDATE private.care_guidance_cards SET status = 'retired'");
    expect(importer).toContain('DELETE FROM private.package_components');
    expect(importer.indexOf('await prepareCatalogSnapshot(client)'))
      .toBeLessThan(importer.indexOf('const services = await serviceIds(client, catalog)'));
  });

  it('provides server-side catalog validation and blocks public roles', () => {
    expect(migration).toContain('private.validate_outpatient_catalog');
    expect(migration).toContain('active_service_missing_price');
    expect(migration).toContain('expired_active_offer');
    expect(migration).toContain('overlapping_current_prices');
    expect(migration).toContain('package_inactive_component');
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated');
  });
});
