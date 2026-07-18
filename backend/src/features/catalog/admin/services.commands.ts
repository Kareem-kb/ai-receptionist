import { Router } from 'express';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';
import { catalogServiceCreateSchema, catalogServiceUpdateSchema, packageComponentsSchema } from '../catalog.schemas.js';
import { auditChange, databaseValidation, firstIssue, rollbackValidation, userContext } from './catalog-admin.shared.js';

export const servicesCommandsRouter = Router();

servicesCommandsRouter.post('/catalog/services', requireAdmin, async (req, res) => {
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

servicesCommandsRouter.patch('/catalog/services/:id', requireAdmin, async (req, res) => {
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

servicesCommandsRouter.delete('/catalog/services/:id', requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await client.query('SELECT * FROM private.catalog_services WHERE id = $1 FOR UPDATE', [id]);
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Catalog service not found.' });
    }
    await auditChange(client, req, {
      entityType: 'service', entityId: id, entityCode: before.rows[0].code,
      action: 'service_deleted', before: before.rows[0],
      notes: 'Deleted from catalog management.',
    });
    await client.query('DELETE FROM private.catalog_services WHERE id = $1', [id]);
    const issues = await databaseValidation(client);
    if (issues.length) return void await rollbackValidation(client, res, issues);
    await client.query('COMMIT');
    res.json({ status: 'deleted' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string };
    if (databaseError.code === '23503') {
      return void res.status(409).json({ error: 'This service is used inside a package. Remove it from the package before deleting it.' });
    }
    console.error('Failed to delete catalog service:', error);
    res.status(500).json({ error: 'Failed to delete catalog service.' });
  } finally {
    client.release();
  }
});

servicesCommandsRouter.put('/catalog/packages/:id/components', requireAdmin, async (req, res) => {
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
