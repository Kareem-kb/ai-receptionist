import { Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';
import { lockCatalogWrite } from '../catalog-write-lock.js';
import { catalogVariantSchema } from '../catalog.schemas.js';
import { auditChange, firstIssue, resolveDepartmentName } from './catalog-admin.shared.js';

export const variantsCommandsRouter = Router();

const catalogIdSchema = z.string().uuid();

type CatalogVariantInput = ReturnType<typeof catalogVariantSchema.parse>;

interface StoredVariant {
  id: string;
  service_id: string;
  code: string;
  scope_type: CatalogVariantInput['scopeType'];
  doctor_id: string | null;
  department: string | null;
  doctor_rank: string | null;
  adult_applicable: boolean | null;
  pediatric_applicable: boolean | null;
  min_age_years: number | string | null;
  max_age_years: number | string | null;
  [key: string]: unknown;
}

const nullableNumber = (value: number | string | null): number | null =>
  value === null ? null : Number(value);

export const variantRoutingChanged = (before: StoredVariant, after: CatalogVariantInput): boolean =>
  before.code !== after.code ||
  before.scope_type !== after.scopeType ||
  before.doctor_id !== after.doctorId ||
  before.department !== after.department ||
  before.doctor_rank !== after.doctorRank ||
  before.adult_applicable !== after.adultApplicable ||
  before.pediatric_applicable !== after.pediatricApplicable ||
  nullableNumber(before.min_age_years) !== after.minAgeYears ||
  nullableNumber(before.max_age_years) !== after.maxAgeYears;

const immutableRoutingError =
  "A priced variant's code, scope, and applicability cannot be changed. Create a new variant instead.";

const saveVariant = async (
  client: PoolClient,
  serviceId: string,
  value: CatalogVariantInput,
  id?: string
) => {
  if (id) {
    return client.query(
      `UPDATE private.service_variants SET scope_type=$1,
         doctor_id=$2, department=$3, doctor_rank=$4, adult_applicable=$5,
         pediatric_applicable=$6, min_age_years=$7, max_age_years=$8,
         name_en=$9, name_ar=$10, status=$11,
         metadata=metadata || '{"managed_by":"dashboard"}'::jsonb
       WHERE id=$12 RETURNING *`,
      [
        value.scopeType,
        value.doctorId,
        value.department,
        value.doctorRank,
        value.adultApplicable,
        value.pediatricApplicable,
        value.minAgeYears,
        value.maxAgeYears,
        value.nameEn,
        value.nameAr,
        value.status,
        id,
      ]
    );
  }
  return client.query(
    `INSERT INTO private.service_variants (
       service_id, code, scope_type, doctor_id, department, doctor_rank,
       adult_applicable, pediatric_applicable, min_age_years, max_age_years,
       name_en, name_ar, status, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'{"managed_by":"dashboard"}'::jsonb)
     RETURNING *`,
    [
      serviceId,
      value.code,
      value.scopeType,
      value.doctorId,
      value.department,
      value.doctorRank,
      value.adultApplicable,
      value.pediatricApplicable,
      value.minAgeYears,
      value.maxAgeYears,
      value.nameEn,
      value.nameAr,
      value.status,
    ]
  );
};

export const hasActiveVariantRouteConflict = async (
  client: PoolClient,
  serviceId: string,
  value: CatalogVariantInput,
  excludeId: string | null = null
): Promise<boolean> => {
  if (value.status !== 'active') return false;
  const result = await client.query(
    `SELECT 1
     FROM private.service_variants existing
     WHERE existing.service_id=$1
       AND existing.scope_type=$2
       AND existing.status='active'
       AND existing.doctor_id IS NOT DISTINCT FROM $3::uuid
       AND lower(COALESCE(btrim(existing.department), '')) =
           lower(COALESCE(btrim($4::text), ''))
       AND lower(COALESCE(btrim(existing.doctor_rank), '')) =
           lower(COALESCE(btrim($5::text), ''))
       AND numrange(existing.min_age_years, existing.max_age_years, '[]')
           && numrange($8::numeric, $9::numeric, '[]')
       AND (
         (
           (existing.adult_applicable IS TRUE OR (
             existing.adult_applicable IS NULL
             AND existing.pediatric_applicable IS NULL
             AND existing.min_age_years IS NULL
             AND existing.max_age_years IS NULL
           ))
           AND ($6::boolean IS TRUE OR (
             $6::boolean IS NULL AND $7::boolean IS NULL
             AND $8::numeric IS NULL AND $9::numeric IS NULL
           ))
         )
         OR
         (
           (existing.pediatric_applicable IS TRUE OR (
             existing.adult_applicable IS NULL
             AND existing.pediatric_applicable IS NULL
             AND existing.min_age_years IS NULL
             AND existing.max_age_years IS NULL
           ))
           AND ($7::boolean IS TRUE OR (
             $6::boolean IS NULL AND $7::boolean IS NULL
             AND $8::numeric IS NULL AND $9::numeric IS NULL
           ))
         )
       )
       AND ($10::uuid IS NULL OR existing.id <> $10::uuid)
     LIMIT 1`,
    [
      serviceId,
      value.scopeType,
      value.doctorId,
      value.department,
      value.doctorRank,
      value.adultApplicable,
      value.pediatricApplicable,
      value.minAgeYears,
      value.maxAgeYears,
      excludeId,
    ]
  );
  return Boolean(result.rowCount);
};

variantsCommandsRouter.post(
  '/catalog/services/:serviceId/variants',
  requireAdmin,
  async (req, res) => {
    const parsed = catalogVariantSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
    const parsedServiceId = catalogIdSchema.safeParse(req.params.serviceId);
    if (!parsedServiceId.success)
      return void res.status(400).json({ error: 'Invalid catalog service ID.' });
    const serviceId = parsedServiceId.data;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await lockCatalogWrite(client);
      const service = await client.query<{ code: string }>(
        'SELECT code FROM private.catalog_services WHERE id=$1 FOR UPDATE',
        [serviceId]
      );
      if (!service.rowCount) {
        await client.query('ROLLBACK');
        return void res.status(404).json({ error: 'Catalog service not found.' });
      }
      const department = await resolveDepartmentName(client, parsed.data.department);
      if (parsed.data.department !== null && department === null) {
        await client.query('ROLLBACK');
        return void res
          .status(400)
          .json({ error: 'Select a department from the catalog registry.' });
      }
      const value = { ...parsed.data, department };
      if (await hasActiveVariantRouteConflict(client, serviceId, value)) {
        await client.query('ROLLBACK');
        return void res
          .status(409)
          .json({ error: 'These routing criteria overlap an existing active variant.' });
      }
      const created = await saveVariant(client, serviceId, value);
      await auditChange(client, req, {
        entityType: 'variant',
        entityId: created.rows[0].id,
        entityCode: value.code,
        action: 'variant_created',
        after: created.rows[0],
      });
      await client.query('COMMIT');
      res.status(201).json({ status: 'created', id: created.rows[0].id });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      const databaseError = error as { code?: string; constraint?: string };
      const code = databaseError.code;
      if (code === '23505')
        return void res.status(409).json({
          error:
            databaseError.constraint === 'service_variants_active_route_nonoverlap'
              ? 'These routing criteria overlap an existing active variant.'
              : 'Variant code already exists.',
        });
      if (code === '23503')
        return void res.status(400).json({ error: 'The selected doctor does not exist.' });
      console.error('Failed to create service variant:', error);
      res.status(500).json({ error: 'Failed to create service variant.' });
    } finally {
      client.release();
    }
  }
);

variantsCommandsRouter.patch('/catalog/variants/:id', requireAdmin, async (req, res) => {
  const parsed = catalogVariantSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const parsedId = catalogIdSchema.safeParse(req.params.id);
  if (!parsedId.success) return void res.status(400).json({ error: 'Invalid service variant ID.' });
  const id = parsedId.data;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const before = await client.query<StoredVariant>(
      'SELECT * FROM private.service_variants WHERE id=$1 FOR UPDATE',
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Service variant not found.' });
    }
    if (before.rows[0].code !== parsed.data.code) {
      await client.query('ROLLBACK');
      return void res.status(409).json({ error: 'Variant code is immutable after creation.' });
    }
    const department = await resolveDepartmentName(client, parsed.data.department);
    if (parsed.data.department !== null && department === null) {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Select a department from the catalog registry.' });
    }
    const value = { ...parsed.data, department };
    if (await hasActiveVariantRouteConflict(client, before.rows[0].service_id, value, id)) {
      await client.query('ROLLBACK');
      return void res
        .status(409)
        .json({ error: 'These routing criteria overlap an existing active variant.' });
    }
    if (variantRoutingChanged(before.rows[0], value)) {
      const linkedPrice = await client.query(
        'SELECT 1 FROM private.service_price_versions WHERE variant_id=$1 LIMIT 1',
        [id]
      );
      if (linkedPrice.rowCount) {
        await client.query('ROLLBACK');
        return void res.status(409).json({ error: immutableRoutingError });
      }
    }
    const updated = await saveVariant(client, before.rows[0].service_id, value, id);
    await auditChange(client, req, {
      entityType: 'variant',
      entityId: id,
      entityCode: value.code,
      action: 'variant_updated',
      before: before.rows[0],
      after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: 'updated' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string; message?: string; constraint?: string };
    const code = databaseError.code;
    if (code === '23505')
      return void res.status(409).json({
        error:
          databaseError.constraint === 'service_variants_active_route_nonoverlap'
            ? 'These routing criteria overlap an existing active variant.'
            : 'Variant code already exists.',
      });
    if (code === '23503')
      return void res.status(400).json({ error: 'The selected doctor does not exist.' });
    if (code === '23514' && databaseError.message?.includes('routing fields are immutable'))
      return void res.status(409).json({ error: immutableRoutingError });
    if (code === '23514')
      return void res.status(409).json({
        error: 'Retire current approved prices before deactivating this variant.',
      });
    console.error('Failed to update service variant:', error);
    res.status(500).json({ error: 'Failed to update service variant.' });
  } finally {
    client.release();
  }
});
