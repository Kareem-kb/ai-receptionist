import { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';
import { getClinicYmd } from '@/platform/time/clinic-time.js';
import { lockCatalogWrite } from '../catalog-write-lock.js';
import {
  catalogOfferSchema,
  catalogPriceCreateSchema,
  priceStatusSchema,
} from '../catalog.schemas.js';
import {
  auditChange,
  databaseValidation,
  firstIssue,
  resolveDepartmentName,
  rollbackValidation,
  userContext,
} from './catalog-admin.shared.js';

export const pricingCommandsRouter = Router();

const priceIntegrityCodes = new Set(['23503', '23505', '23514', '23P01']);

const isPriceIntegrityConflict = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  priceIntegrityCodes.has(String(error.code));

export const catalogDateOnly = (value: unknown): string => {
  if (typeof value === 'string') {
    const date = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    if (date) return date;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) return getClinicYmd(value);
  throw new TypeError('Catalog effective date is not a valid date-only value.');
};

export const lockPriceGroup = async (
  client: PoolClient,
  serviceId: string,
  variantId: string | null
) => {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended('catalog-price:' || $1 || ':' || COALESCE($2, 'base'), 0)
     )`,
    [serviceId, variantId]
  );
};

export const scheduleApprovedPrice = async (
  client: PoolClient,
  serviceId: string,
  variantId: string | null,
  effectiveFrom: string,
  excludeId: string | null
) => {
  const today = getClinicYmd();
  if (effectiveFrom > today) {
    await client.query(
      `UPDATE private.service_price_versions
       SET effective_to = ($3::date - 1)
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid
         AND approval_status='approved' AND source_kind='clinic'
         AND effective_from < $3::date
         AND (effective_to IS NULL OR effective_to >= $3::date)
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [serviceId, variantId, effectiveFrom, excludeId]
    );
    await client.query(
      `UPDATE private.service_price_versions SET approval_status='retired'
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid
         AND approval_status='approved' AND source_kind='clinic'
         AND effective_from >= $3::date
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [serviceId, variantId, effectiveFrom, excludeId]
    );
  } else {
    await client.query(
      `UPDATE private.service_price_versions SET approval_status='retired'
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid
         AND approval_status='approved' AND source_kind='clinic'
         AND (effective_to IS NULL OR effective_to >= $3::date)
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [serviceId, variantId, effectiveFrom, excludeId]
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
    await lockCatalogWrite(client);
    const service = await client.query<{ code: string }>(
      'SELECT code FROM private.catalog_services WHERE id=$1 FOR UPDATE',
      [id]
    );
    if (!service.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Catalog service not found.' });
    }
    const value = parsed.data;
    if (value.variantId) {
      const variant = await client.query(
        `SELECT id FROM private.service_variants
         WHERE id=$1 AND service_id=$2 AND status='active'`,
        [value.variantId, id]
      );
      if (!variant.rowCount) {
        await client.query('ROLLBACK');
        return void res.status(400).json({
          error: 'The selected variant must be active and belong to this service.',
        });
      }
    }
    await lockPriceGroup(client, id, value.variantId);
    const version = await client.query<{ next_version: number }>(
      `SELECT COALESCE(MAX(version), 0)::int + 1 AS next_version
       FROM private.service_price_versions
       WHERE service_id=$1 AND variant_id IS NOT DISTINCT FROM $2::uuid`,
      [id, value.variantId]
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
        id,
        value.variantId,
        version.rows[0].next_version,
        value.priceType,
        value.amountMin,
        value.amountMax,
        value.insuranceNoteEn,
        value.insuranceNoteAr,
        value.inclusionsEn,
        value.inclusionsAr,
        value.exclusionsEn,
        value.exclusionsAr,
        value.requiredConsumablesEn,
        value.requiredConsumablesAr,
        value.effectiveFrom,
        value.effectiveTo,
        value.approvalStatus,
        value.approvalStatus === 'approved' ? (actor.email ?? actor.id) : null,
        value.reviewDate,
        JSON.stringify({ managed_by: 'dashboard' }),
      ]
    );
    const issues = await databaseValidation(client);
    if (issues.length) return void (await rollbackValidation(client, res, issues));
    await auditChange(client, req, {
      entityType: 'price',
      entityId: created.rows[0].id,
      entityCode: `${service.rows[0].code}/v${version.rows[0].next_version}`,
      action: 'price_created',
      after: created.rows[0],
    });
    await client.query('COMMIT');
    res
      .status(201)
      .json({ status: 'created', id: created.rows[0].id, version: version.rows[0].next_version });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (isPriceIntegrityConflict(error)) {
      return void res
        .status(409)
        .json({ error: 'The price conflicts with an existing catalog price.' });
    }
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
    await lockCatalogWrite(client);
    const target = await client.query<{
      service_id: string;
      variant_id: string | null;
      effective_from: unknown;
    }>(
      `SELECT service_id, variant_id, effective_from::text AS effective_from
       FROM private.service_price_versions WHERE id=$1`,
      [id]
    );
    if (!target.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Price version not found.' });
    }
    await lockPriceGroup(client, target.rows[0].service_id, target.rows[0].variant_id);
    const before = await client.query(
      `SELECT *, effective_from::text AS effective_from
       FROM private.service_price_versions WHERE id=$1 FOR UPDATE`,
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Price version not found.' });
    }
    if (before.rows[0].source_kind !== 'clinic') {
      await client.query('ROLLBACK');
      return void res
        .status(400)
        .json({ error: 'Benchmark rows cannot be approved as clinic prices.' });
    }
    if (parsed.data.approvalStatus === 'approved') {
      if (before.rows[0].variant_id) {
        const variant = await client.query(
          `SELECT id FROM private.service_variants
           WHERE id=$1 AND service_id=$2 AND status='active'`,
          [before.rows[0].variant_id, before.rows[0].service_id]
        );
        if (!variant.rowCount) {
          await client.query('ROLLBACK');
          return void res.status(400).json({
            error: 'Only active service variants can have an approved price.',
          });
        }
      }
      await scheduleApprovedPrice(
        client,
        before.rows[0].service_id,
        before.rows[0].variant_id,
        catalogDateOnly(before.rows[0].effective_from),
        id
      );
    }
    const actor = userContext(req);
    const updated = await client.query(
      `UPDATE private.service_price_versions SET approval_status=$2,
        approver=CASE WHEN $2='approved' THEN $3 ELSE approver END,
        review_date=CASE WHEN $2='approved' THEN $4 ELSE review_date END,
        metadata=metadata || '{"managed_by":"dashboard"}'::jsonb
       WHERE id=$1 RETURNING *`,
      [id, parsed.data.approvalStatus, actor.email ?? actor.id, parsed.data.reviewDate]
    );
    const issues = await databaseValidation(client);
    if (issues.length) return void (await rollbackValidation(client, res, issues));
    await auditChange(client, req, {
      entityType: 'price',
      entityId: id,
      entityCode: `${before.rows[0].service_id}/v${before.rows[0].version}`,
      action: 'price_status_changed',
      before: before.rows[0],
      after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: parsed.data.approvalStatus });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (isPriceIntegrityConflict(error)) {
      return void res
        .status(409)
        .json({ error: 'The price conflicts with an existing catalog price.' });
    }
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
    await lockCatalogWrite(client);
    const before = id
      ? await client.query('SELECT * FROM private.offers WHERE id=$1 FOR UPDATE', [id])
      : null;
    if (id && !before?.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Offer not found.' });
    }
    if (id && before?.rows[0].code !== parsed.data.code) {
      await client.query('ROLLBACK');
      return void res.status(409).json({ error: 'Offer code is immutable after creation.' });
    }
    const department = await resolveDepartmentName(client, parsed.data.department);
    if (parsed.data.department !== null && department === null) {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Select a department from the catalog registry.' });
    }
    const value = { ...parsed.data, department };
    if (value.status === 'active' && value.serviceId) {
      const linkedService = await client.query<{ status: string }>(
        'SELECT status FROM private.catalog_services WHERE id=$1 FOR UPDATE',
        [value.serviceId]
      );
      if (linkedService.rows[0]?.status !== 'active') {
        await client.query('ROLLBACK');
        return void res.status(400).json({
          error: 'An active offer can only target an active catalog service.',
        });
      }
    }
    const actor = userContext(req);
    const result = id
      ? await client.query(
          `UPDATE private.offers SET name_en=$2, name_ar=$3, description_en=$4,
          description_ar=$5, service_id=$6, category=$7, department=$8, discount_type=$9,
          discount_value=$10, currency=CASE WHEN $9='informational' THEN NULL ELSE 'SAR' END,
          eligibility=$11, starts_at=$12, ends_at=$13, priority=$14, status=$15,
          source='dashboard', approver=$16, review_date=$17 WHERE id=$1 RETURNING *`,
          [
            id,
            value.nameEn,
            value.nameAr,
            value.descriptionEn,
            value.descriptionAr,
            value.serviceId,
            value.category,
            value.department,
            value.discountType,
            value.discountValue,
            JSON.stringify(value.eligibility),
            value.startsAt,
            value.endsAt,
            value.priority,
            value.status,
            actor.email ?? actor.id,
            value.reviewDate,
          ]
        )
      : await client.query(
          `INSERT INTO private.offers (code, name_en, name_ar, description_en, description_ar,
          service_id, category, department, discount_type, discount_value, currency, eligibility,
          starts_at, ends_at, priority, status, source, approver, review_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
          CASE WHEN $9='informational' THEN NULL ELSE 'SAR' END,$11,$12,$13,$14,$15,'dashboard',$16,$17)
         RETURNING *`,
          [
            value.code,
            value.nameEn,
            value.nameAr,
            value.descriptionEn,
            value.descriptionAr,
            value.serviceId,
            value.category,
            value.department,
            value.discountType,
            value.discountValue,
            JSON.stringify(value.eligibility),
            value.startsAt,
            value.endsAt,
            value.priority,
            value.status,
            actor.email ?? actor.id,
            value.reviewDate,
          ]
        );
    const issues = await databaseValidation(client);
    if (issues.length) return void (await rollbackValidation(client, res, issues));
    await auditChange(client, req, {
      entityType: 'offer',
      entityId: result.rows[0].id,
      entityCode: value.code,
      action: id ? 'offer_updated' : 'offer_created',
      before: before?.rows[0],
      after: result.rows[0],
    });
    await client.query('COMMIT');
    res.status(id ? 200 : 201).json({ status: id ? 'updated' : 'created', id: result.rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string; constraint?: string };
    if (databaseError.code === '23505')
      return void res.status(409).json({ error: 'Offer code already exists.' });
    if (databaseError.code === '23503')
      return void res.status(400).json({ error: 'The selected service does not exist.' });
    if (
      databaseError.code === '23514' &&
      databaseError.constraint === 'offers_active_service_check'
    ) {
      return void res
        .status(400)
        .json({ error: 'An active offer can only target an active catalog service.' });
    }
    if (
      databaseError.code === '23514' &&
      databaseError.constraint === 'offers_single_target_check'
    ) {
      return void res
        .status(400)
        .json({ error: 'An offer must target only one service, category, or department.' });
    }
    console.error('Failed to save offer:', error);
    res.status(500).json({ error: 'Failed to save offer.' });
  } finally {
    client.release();
  }
};

pricingCommandsRouter.post('/catalog/offers', requireAdmin, (req, res) => void saveOffer(req, res));
pricingCommandsRouter.patch(
  '/catalog/offers/:id',
  requireAdmin,
  (req, res) => void saveOffer(req, res, String(req.params.id))
);
