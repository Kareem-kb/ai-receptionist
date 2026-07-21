import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260721125921_catalog_price_integrity.sql',
    import.meta.url
  ),
  'utf8'
);

describe('catalog price-integrity migration contract', () => {
  it('requires every selected variant to belong to the priced service', () => {
    expect(migration).toContain('UNIQUE (service_id, id)');
    expect(migration).toContain('FOREIGN KEY (service_id, variant_id)');
    expect(migration).toContain('REFERENCES private.service_variants(service_id, id)');
    expect(migration).toContain('VALIDATE CONSTRAINT service_price_versions_service_variant_fk');
  });

  it('requires age-scoped variants to select an applicable age group', () => {
    expect(migration).toContain('service_variants_age_scope_applicability_check');
    expect(migration).toContain("scope_type <> 'age'");
    expect(migration).toContain('adult_applicable IS TRUE');
    expect(migration).toContain('pediatric_applicable IS TRUE');
    expect(migration).toContain(
      'VALIDATE CONSTRAINT service_variants_age_scope_applicability_check'
    );
  });

  it('requires approval metadata and validates existing rows', () => {
    expect(migration).toContain('service_price_versions_approved_metadata_check');
    expect(migration).toContain("approval_status <> 'approved'");
    expect(migration).toContain("NULLIF(btrim(approver), '') IS NOT NULL");
    expect(migration).toContain(
      'VALIDATE CONSTRAINT service_price_versions_approved_metadata_check'
    );
  });

  it('serializes price groups and rejects overlapping approved periods', () => {
    expect(migration).toContain("'catalog-price:' || NEW.service_id::text");
    expect(migration).toContain('pg_advisory_xact_lock');
    expect(migration).toContain("approval_status = 'approved'");
    expect(migration).toContain('daterange(existing.effective_from, existing.effective_to');
    expect(migration).toContain("ERRCODE = 'exclusion_violation'");
    expect(migration).toContain('trg_service_price_approved_integrity');
    expect(migration).toContain('CREATE EXTENSION IF NOT EXISTS btree_gist');
    expect(migration).toContain('service_price_versions_no_approved_overlap');
    expect(migration).toContain('EXCLUDE USING gist');
  });

  it('rejects inactive price variants and excludes them from catalog readiness', () => {
    expect(migration).toContain("variant.status = 'active'");
    expect(migration).toContain(
      'Approved clinic prices may reference only active service variants.'
    );
    expect(migration).toContain('private.enforce_variant_price_integrity');
    expect(migration).toContain('trg_service_variant_price_integrity');
    expect(migration).toContain("NEW.status IN ('inactive', 'retired')");
    expect(migration).toContain("'catalog-price:' || NEW.service_id::text || ':' || NEW.id::text");
    expect(migration).toContain("price.effective_to >= (now() AT TIME ZONE 'Asia/Riyadh')::date");
    expect(migration).toContain('approved_price_inactive_variant');
    expect(migration).toContain("price.variant_id IS NULL OR variant.status = 'active'");
  });

  it('keeps priced variant routing semantics immutable', () => {
    expect(migration).toContain('private.enforce_priced_variant_routing_immutability');
    expect(migration).toContain('trg_priced_variant_routing_immutability');
    for (const field of [
      'service_id',
      'code',
      'scope_type',
      'doctor_id',
      'department',
      'doctor_rank',
      'adult_applicable',
      'pediatric_applicable',
      'min_age_years',
      'max_age_years',
    ]) {
      expect(migration).toContain(`NEW.${field} IS DISTINCT FROM OLD.${field}`);
    }
    expect(migration).toContain('WHERE price.variant_id = OLD.id');
    expect(migration).toContain(
      'Priced service variant routing fields are immutable; create a new variant instead.'
    );
  });

  it('constrains percentage offers to a meaningful valid range', () => {
    expect(migration).toContain('offers_percentage_discount_bounds_check');
    expect(migration).toContain('discount_value > 0 AND discount_value <= 100');
  });

  it('tracks package-component ownership for import reconciliation', () => {
    expect(migration).toContain('ALTER TABLE private.package_components');
    expect(migration).toContain('ADD COLUMN managed_by TEXT NOT NULL');
    expect(migration).toContain("managed_by IN ('catalog_import', 'dashboard')");
    expect(migration).toContain("SET managed_by = 'dashboard'");
  });
});
