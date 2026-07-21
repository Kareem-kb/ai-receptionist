import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { PoolClient } from 'pg';
import { pool } from '@/platform/database/pool.js';
import { getClinicYmd } from '@/platform/time/clinic-time.js';
import { lockCatalogWrite } from '../catalog-write-lock.js';
import { isBlockingCatalogValidationCode } from '../catalog-runtime.js';
import { loadCatalogBundle } from './catalog.loader.js';
import { splitList, type CatalogBundle } from './catalog.import-schema.js';
import { validateCatalog } from './catalog.validation.js';

export const defaultCatalogDirectory = fileURLToPath(
  new URL('../../../../catalog/outpatient-v1/', import.meta.url)
);

export const blockingImportIssues = <T extends { code?: string; error_code?: string }>(
  issues: T[]
): T[] =>
  issues.filter((issue) => isBlockingCatalogValidationCode(issue.code ?? issue.error_code ?? ''));

const catalogDigest = async (directory: string): Promise<string> => {
  const filenames = (await readdir(directory))
    .filter((name) => name.endsWith('.tsv') || name === 'manifest.json')
    .sort();
  const hash = createHash('sha256');
  for (const filename of filenames) {
    hash.update(filename);
    hash.update(await readFile(resolve(directory, filename)));
  }
  return hash.digest('hex');
};

const doctorImportKey = (name: string): string => name.trim().toLocaleLowerCase('en');

export const resolveCatalogDoctor = async (
  client: PoolClient,
  doctorName: string,
  existingVariantCode?: string
): Promise<string | null> => {
  const importKey = doctorImportKey(doctorName);
  const mapped = await client.query<{ doctor_id: string }>(
    `SELECT doctor_id
     FROM private.catalog_doctor_import_keys
     WHERE import_key=$1`,
    [importKey]
  );
  if (mapped.rows[0]?.doctor_id) return mapped.rows[0].doctor_id;

  const existingVariant = existingVariantCode
    ? await client.query<{ doctor_id: string }>(
        `SELECT doctor_id
         FROM private.service_variants
         WHERE code=$1 AND doctor_id IS NOT NULL`,
        [existingVariantCode]
      )
    : undefined;
  const directoryDoctor = existingVariant?.rows[0]?.doctor_id
    ? undefined
    : await client.query<{ id: string }>(
        'SELECT id FROM public.doctors WHERE lower(btrim(name)) = $1 ORDER BY created_at LIMIT 1',
        [importKey]
      );
  const doctorId = existingVariant?.rows[0]?.doctor_id ?? directoryDoctor?.rows[0]?.id ?? null;
  if (!doctorId) return null;

  const savedImportKey = await client.query<{ doctor_id: string }>(
    `INSERT INTO private.catalog_doctor_import_keys (import_key, doctor_id)
     VALUES ($1,$2)
     ON CONFLICT (import_key) DO UPDATE SET doctor_id=EXCLUDED.doctor_id
     WHERE catalog_doctor_import_keys.doctor_id=EXCLUDED.doctor_id
     RETURNING doctor_id`,
    [importKey, doctorId]
  );
  if (!savedImportKey.rowCount) {
    throw new Error(`Doctor import identity is already reserved: ${doctorName}`);
  }
  return doctorId;
};

const loadServiceTombstones = async (client: PoolClient): Promise<Set<string>> => {
  const result = await client.query<{ entity_key: string }>(
    `SELECT entity_key
     FROM private.catalog_import_tombstones
     WHERE entity_type='service'`
  );
  return new Set(result.rows.map((row) => row.entity_key));
};

export const syncCatalogDepartments = async (
  client: PoolClient,
  catalog: CatalogBundle
): Promise<void> => {
  const names = new Set<string>();
  for (const service of catalog.services) if (service.department) names.add(service.department);
  for (const variant of catalog.variants) if (variant.department) names.add(variant.department);
  for (const offer of catalog.offers) if (offer.department) names.add(offer.department);
  for (const guidance of catalog.careGuidance)
    if (guidance.recommended_department) names.add(guidance.recommended_department);

  for (const name of names) {
    await client.query(
      `INSERT INTO private.catalog_departments (name_en, name_ar)
       SELECT $1,$1
       WHERE NOT EXISTS (
         SELECT 1 FROM private.catalog_departments
         WHERE lower(btrim(name_en)) = lower(btrim($1))
       )`,
      [name]
    );
  }
};

const serviceIds = async (
  client: PoolClient,
  catalog: CatalogBundle,
  tombstonedServiceCodes: Set<string>
): Promise<Map<string, string>> => {
  const ids = new Map<string, string>();
  for (const service of catalog.services) {
    if (tombstonedServiceCodes.has(service.code)) {
      const tombstoned = await client.query<{ id: string }>(
        `INSERT INTO private.catalog_services AS existing (
           code, nphies_code, loinc_code, name_en, name_ar, description_en, description_ar,
           category, department, unit, adult_applicable, pediatric_applicable, min_age_years,
           max_age_years, assessment_required, prescription_required, physician_order_required,
           safety_level, safety_notes_en, safety_notes_ar, status, source, approver, review_date,
           search_aliases_en, search_aliases_ar, metadata
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
           'retired','dashboard',$21,$22,$23,$24,$25
         )
         ON CONFLICT (code) DO UPDATE SET
           status='retired', source='dashboard',
           metadata=existing.metadata || '{"managed_by":"dashboard","tombstone":true}'::jsonb
         RETURNING id`,
        [
          service.code,
          service.nphies_code ?? null,
          service.loinc_code ?? null,
          service.name_en,
          service.name_ar,
          service.description_en,
          service.description_ar,
          service.category,
          service.department ?? null,
          service.unit,
          service.adult_applicable,
          service.pediatric_applicable,
          service.min_age_years ?? null,
          service.max_age_years ?? null,
          service.assessment_required,
          service.prescription_required,
          service.physician_order_required,
          service.safety_level,
          service.safety_notes_en,
          service.safety_notes_ar,
          service.approver ?? null,
          service.review_date ?? null,
          splitList(service.aliases_en),
          splitList(service.aliases_ar),
          JSON.stringify({
            catalog_version: catalog.version,
            managed_by: 'dashboard',
            tombstone: true,
          }),
        ]
      );
      ids.set(service.code, tombstoned.rows[0].id);
      continue;
    }
    const result = await client.query<{ id: string }>(
      `INSERT INTO private.catalog_services AS existing (
         code, nphies_code, loinc_code, name_en, name_ar, description_en, description_ar,
         category, department, unit, adult_applicable, pediatric_applicable, min_age_years,
         max_age_years, assessment_required, prescription_required, physician_order_required,
         safety_level, safety_notes_en, safety_notes_ar, status, source, approver, review_date,
         search_aliases_en, search_aliases_ar, metadata
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27
       )
       ON CONFLICT (code) DO UPDATE SET
         nphies_code=EXCLUDED.nphies_code, loinc_code=EXCLUDED.loinc_code,
         name_en=EXCLUDED.name_en, name_ar=EXCLUDED.name_ar,
         description_en=EXCLUDED.description_en, description_ar=EXCLUDED.description_ar,
         category=EXCLUDED.category, department=EXCLUDED.department, unit=EXCLUDED.unit,
         adult_applicable=EXCLUDED.adult_applicable, pediatric_applicable=EXCLUDED.pediatric_applicable,
         min_age_years=EXCLUDED.min_age_years, max_age_years=EXCLUDED.max_age_years,
         assessment_required=EXCLUDED.assessment_required,
         prescription_required=EXCLUDED.prescription_required,
         physician_order_required=EXCLUDED.physician_order_required,
         safety_level=EXCLUDED.safety_level, safety_notes_en=EXCLUDED.safety_notes_en,
         safety_notes_ar=EXCLUDED.safety_notes_ar, status=EXCLUDED.status, source=EXCLUDED.source,
         approver=EXCLUDED.approver, review_date=EXCLUDED.review_date,
         search_aliases_en=EXCLUDED.search_aliases_en, search_aliases_ar=EXCLUDED.search_aliases_ar,
         metadata=EXCLUDED.metadata
       WHERE existing.source <> 'dashboard'
         AND existing.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'
       RETURNING id`,
      [
        service.code,
        service.nphies_code ?? null,
        service.loinc_code ?? null,
        service.name_en,
        service.name_ar,
        service.description_en,
        service.description_ar,
        service.category,
        service.department ?? null,
        service.unit,
        service.adult_applicable,
        service.pediatric_applicable,
        service.min_age_years ?? null,
        service.max_age_years ?? null,
        service.assessment_required,
        service.prescription_required,
        service.physician_order_required,
        service.safety_level,
        service.safety_notes_en,
        service.safety_notes_ar,
        service.status,
        service.source,
        service.approver ?? null,
        service.review_date ?? null,
        splitList(service.aliases_en),
        splitList(service.aliases_ar),
        JSON.stringify({ catalog_version: catalog.version }),
      ]
    );
    const preserved = result.rows[0]?.id
      ? undefined
      : await client.query<{ id: string }>(
          'SELECT id FROM private.catalog_services WHERE code=$1',
          [service.code]
        );
    const id = result.rows[0]?.id ?? preserved?.rows[0]?.id;
    if (!id) throw new Error(`Unable to resolve catalog service ${service.code}.`);
    ids.set(service.code, id);
  }
  return ids;
};

const importVariants = async (
  client: PoolClient,
  catalog: CatalogBundle,
  services: Map<string, string>,
  tombstonedServiceCodes: Set<string>
): Promise<Map<string, string>> => {
  const ids = new Map<string, string>();
  for (const variant of catalog.variants) {
    if (tombstonedServiceCodes.has(variant.service_code)) {
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM private.service_variants WHERE code=$1',
        [variant.code]
      );
      if (existing.rows[0]?.id) ids.set(variant.code, existing.rows[0].id);
      continue;
    }
    const doctorId = variant.doctor_name
      ? await resolveCatalogDoctor(client, variant.doctor_name, variant.code)
      : null;
    if (variant.doctor_name && !doctorId)
      throw new Error(`Unknown doctor for ${variant.code}: ${variant.doctor_name}`);
    const result = await client.query<{ id: string }>(
      `INSERT INTO private.service_variants AS existing (
         service_id, code, scope_type, doctor_id, department, doctor_rank,
         adult_applicable, pediatric_applicable, min_age_years, max_age_years,
         name_en, name_ar, status, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (code) DO UPDATE SET
         service_id=EXCLUDED.service_id, scope_type=EXCLUDED.scope_type, doctor_id=EXCLUDED.doctor_id,
         department=EXCLUDED.department, doctor_rank=EXCLUDED.doctor_rank,
         adult_applicable=EXCLUDED.adult_applicable, pediatric_applicable=EXCLUDED.pediatric_applicable,
         min_age_years=EXCLUDED.min_age_years, max_age_years=EXCLUDED.max_age_years,
         name_en=EXCLUDED.name_en, name_ar=EXCLUDED.name_ar, status=EXCLUDED.status,
         metadata=EXCLUDED.metadata
       WHERE existing.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'
       RETURNING id`,
      [
        services.get(variant.service_code),
        variant.code,
        variant.scope_type,
        doctorId,
        variant.department ?? null,
        variant.doctor_rank ?? null,
        variant.adult_applicable ?? null,
        variant.pediatric_applicable ?? null,
        variant.min_age_years ?? null,
        variant.max_age_years ?? null,
        variant.name_en ?? null,
        variant.name_ar ?? null,
        variant.status,
        JSON.stringify({ catalog_version: catalog.version }),
      ]
    );
    const preserved = result.rows[0]?.id
      ? undefined
      : await client.query<{ id: string }>(
          'SELECT id FROM private.service_variants WHERE code=$1',
          [variant.code]
        );
    const id = result.rows[0]?.id ?? preserved?.rows[0]?.id;
    if (!id) throw new Error(`Unable to resolve service variant ${variant.code}.`);
    ids.set(variant.code, id);
  }
  return ids;
};

const priceGroupKey = (serviceId: string, variantId: string | null): string =>
  `${serviceId}/${variantId ?? 'base'}`;

const priceVersionKey = (serviceId: string, variantId: string | null, version: number): string =>
  `${priceGroupKey(serviceId, variantId)}/v${version}`;

export const importPrices = async (
  client: PoolClient,
  catalog: CatalogBundle,
  services: Map<string, string>,
  variants: Map<string, string>,
  tombstonedServiceCodes = new Set<string>()
): Promise<void> => {
  const dashboardPrices = await client.query<{
    service_id: string;
    variant_id: string | null;
    version: number;
    approval_status: 'draft' | 'approved' | 'retired';
  }>(
    `SELECT service_id::text, variant_id::text, version, approval_status
     FROM private.service_price_versions
     WHERE source = 'dashboard' OR metadata->>'managed_by' = 'dashboard'`
  );
  const dashboardGroups = new Set(
    dashboardPrices.rows
      .filter((price) => price.approval_status !== 'retired')
      .map((price) => priceGroupKey(price.service_id, price.variant_id))
  );
  const dashboardVersions = new Set(
    dashboardPrices.rows.map((price) =>
      priceVersionKey(price.service_id, price.variant_id, Number(price.version))
    )
  );

  for (const price of catalog.prices) {
    if (tombstonedServiceCodes.has(price.service_code)) continue;
    const serviceId = services.get(price.service_code);
    const mappedVariantId = price.variant_code ? variants.get(price.variant_code) : null;
    if (!serviceId) throw new Error(`Unknown price service: ${price.service_code}`);
    if (price.variant_code && !mappedVariantId)
      throw new Error(`Unknown price variant: ${price.variant_code}`);
    const variantId = mappedVariantId ?? null;
    if (
      dashboardGroups.has(priceGroupKey(serviceId, variantId)) ||
      dashboardVersions.has(priceVersionKey(serviceId, variantId, price.version))
    ) {
      continue;
    }

    const result = await client.query(
      `INSERT INTO private.service_price_versions AS existing (
         service_id, variant_id, version, price_type, amount_min, amount_max,
         insurance_note_en, insurance_note_ar, inclusions_en, inclusions_ar,
         exclusions_en, exclusions_ar, required_consumables_en, required_consumables_ar,
         effective_from, effective_to, source_kind, source, source_links, research_date,
         benchmark_median, approval_status, approver, review_date, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
       ON CONFLICT (service_id, variant_id, version) DO UPDATE SET
         effective_to=EXCLUDED.effective_to,
         approval_status=EXCLUDED.approval_status, approver=EXCLUDED.approver,
         review_date=EXCLUDED.review_date, metadata=EXCLUDED.metadata
       WHERE existing.price_type = EXCLUDED.price_type
         AND existing.source <> 'dashboard'
         AND existing.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'
         AND existing.amount_min IS NOT DISTINCT FROM EXCLUDED.amount_min
         AND existing.amount_max IS NOT DISTINCT FROM EXCLUDED.amount_max
         AND existing.insurance_note_en = EXCLUDED.insurance_note_en
         AND existing.insurance_note_ar = EXCLUDED.insurance_note_ar
         AND existing.inclusions_en = EXCLUDED.inclusions_en
         AND existing.inclusions_ar = EXCLUDED.inclusions_ar
         AND existing.exclusions_en = EXCLUDED.exclusions_en
         AND existing.exclusions_ar = EXCLUDED.exclusions_ar
         AND existing.required_consumables_en = EXCLUDED.required_consumables_en
         AND existing.required_consumables_ar = EXCLUDED.required_consumables_ar
         AND existing.effective_from = EXCLUDED.effective_from
         AND existing.source_kind = EXCLUDED.source_kind
         AND existing.source = EXCLUDED.source
         AND existing.source_links = EXCLUDED.source_links
         AND existing.research_date IS NOT DISTINCT FROM EXCLUDED.research_date
         AND existing.benchmark_median IS NOT DISTINCT FROM EXCLUDED.benchmark_median
       RETURNING id`,
      [
        serviceId,
        variantId,
        price.version,
        price.price_type,
        price.amount_min ?? null,
        price.amount_max ?? null,
        price.insurance_note_en,
        price.insurance_note_ar,
        splitList(price.inclusions_en),
        splitList(price.inclusions_ar),
        splitList(price.exclusions_en),
        splitList(price.exclusions_ar),
        splitList(price.required_consumables_en),
        splitList(price.required_consumables_ar),
        price.effective_from,
        price.effective_to ?? null,
        price.source_kind,
        price.source,
        splitList(price.source_links),
        price.research_date ?? null,
        price.benchmark_median ?? null,
        price.approval_status,
        price.approver ?? null,
        price.review_date ?? null,
        JSON.stringify({ catalog_version: catalog.version }),
      ]
    );
    if (!result.rowCount) {
      const key = `${price.service_code}/${price.variant_code ?? 'base'}/v${price.version}`;
      throw new Error(
        `Price version ${key} is dashboard-managed or has different immutable content. Add a new file version instead of overwriting history.`
      );
    }
  }
};

export const prepareCatalogSnapshot = async (client: PoolClient): Promise<void> => {
  // Reconcile only rows owned by a previous file import. Dashboard-managed rows
  // remain authoritative; dashboard-owned price groups keep their current imported
  // lifecycle rows and the file-price pass skips those groups explicitly.
  await client.query(
    `UPDATE private.catalog_services imported_service
     SET status = 'retired'
     WHERE status <> 'retired'
       AND imported_service.metadata ? 'catalog_version'
       AND imported_service.source <> 'dashboard'
       AND imported_service.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'
       AND NOT EXISTS (
         SELECT 1
         FROM private.service_price_versions dashboard_price
         WHERE dashboard_price.service_id = imported_service.id
           AND dashboard_price.approval_status <> 'retired'
           AND (
             dashboard_price.source = 'dashboard'
             OR dashboard_price.metadata->>'managed_by' = 'dashboard'
           )
       )`
  );
  await client.query(
    `UPDATE private.service_price_versions imported_price
     SET approval_status = 'retired'
     WHERE approval_status <> 'retired'
       AND imported_price.metadata ? 'catalog_version'
       AND imported_price.source <> 'dashboard'
       AND imported_price.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'
       AND NOT EXISTS (
         SELECT 1
         FROM private.service_price_versions dashboard_price
         WHERE dashboard_price.service_id = imported_price.service_id
           AND dashboard_price.variant_id IS NOT DISTINCT FROM imported_price.variant_id
           AND dashboard_price.approval_status <> 'retired'
           AND (
             dashboard_price.source = 'dashboard'
             OR dashboard_price.metadata->>'managed_by' = 'dashboard'
           )
       )`
  );
  await client.query(
    `UPDATE private.service_variants imported_variant
     SET status = 'retired'
     WHERE status <> 'retired'
       AND imported_variant.metadata ? 'catalog_version'
       AND imported_variant.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'
       AND NOT EXISTS (
         SELECT 1
         FROM private.service_price_versions dashboard_price
         WHERE dashboard_price.service_id = imported_variant.service_id
           AND dashboard_price.variant_id = imported_variant.id
           AND dashboard_price.approval_status <> 'retired'
           AND (
             dashboard_price.source = 'dashboard'
             OR dashboard_price.metadata->>'managed_by' = 'dashboard'
           )
       )`
  );
  await client.query(
    `UPDATE private.offers
     SET status = 'inactive'
     WHERE status NOT IN ('inactive', 'expired')
       AND source <> 'dashboard'`
  );
  await client.query(
    `UPDATE private.doctor_profiles
     SET status = 'inactive'
     WHERE status <> 'inactive'
       AND source <> 'dashboard'`
  );
  await client.query(
    `UPDATE private.care_guidance_cards
     SET status = 'retired'
     WHERE status <> 'retired'
       AND source <> 'dashboard'`
  );
  await client.query(
    `DELETE FROM private.package_components package_component
     USING private.catalog_services package
     WHERE package.id = package_component.package_service_id
       AND package_component.managed_by = 'catalog_import'
       AND package.metadata ? 'catalog_version'
       AND package.source <> 'dashboard'
       AND package.metadata->>'managed_by' IS DISTINCT FROM 'dashboard'`
  );
};

const importPackageComponents = async (
  client: PoolClient,
  catalog: CatalogBundle,
  services: Map<string, string>,
  tombstonedServiceCodes: Set<string>
): Promise<void> => {
  for (const component of catalog.packageComponents) {
    if (
      tombstonedServiceCodes.has(component.package_code) ||
      tombstonedServiceCodes.has(component.component_code)
    ) {
      continue;
    }
    await client.query(
      `INSERT INTO private.package_components AS existing (
         package_service_id, component_service_id, quantity, notes_en, notes_ar, managed_by
       )
       SELECT $1,$2,$3,$4,$5,'catalog_import'
       WHERE NOT EXISTS (
         SELECT 1
         FROM private.catalog_services package
         WHERE package.id = $1
           AND (
             package.source = 'dashboard'
             OR package.metadata->>'managed_by' = 'dashboard'
           )
       )
       ON CONFLICT (package_service_id, component_service_id) DO UPDATE SET
         quantity=EXCLUDED.quantity, notes_en=EXCLUDED.notes_en, notes_ar=EXCLUDED.notes_ar,
         managed_by=EXCLUDED.managed_by
       WHERE existing.managed_by <> 'dashboard'`,
      [
        services.get(component.package_code),
        services.get(component.component_code),
        component.quantity,
        component.notes_en,
        component.notes_ar,
      ]
    );
  }
};

const importOffers = async (
  client: PoolClient,
  catalog: CatalogBundle,
  services: Map<string, string>,
  tombstonedServiceCodes: Set<string>
): Promise<void> => {
  for (const offer of catalog.offers) {
    if (offer.service_code && tombstonedServiceCodes.has(offer.service_code)) continue;
    const serviceId = offer.service_code ? services.get(offer.service_code) : null;
    const category = serviceId ? null : (offer.category ?? null);
    const department = serviceId || category ? null : (offer.department ?? null);
    await client.query(
      `INSERT INTO private.offers AS existing (
         code, name_en, name_ar, description_en, description_ar, service_id, category,
         department, discount_type, discount_value, currency, eligibility, starts_at,
         ends_at, priority, status, source, approver, review_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (code) DO UPDATE SET
         name_en=EXCLUDED.name_en, name_ar=EXCLUDED.name_ar,
         description_en=EXCLUDED.description_en, description_ar=EXCLUDED.description_ar,
         service_id=EXCLUDED.service_id, category=EXCLUDED.category, department=EXCLUDED.department,
         discount_type=EXCLUDED.discount_type, discount_value=EXCLUDED.discount_value,
         currency=EXCLUDED.currency, eligibility=EXCLUDED.eligibility, starts_at=EXCLUDED.starts_at,
         ends_at=EXCLUDED.ends_at, priority=EXCLUDED.priority, status=EXCLUDED.status,
         source=EXCLUDED.source, approver=EXCLUDED.approver, review_date=EXCLUDED.review_date
       WHERE existing.source <> 'dashboard'`,
      [
        offer.code,
        offer.name_en,
        offer.name_ar,
        offer.description_en,
        offer.description_ar,
        serviceId,
        category,
        department,
        offer.discount_type,
        offer.discount_value ?? null,
        offer.discount_type === 'informational' ? null : 'SAR',
        offer.eligibility_json,
        offer.starts_at,
        offer.ends_at ?? null,
        offer.priority,
        offer.status,
        offer.source,
        offer.approver ?? null,
        offer.review_date ?? null,
      ]
    );
  }
};

const importDoctorProfiles = async (client: PoolClient, catalog: CatalogBundle): Promise<void> => {
  for (const profile of catalog.doctorProfiles) {
    const doctorId = await resolveCatalogDoctor(client, profile.doctor_name);
    if (!doctorId) throw new Error(`Unknown doctor profile: ${profile.doctor_name}`);
    const tombstone = await client.query(
      `SELECT 1 FROM private.catalog_import_tombstones
       WHERE entity_type='doctor_profile' AND entity_key=$1`,
      [doctorId]
    );
    if (tombstone.rowCount) continue;
    await client.query(
      `INSERT INTO private.doctor_profiles AS existing (
         doctor_id, name_ar, biography_en, biography_ar, expertise_en, expertise_ar,
         symptom_keywords_en, symptom_keywords_ar, age_groups, status, source, approver, review_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (doctor_id) DO UPDATE SET
         name_ar=EXCLUDED.name_ar, biography_en=EXCLUDED.biography_en, biography_ar=EXCLUDED.biography_ar,
         expertise_en=EXCLUDED.expertise_en, expertise_ar=EXCLUDED.expertise_ar,
         symptom_keywords_en=EXCLUDED.symptom_keywords_en,
         symptom_keywords_ar=EXCLUDED.symptom_keywords_ar,
         age_groups=EXCLUDED.age_groups, status=EXCLUDED.status, source=EXCLUDED.source,
         approver=EXCLUDED.approver, review_date=EXCLUDED.review_date
       WHERE existing.source <> 'dashboard'`,
      [
        doctorId,
        profile.name_ar,
        profile.biography_en,
        profile.biography_ar,
        splitList(profile.expertise_en),
        splitList(profile.expertise_ar),
        splitList(profile.symptom_keywords_en),
        splitList(profile.symptom_keywords_ar),
        splitList(profile.age_groups),
        profile.status,
        profile.source,
        profile.approver ?? null,
        profile.review_date ?? null,
      ]
    );
  }
};

const importCareGuidance = async (client: PoolClient, catalog: CatalogBundle): Promise<void> => {
  for (const card of catalog.careGuidance) {
    const tombstone = await client.query(
      `SELECT 1 FROM private.catalog_import_tombstones
       WHERE entity_type='care_guidance' AND entity_key=$1`,
      [card.code]
    );
    if (tombstone.rowCount) continue;
    await client.query(
      `INSERT INTO private.care_guidance_cards AS existing (
         code, topic_en, topic_ar, symptom_keywords_en, symptom_keywords_ar,
         red_flags_en, red_flags_ar, comfort_guidance_en, comfort_guidance_ar,
         recommended_department, safety_level, escalation_en, escalation_ar,
         status, source, clinical_approver, review_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (code) DO UPDATE SET
         topic_en=EXCLUDED.topic_en, topic_ar=EXCLUDED.topic_ar,
         symptom_keywords_en=EXCLUDED.symptom_keywords_en,
         symptom_keywords_ar=EXCLUDED.symptom_keywords_ar,
         red_flags_en=EXCLUDED.red_flags_en, red_flags_ar=EXCLUDED.red_flags_ar,
         comfort_guidance_en=EXCLUDED.comfort_guidance_en,
         comfort_guidance_ar=EXCLUDED.comfort_guidance_ar,
         recommended_department=EXCLUDED.recommended_department,
         safety_level=EXCLUDED.safety_level, escalation_en=EXCLUDED.escalation_en,
         escalation_ar=EXCLUDED.escalation_ar, status=EXCLUDED.status,
         source=EXCLUDED.source, clinical_approver=EXCLUDED.clinical_approver,
         review_date=EXCLUDED.review_date
       WHERE existing.source <> 'dashboard'`,
      [
        card.code,
        card.topic_en,
        card.topic_ar,
        splitList(card.symptom_keywords_en),
        splitList(card.symptom_keywords_ar),
        splitList(card.red_flags_en),
        splitList(card.red_flags_ar),
        splitList(card.comfort_guidance_en),
        splitList(card.comfort_guidance_ar),
        card.recommended_department ?? null,
        card.safety_level,
        card.escalation_en,
        card.escalation_ar,
        card.status,
        card.source,
        card.clinical_approver ?? null,
        card.review_date ?? null,
      ]
    );
  }
};

export const importOutpatientCatalog = async (directory = defaultCatalogDirectory) => {
  const catalog = await loadCatalogBundle(directory);
  const clinicDate = getClinicYmd();
  const issues = blockingImportIssues(validateCatalog(catalog, clinicDate));
  if (issues.length)
    throw new Error(
      `Catalog validation failed:\n${issues.map((issue) => `${issue.code} ${issue.entity}: ${issue.detail}`).join('\n')}`
    );
  const digest = await catalogDigest(directory);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const existing = await client.query<{ source_sha256: string }>(
      'SELECT source_sha256 FROM private.catalog_imports WHERE catalog_version = $1',
      [catalog.version]
    );
    if (existing.rowCount) {
      if (existing.rows[0].source_sha256 !== digest) {
        throw new Error(
          `Catalog ${catalog.version} was already imported with different content. Increment the manifest version.`
        );
      }
      await client.query('ROLLBACK');
      return { status: 'unchanged' as const, version: catalog.version };
    }

    await syncCatalogDepartments(client, catalog);
    const tombstonedServiceCodes = await loadServiceTombstones(client);
    await prepareCatalogSnapshot(client);
    const services = await serviceIds(client, catalog, tombstonedServiceCodes);
    const variants = await importVariants(client, catalog, services, tombstonedServiceCodes);
    await importPrices(client, catalog, services, variants, tombstonedServiceCodes);
    await importPackageComponents(client, catalog, services, tombstonedServiceCodes);
    await importOffers(client, catalog, services, tombstonedServiceCodes);
    await importDoctorProfiles(client, catalog);
    await importCareGuidance(client, catalog);

    const databaseIssues = await client.query<{
      error_code: string;
      entity_code: string;
      detail: string;
    }>('SELECT * FROM private.validate_outpatient_catalog($1::date)', [clinicDate]);
    const blockingDatabaseIssues = blockingImportIssues(databaseIssues.rows);
    if (blockingDatabaseIssues.length) {
      throw new Error(
        `Database catalog validation failed:\n${blockingDatabaseIssues.map((issue) => `${issue.error_code} ${issue.entity_code}: ${issue.detail}`).join('\n')}`
      );
    }

    const rowCounts = {
      services: catalog.services.length,
      variants: catalog.variants.length,
      prices: catalog.prices.length,
      packageComponents: catalog.packageComponents.length,
      offers: catalog.offers.length,
      doctorProfiles: catalog.doctorProfiles.length,
      careGuidance: catalog.careGuidance.length,
    };
    await client.query(
      `INSERT INTO private.catalog_imports (catalog_version, source_sha256, imported_by, row_counts)
       VALUES ($1,$2,$3,$4)`,
      [
        catalog.version,
        digest,
        process.env.CATALOG_IMPORTED_BY || 'catalog-importer',
        JSON.stringify(rowCounts),
      ]
    );
    await client.query('COMMIT');
    return { status: 'imported' as const, version: catalog.version, rowCounts };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await importOutpatientCatalog(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
  await pool.end();
}
