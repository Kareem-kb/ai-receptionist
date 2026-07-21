import { Router } from 'express';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';
import { lockCatalogWrite } from '../catalog-write-lock.js';
import { catalogDepartmentSchema } from '../catalog.schemas.js';
import { auditChange, firstIssue } from './catalog-admin.shared.js';

export const departmentsCommandsRouter = Router();

departmentsCommandsRouter.post('/catalog/departments', requireAdmin, async (req, res) => {
  const parsed = catalogDepartmentSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const created = await client.query(
      `INSERT INTO private.catalog_departments (name_en, name_ar)
       VALUES ($1,$2) RETURNING *`,
      [parsed.data.nameEn, parsed.data.nameAr]
    );
    await auditChange(client, req, {
      entityType: 'department',
      entityId: created.rows[0].id,
      entityCode: parsed.data.nameEn,
      action: 'department_created',
      after: created.rows[0],
    });
    await client.query('COMMIT');
    res.status(201).json({ status: 'created', id: created.rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string };
    if (databaseError.code === '23505')
      return void res.status(409).json({ error: 'department_already_exists' });
    console.error('Failed to create catalog department:', error);
    res.status(500).json({ error: 'department_save_failed' });
  } finally {
    client.release();
  }
});

departmentsCommandsRouter.patch('/catalog/departments/:id', requireAdmin, async (req, res) => {
  const parsed = catalogDepartmentSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const before = await client.query(
      'SELECT * FROM private.catalog_departments WHERE id=$1 FOR UPDATE',
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'department_not_found' });
    }
    const previousName = String(before.rows[0].name_en);
    const value = parsed.data;
    if (previousName !== value.nameEn) {
      const usage = await client.query<{ used: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM private.catalog_services WHERE department=$1
           UNION ALL SELECT 1 FROM private.offers WHERE department=$1
           UNION ALL SELECT 1 FROM private.service_variants WHERE department=$1
           UNION ALL SELECT 1 FROM private.care_guidance_cards WHERE recommended_department=$1
           UNION ALL SELECT 1 FROM public.doctors WHERE department=$1
         ) AS used`,
        [previousName]
      );
      if (usage.rows[0]?.used) {
        await client.query('ROLLBACK');
        return void res.status(409).json({ error: 'department_rename_in_use' });
      }
    }
    const updated = await client.query(
      `UPDATE private.catalog_departments
       SET name_en=$2, name_ar=$3, updated_at=now()
      WHERE id=$1 RETURNING *`,
      [id, value.nameEn, value.nameAr]
    );
    await auditChange(client, req, {
      entityType: 'department',
      entityId: id,
      entityCode: value.nameEn,
      action: 'department_updated',
      before: before.rows[0],
      after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: 'updated' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const databaseError = error as { code?: string };
    if (databaseError.code === '23505')
      return void res.status(409).json({ error: 'department_already_exists' });
    console.error('Failed to update catalog department:', error);
    res.status(500).json({ error: 'department_save_failed' });
  } finally {
    client.release();
  }
});

departmentsCommandsRouter.delete('/catalog/departments/:id', requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const before = await client.query(
      'SELECT * FROM private.catalog_departments WHERE id=$1 FOR UPDATE',
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'department_not_found' });
    }
    const name = String(before.rows[0].name_en);
    const usage = await client.query<{ used: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM private.catalog_services WHERE department=$1
         UNION ALL SELECT 1 FROM private.offers WHERE department=$1
         UNION ALL SELECT 1 FROM private.service_variants WHERE department=$1
         UNION ALL SELECT 1 FROM private.care_guidance_cards WHERE recommended_department=$1
         UNION ALL SELECT 1 FROM public.doctors WHERE department=$1
       ) AS used`,
      [name]
    );
    if (usage.rows[0]?.used) {
      await client.query('ROLLBACK');
      return void res.status(409).json({ error: 'department_in_use' });
    }
    await auditChange(client, req, {
      entityType: 'department',
      entityId: id,
      entityCode: name,
      action: 'department_deleted',
      before: before.rows[0],
    });
    await client.query('DELETE FROM private.catalog_departments WHERE id=$1', [id]);
    await client.query('COMMIT');
    res.json({ status: 'deleted' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to delete catalog department:', error);
    res.status(500).json({ error: 'department_delete_failed' });
  } finally {
    client.release();
  }
});
