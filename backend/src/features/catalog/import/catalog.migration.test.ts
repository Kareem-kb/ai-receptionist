import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260714190240_outpatient_catalog_v2.sql',
    import.meta.url
  ),
  'utf8'
);
const importer = await readFile(new URL('./catalog.importer.ts', import.meta.url), 'utf8');
const compactImporter = importer.replace(/\s+/g, ' ');
const guidanceMigration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260719180552_catalog_guidance_crud_audit.sql',
    import.meta.url
  ),
  'utf8'
);
const clinicalCommands = await readFile(
  new URL('../admin/clinical.commands.ts', import.meta.url),
  'utf8'
);
const compactClinicalCommands = clinicalCommands.replace(/\s+/g, ' ');
const servicesCommands = await readFile(
  new URL('../admin/services.commands.ts', import.meta.url),
  'utf8'
);
const pricingCommands = await readFile(
  new URL('../admin/pricing.commands.ts', import.meta.url),
  'utf8'
);
const departmentsCommands = await readFile(
  new URL('../admin/departments.commands.ts', import.meta.url),
  'utf8'
);
const variantsCommands = await readFile(
  new URL('../admin/variants.commands.ts', import.meta.url),
  'utf8'
);
const compactServicesCommands = servicesCommands.replace(/\s+/g, ' ');
const compactPricingCommands = pricingCommands.replace(/\s+/g, ' ');
const compactDepartmentsCommands = departmentsCommands.replace(/\s+/g, ' ');
const compactVariantsCommands = variantsCommands.replace(/\s+/g, ' ');
const tombstoneMigration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260721141000_catalog_import_tombstones.sql',
    import.meta.url
  ),
  'utf8'
);
const adminIntegrityMigration = await readFile(
  new URL(
    '../../../../supabase/migrations/20260721152019_catalog_admin_integrity.sql',
    import.meta.url
  ),
  'utf8'
);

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
    expect(migration).toContain(
      'Price version content is immutable; insert a new version instead.'
    );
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

  it('reconciles only omitted import-owned rows into non-quotable lifecycle states', () => {
    expect(compactImporter).toContain(
      "UPDATE private.catalog_services imported_service SET status = 'retired'"
    );
    expect(compactImporter).toContain(
      "UPDATE private.service_price_versions imported_price SET approval_status = 'retired'"
    );
    expect(compactImporter).toContain("UPDATE private.offers SET status = 'inactive'");
    expect(compactImporter).toContain("UPDATE private.care_guidance_cards SET status = 'retired'");
    expect(compactImporter).toContain("metadata ? 'catalog_version'");
    expect(compactImporter).toContain("metadata->>'managed_by' IS DISTINCT FROM 'dashboard'");
    expect(compactImporter).toContain("source <> 'dashboard'");
    expect(compactImporter).toContain('DELETE FROM private.package_components package_component');
    expect(compactImporter).toContain('package.metadata');
    expect(
      compactImporter.indexOf(
        "UPDATE private.service_price_versions imported_price SET approval_status = 'retired'"
      )
    ).toBeLessThan(
      compactImporter.indexOf(
        "UPDATE private.service_variants imported_variant SET status = 'retired'"
      )
    );
    expect(compactImporter.indexOf('await prepareCatalogSnapshot(client)')).toBeLessThan(
      compactImporter.indexOf('const services = await serviceIds(')
    );
  });

  it('preserves dashboard-owned rows when an import reuses the same natural key', () => {
    for (const table of ['catalog_services', 'offers', 'doctor_profiles', 'care_guidance_cards']) {
      expect(compactImporter).toContain(`INSERT INTO private.${table} AS existing`);
    }
    expect(compactImporter).toContain("WHERE existing.source <> 'dashboard'");
    expect(compactImporter).toContain(
      "existing.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'"
    );
    expect(compactImporter).toContain(
      "WHERE source = 'dashboard' OR metadata->>'managed_by' = 'dashboard'"
    );
    expect(compactImporter).toContain("package_component.managed_by = 'catalog_import'");
    expect(compactImporter).toContain("WHERE existing.managed_by <> 'dashboard'");
  });

  it('marks dashboard edits as dashboard-owned before later imports', () => {
    expect(compactServicesCommands).toContain(
      'source=\'dashboard\', metadata=metadata || \'{"managed_by":"dashboard"}\'::jsonb'
    );
    expect(compactServicesCommands).toContain(
      "notes_ar, managed_by ) VALUES ($1,$2,$3,$4,$5,'dashboard')"
    );
    expect(compactPricingCommands).toContain(
      'metadata=metadata || \'{"managed_by":"dashboard"}\'::jsonb'
    );
    expect(compactClinicalCommands).toContain("source='dashboard'");
    expect(compactDepartmentsCommands).toContain("error: 'department_rename_in_use'");
    expect(compactDepartmentsCommands).toContain(
      'SELECT 1 FROM private.service_variants WHERE department=$1'
    );
    expect(compactDepartmentsCommands).toContain(
      'SELECT 1 FROM private.care_guidance_cards WHERE recommended_department=$1'
    );
    expect(compactDepartmentsCommands).not.toContain(
      'UPDATE private.care_guidance_cards SET recommended_department'
    );
    expect(compactVariantsCommands).toContain(
      'metadata=metadata || \'{"managed_by":"dashboard"}\'::jsonb'
    );
    expect(compactVariantsCommands).toContain('\'{"managed_by":"dashboard"}\'::jsonb');
    expect(tombstoneMigration).toContain("'service', 'variant', 'price'");
    expect(tombstoneMigration).toContain("'variant_created', 'variant_updated'");
  });

  it('does not resurrect catalog rows explicitly removed by an admin', () => {
    expect(tombstoneMigration).toContain('private.catalog_import_tombstones');
    expect(compactServicesCommands).toContain('"tombstone":true');
    expect(compactClinicalCommands).toContain("VALUES ('doctor_profile', $1, $2)");
    expect(compactClinicalCommands).toContain("VALUES ('care_guidance', $1, $2)");
    expect(compactImporter).toContain("entity_type='doctor_profile' AND entity_key=$1");
    expect(compactImporter).toContain("entity_type='care_guidance' AND entity_key=$1");
    expect(adminIntegrityMigration).toContain("'service', 'doctor_profile', 'care_guidance'");
    expect(adminIntegrityMigration).toContain("event.action = 'service_deleted'");
    expect(compactServicesCommands).toContain("VALUES ('service', $1, $2)");
  });

  it('retires services and their active commercial dependents without deleting history', () => {
    expect(compactServicesCommands).toContain(
      "UPDATE private.service_price_versions SET approval_status='retired'"
    );
    expect(compactServicesCommands).toContain(
      "UPDATE private.service_variants SET status='retired'"
    );
    expect(compactServicesCommands).toContain('UPDATE private.offers');
    expect(compactServicesCommands).toContain(
      `metadata=metadata || '{"managed_by":"dashboard","tombstone":true}'::jsonb`
    );
    expect(compactServicesCommands).not.toContain(
      'DELETE FROM private.catalog_services WHERE id = $1'
    );
    expect(
      compactServicesCommands.indexOf(
        "UPDATE private.service_price_versions SET approval_status='retired'"
      )
    ).toBeLessThan(
      compactServicesCommands.indexOf("UPDATE private.service_variants SET status='retired'")
    );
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

  it('keeps patient-facing care guidance draft until a clinical approver publishes it', () => {
    expect(importer).toContain('card.status');
    expect(importer).not.toContain("card.clinical_approver ?? 'catalog_import'");
    expect(guidanceMigration).not.toContain("SET status = 'approved'");
    expect(clinicalCommands).toContain(
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'draft'"
    );
    expect(compactClinicalCommands).toContain(
      "status='draft', source='dashboard', clinical_approver=NULL"
    );
    expect(clinicalCommands).toContain("'/catalog/guidance/:id/status'");
    expect(clinicalCommands).toContain('requireClinicalApprover');
  });
});
