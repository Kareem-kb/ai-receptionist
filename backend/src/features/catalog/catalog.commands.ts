import { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import type { ZodError } from 'zod';
import { pool } from '@/platform/database/pool.js';
import {
  authenticatedRole,
  authenticatedUser,
  requireAdmin,
  requireClinicalApprover,
} from '@/platform/auth/auth.middleware.js';

import {
  catalogOfferSchema,
  catalogPriceCreateSchema,
  catalogServiceCreateSchema,
  catalogServiceUpdateSchema,
  doctorProfileSchema,
  guidanceApprovalSchema,
  packageComponentsSchema,
  priceStatusSchema,
} from './catalog.schemas.js';

export const catalogCommandsRouter = Router();

const userContext = (req: Request) => {
  const user = authenticatedUser(req);
  return {
    id: user?.id ?? '',
    email: user?.email ?? null,
    role: authenticatedRole(req) === 'clinician' ? 'clinician' as const : 'admin' as const,
  };
};

const firstIssue = (error: ZodError) => error.issues[0]?.message ?? 'Invalid catalog data.';

const auditChange = async (
  client: PoolClient,
  req: Request,
  event: {
    entityType: 'service' | 'price' | 'offer' | 'doctor_profile' | 'care_guidance' | 'package';
    entityId?: string | null;
    entityCode: string;
    action: string;
    before?: unknown;
    after?: unknown;
    notes?: string;
  },
) => {
  const actor = userContext(req);
  await client.query(
    `INSERT INTO private.catalog_change_events (
       entity_type, entity_id, entity_code, action, actor_user_id, actor_role,
       actor_email, before_data, after_data, notes
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      event.entityType, event.entityId ?? null, event.entityCode, event.action,
      actor.id, actor.role, actor.email,
      event.before ? JSON.stringify(event.before) : null,
      event.after ? JSON.stringify(event.after) : null,
      event.notes ?? null,
    ],
  );
};

const databaseValidation = async (client: PoolClient) => {
  const result = await client.query<{ error_code: string; entity_code: string; detail: string }>(
    'SELECT * FROM private.validate_outpatient_catalog(CURRENT_DATE)',
  );
  return result.rows.map((row) => ({ code: row.error_code, entity: row.entity_code, detail: row.detail }));
};

const rollbackValidation = async (client: PoolClient, res: Response, issues: unknown[]) => {
  await client.query('ROLLBACK');
  res.status(409).json({ error: 'Catalog validation failed.', issues });
};

catalogCommandsRouter.post('/catalog/services', requireAdmin, async (req, res) => {
  const parsed = catalogServiceCreateSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { code, service: value } = parsed.data;
    const actor = userContext(req);
    const created = await client.query(
      `INSERT INTO private.catalog_services (
        code, nphies_code, loinc_code, name_en, name_ar, description_en, description_ar,
        category, department, unit, adult_applicable, pediatric_applicable,
        min_age_years, max_age_years, assessment_required, prescription_required,
        physician_order_required, safety_level, safety_notes_en, safety_notes_ar,
        status, source, approver, review_date, search_aliases_en, search_aliases_ar, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
        'dashboard',$22,$23,'{}','{}','{"managed_by":"dashboard"}'::jsonb)
       RETURNING *`,
      [
        code, value.nphiesCode, value.loincCode, value.nameEn, value.nameAr,
        value.descriptionEn, value.descriptionAr, value.category, value.department,
        value.unit, value.adultApplicable, value.pediatricApplicable,
        value.minAgeYears, value.maxAgeYears, value.assessmentRequired,
        value.prescriptionRequired, value.physicianOrderRequired, value.safetyLevel,
        value.safetyNotesEn, value.safetyNotesAr, value.status,
        actor.email ?? actor.id, value.reviewDate,
      ],
    );
    await auditChange(client, req, {
      entityType: 'service', entityId: created.rows[0].id, entityCode: code,
      action: 'service_created', after: created.rows[0],
    });
    await client.query('COMMIT');
    res.status(201).json({ status: 'created', id: created.rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string };
    if (databaseError.code === '23505') return void res.status(409).json({ error: 'Service code already exists.' });
    console.error('Failed to create catalog service:', error);
    res.status(500).json({ error: 'Failed to create catalog service.' });
  } finally {
    client.release();
  }
});

catalogCommandsRouter.patch('/catalog/services/:id', requireAdmin, async (req, res) => {
  const parsed = catalogServiceUpdateSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await client.query('SELECT * FROM private.catalog_services WHERE id = $1 FOR UPDATE', [id]);
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Catalog service not found.' });
    }
    const value = parsed.data;
    const actor = userContext(req);
    const updated = await client.query(
      `UPDATE private.catalog_services SET
        nphies_code=$2, loinc_code=$3, name_en=$4, name_ar=$5,
        description_en=$6, description_ar=$7, category=$8, department=$9,
        unit=$10, adult_applicable=$11, pediatric_applicable=$12,
        min_age_years=$13, max_age_years=$14, assessment_required=$15,
        prescription_required=$16, physician_order_required=$17,
        safety_level=$18, safety_notes_en=$19, safety_notes_ar=$20,
        status=$21, approver=$22, review_date=$23
       WHERE id=$1 RETURNING *`,
      [
        id, value.nphiesCode, value.loincCode, value.nameEn, value.nameAr,
        value.descriptionEn, value.descriptionAr, value.category, value.department,
        value.unit, value.adultApplicable, value.pediatricApplicable,
        value.minAgeYears, value.maxAgeYears, value.assessmentRequired,
        value.prescriptionRequired, value.physicianOrderRequired,
        value.safetyLevel, value.safetyNotesEn, value.safetyNotesAr,
        value.status, actor.email ?? actor.id, value.reviewDate,
      ],
    );
    const issues = await databaseValidation(client);
    if (issues.length) return void await rollbackValidation(client, res, issues);
    await auditChange(client, req, {
      entityType: 'service', entityId: id, entityCode: before.rows[0].code,
      action: 'service_updated', before: before.rows[0], after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: 'updated' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to update catalog service:', error);
    res.status(500).json({ error: 'Failed to update catalog service.' });
  } finally {
    client.release();
  }
});

const scheduleApprovedPrice = async (
  client: PoolClient,
  serviceId: string,
  variantId: string | null,
  effectiveFrom: string,
  excludeId: string | null,
) => {
  const today = new Date().toISOString().slice(0, 10);
  if (effectiveFrom > today) {
    await client.query(
      `UPDATE private.service_price_versions
       SET effective_to = ($3::date - 1)
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid
         AND approval_status='approved' AND source_kind='clinic'
         AND effective_from < $3::date
         AND (effective_to IS NULL OR effective_to >= $3::date)
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [serviceId, variantId, effectiveFrom, excludeId],
    );
    await client.query(
      `UPDATE private.service_price_versions SET approval_status='retired'
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid
         AND approval_status='approved' AND source_kind='clinic'
         AND effective_from >= $3::date
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [serviceId, variantId, effectiveFrom, excludeId],
    );
  } else {
    await client.query(
      `UPDATE private.service_price_versions SET approval_status='retired'
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid
         AND approval_status='approved' AND source_kind='clinic'
         AND (effective_to IS NULL OR effective_to >= $3::date)
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [serviceId, variantId, effectiveFrom, excludeId],
    );
  }
};

catalogCommandsRouter.post('/catalog/services/:id/prices', requireAdmin, async (req, res) => {
  const parsed = catalogPriceCreateSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const service = await client.query<{ code: string }>('SELECT code FROM private.catalog_services WHERE id=$1 FOR UPDATE', [id]);
    if (!service.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Catalog service not found.' });
    }
    const value = parsed.data;
    if (value.variantId) {
      const variant = await client.query('SELECT id FROM private.service_variants WHERE id=$1 AND service_id=$2', [value.variantId, id]);
      if (!variant.rowCount) {
        await client.query('ROLLBACK');
        return void res.status(400).json({ error: 'The selected variant does not belong to this service.' });
      }
    }
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('catalog-price:' || $1 || ':' || COALESCE($2, 'base'), 0))`, [id, value.variantId]);
    const version = await client.query<{ next_version: number }>(
      `SELECT COALESCE(MAX(version), 0)::int + 1 AS next_version
       FROM private.service_price_versions
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid`,
      [id, value.variantId],
    );
    if (value.approvalStatus === 'approved') {
      await scheduleApprovedPrice(client, id, value.variantId, value.effectiveFrom, null);
    }
    const actor = userContext(req);
    const created = await client.query(
      `INSERT INTO private.service_price_versions (
        service_id, variant_id, version, price_type, amount_min, amount_max,
        insurance_note_en, insurance_note_ar, inclusions_en, inclusions_ar,
        exclusions_en, exclusions_ar, required_consumables_en, required_consumables_ar,
        effective_from, effective_to, source_kind, source, approval_status, approver, review_date, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'clinic','dashboard',$17,$18,$19,$20)
       RETURNING *`,
      [
        id, value.variantId, version.rows[0].next_version, value.priceType,
        value.amountMin, value.amountMax, value.insuranceNoteEn, value.insuranceNoteAr,
        value.inclusionsEn, value.inclusionsAr, value.exclusionsEn, value.exclusionsAr,
        value.requiredConsumablesEn, value.requiredConsumablesAr,
        value.effectiveFrom, value.effectiveTo, value.approvalStatus,
        value.approvalStatus === 'approved' ? actor.email ?? actor.id : null,
        value.reviewDate, JSON.stringify({ managed_by: 'dashboard' }),
      ],
    );
    const issues = await databaseValidation(client);
    if (issues.length) return void await rollbackValidation(client, res, issues);
    await auditChange(client, req, {
      entityType: 'price', entityId: created.rows[0].id,
      entityCode: `${service.rows[0].code}/v${version.rows[0].next_version}`,
      action: 'price_created', after: created.rows[0],
    });
    await client.query('COMMIT');
    res.status(201).json({ status: 'created', id: created.rows[0].id, version: version.rows[0].next_version });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to create catalog price:', error);
    res.status(500).json({ error: 'Failed to create catalog price version.' });
  } finally {
    client.release();
  }
});

catalogCommandsRouter.patch('/catalog/prices/:id/status', requireAdmin, async (req, res) => {
  const parsed = priceStatusSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await client.query('SELECT * FROM private.service_price_versions WHERE id=$1 FOR UPDATE', [id]);
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Price version not found.' });
    }
    if (before.rows[0].source_kind !== 'clinic') {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Benchmark rows cannot be approved as clinic prices.' });
    }
    if (parsed.data.approvalStatus === 'approved') {
      await scheduleApprovedPrice(
        client, before.rows[0].service_id, before.rows[0].variant_id,
        String(before.rows[0].effective_from).slice(0, 10), id,
      );
    }
    const actor = userContext(req);
    const updated = await client.query(
      `UPDATE private.service_price_versions SET approval_status=$2,
        approver=CASE WHEN $2='approved' THEN $3 ELSE approver END,
        review_date=CASE WHEN $2='approved' THEN $4 ELSE review_date END
       WHERE id=$1 RETURNING *`,
      [id, parsed.data.approvalStatus, actor.email ?? actor.id, parsed.data.reviewDate],
    );
    const issues = await databaseValidation(client);
    if (issues.length) return void await rollbackValidation(client, res, issues);
    await auditChange(client, req, {
      entityType: 'price', entityId: id,
      entityCode: `${before.rows[0].service_id}/v${before.rows[0].version}`,
      action: 'price_status_changed', before: before.rows[0], after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: parsed.data.approvalStatus });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to update price status:', error);
    res.status(500).json({ error: 'Failed to update price status.' });
  } finally {
    client.release();
  }
});

const saveOffer = async (req: Request, res: Response, id?: string) => {
  const parsed = catalogOfferSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = id ? await client.query('SELECT * FROM private.offers WHERE id=$1 FOR UPDATE', [id]) : null;
    if (id && !before?.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Offer not found.' });
    }
    const value = parsed.data;
    const actor = userContext(req);
    const result = id
      ? await client.query(
        `UPDATE private.offers SET code=$2, name_en=$3, name_ar=$4, description_en=$5,
          description_ar=$6, service_id=$7, category=$8, department=$9, discount_type=$10,
          discount_value=$11, currency=CASE WHEN $10='informational' THEN NULL ELSE 'SAR' END,
          eligibility=$12, starts_at=$13, ends_at=$14, priority=$15, status=$16,
          source='dashboard', approver=$17, review_date=$18 WHERE id=$1 RETURNING *`,
        [id, value.code, value.nameEn, value.nameAr, value.descriptionEn, value.descriptionAr,
          value.serviceId, value.category, value.department, value.discountType, value.discountValue,
          JSON.stringify(value.eligibility), value.startsAt, value.endsAt, value.priority,
          value.status, actor.email ?? actor.id, value.reviewDate],
      )
      : await client.query(
        `INSERT INTO private.offers (code, name_en, name_ar, description_en, description_ar,
          service_id, category, department, discount_type, discount_value, currency, eligibility,
          starts_at, ends_at, priority, status, source, approver, review_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
          CASE WHEN $9='informational' THEN NULL ELSE 'SAR' END,$11,$12,$13,$14,$15,'dashboard',$16,$17)
         RETURNING *`,
        [value.code, value.nameEn, value.nameAr, value.descriptionEn, value.descriptionAr,
          value.serviceId, value.category, value.department, value.discountType, value.discountValue,
          JSON.stringify(value.eligibility), value.startsAt, value.endsAt, value.priority,
          value.status, actor.email ?? actor.id, value.reviewDate],
      );
    const issues = await databaseValidation(client);
    if (issues.length) return void await rollbackValidation(client, res, issues);
    await auditChange(client, req, {
      entityType: 'offer', entityId: result.rows[0].id, entityCode: value.code,
      action: id ? 'offer_updated' : 'offer_created', before: before?.rows[0], after: result.rows[0],
    });
    await client.query('COMMIT');
    res.status(id ? 200 : 201).json({ status: id ? 'updated' : 'created', id: result.rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string };
    if (databaseError.code === '23505') return void res.status(409).json({ error: 'Offer code already exists.' });
    console.error('Failed to save offer:', error);
    res.status(500).json({ error: 'Failed to save offer.' });
  } finally {
    client.release();
  }
};

catalogCommandsRouter.post('/catalog/offers', requireAdmin, (req, res) => void saveOffer(req, res));
catalogCommandsRouter.patch('/catalog/offers/:id', requireAdmin, (req, res) => void saveOffer(req, res, String(req.params.id)));

catalogCommandsRouter.patch('/catalog/doctors/:id', requireAdmin, async (req, res) => {
  const parsed = doctorProfileSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await client.query('SELECT * FROM private.doctor_profiles WHERE doctor_id=$1 FOR UPDATE', [id]);
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Doctor profile not found.' });
    }
    const value = parsed.data;
    const actor = userContext(req);
    const updated = await client.query(
      `UPDATE private.doctor_profiles SET name_ar=$2, biography_en=$3, biography_ar=$4,
        expertise_en=$5, expertise_ar=$6, symptom_keywords_en=$7, symptom_keywords_ar=$8,
        age_groups=$9, status=$10, approver=$11, review_date=$12
       WHERE doctor_id=$1 RETURNING *`,
      [id, value.nameAr, value.biographyEn, value.biographyAr,
        value.expertiseEn, value.expertiseAr, value.symptomKeywordsEn, value.symptomKeywordsAr,
        value.ageGroups, value.status, actor.email ?? actor.id, value.reviewDate],
    );
    await auditChange(client, req, {
      entityType: 'doctor_profile', entityId: id, entityCode: id,
      action: 'doctor_profile_updated', before: before.rows[0], after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: 'updated' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to update doctor profile:', error);
    res.status(500).json({ error: 'Failed to update doctor profile.' });
  } finally {
    client.release();
  }
});

catalogCommandsRouter.put('/catalog/packages/:id/components', requireAdmin, async (req, res) => {
  const parsed = packageComponentsSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const packageService = await client.query<{ code: string }>(
      `SELECT code FROM private.catalog_services WHERE id=$1 AND category='package' FOR UPDATE`,
      [id],
    );
    if (!packageService.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Package service not found.' });
    }
    const before = await client.query('SELECT * FROM private.package_components WHERE package_service_id=$1', [id]);
    await client.query('DELETE FROM private.package_components WHERE package_service_id=$1', [id]);
    for (const component of parsed.data.components) {
      await client.query(
        `INSERT INTO private.package_components (package_service_id, component_service_id, quantity, notes_en, notes_ar)
         VALUES ($1,$2,$3,$4,$5)`,
        [id, component.serviceId, component.quantity, component.notesEn, component.notesAr],
      );
    }
    const issues = await databaseValidation(client);
    if (issues.length) return void await rollbackValidation(client, res, issues);
    await auditChange(client, req, {
      entityType: 'package', entityId: id, entityCode: packageService.rows[0].code,
      action: 'package_components_updated', before: { components: before.rows }, after: parsed.data,
    });
    await client.query('COMMIT');
    res.json({ status: 'updated' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string };
    if (databaseError.code === '23503') return void res.status(400).json({ error: 'A selected package component does not exist.' });
    console.error('Failed to update package components:', error);
    res.status(500).json({ error: 'Failed to update package components.' });
  } finally {
    client.release();
  }
});

catalogCommandsRouter.patch('/catalog/guidance/:id/status', requireClinicalApprover, async (req, res) => {
  const parsed = guidanceApprovalSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await client.query('SELECT * FROM private.care_guidance_cards WHERE id=$1 FOR UPDATE', [id]);
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Care-guidance card not found.' });
    }
    const actor = userContext(req);
    const updated = await client.query(
      `UPDATE private.care_guidance_cards SET status=$2,
        clinical_approver=CASE WHEN $2='approved' THEN $3 ELSE clinical_approver END,
        review_date=$4 WHERE id=$1 RETURNING *`,
      [id, parsed.data.status, actor.email ?? actor.id, parsed.data.reviewDate],
    );
    await auditChange(client, req, {
      entityType: 'care_guidance', entityId: id, entityCode: before.rows[0].code,
      action: parsed.data.status === 'approved' ? 'guidance_approved' : 'guidance_retired',
      before: before.rows[0], after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: parsed.data.status });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to update care guidance:', error);
    res.status(500).json({ error: 'Failed to update care guidance.' });
  } finally {
    client.release();
  }
});
