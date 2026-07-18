import { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';
import { catalogOfferSchema, catalogPriceCreateSchema, priceStatusSchema } from '../catalog.schemas.js';
import { auditChange, databaseValidation, firstIssue, rollbackValidation, userContext } from './catalog-admin.shared.js';

export const pricingCommandsRouter = Router();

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

pricingCommandsRouter.post('/catalog/services/:id/prices', requireAdmin, async (req, res) => {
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

pricingCommandsRouter.patch('/catalog/prices/:id/status', requireAdmin, async (req, res) => {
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

pricingCommandsRouter.post('/catalog/offers', requireAdmin, (req, res) => void saveOffer(req, res));
pricingCommandsRouter.patch('/catalog/offers/:id', requireAdmin, (req, res) => void saveOffer(req, res, String(req.params.id)));
