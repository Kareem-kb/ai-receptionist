import { Router } from 'express';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin, requireClinicalApprover } from '@/platform/auth/auth.middleware.js';
import { doctorProfileSchema, guidanceApprovalSchema } from '../catalog.schemas.js';
import { auditChange, firstIssue, userContext } from './catalog-admin.shared.js';

export const clinicalCommandsRouter = Router();

clinicalCommandsRouter.patch('/catalog/doctors/:id', requireAdmin, async (req, res) => {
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
clinicalCommandsRouter.patch('/catalog/guidance/:id/status', requireClinicalApprover, async (req, res) => {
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
