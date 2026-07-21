import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { pool } from '@/platform/database/pool.js';
import { requireAdmin, requireClinicalApprover } from '@/platform/auth/auth.middleware.js';
import { lockCatalogWrite } from '../catalog-write-lock.js';
import {
  careGuidanceSchema,
  doctorCreateSchema,
  doctorUpdateSchema,
  guidanceApprovalSchema,
} from '../catalog.schemas.js';
import {
  auditChange,
  firstIssue,
  resolveDepartmentName,
  userContext,
} from './catalog-admin.shared.js';

export const clinicalCommandsRouter = Router();

clinicalCommandsRouter.post('/catalog/doctors', requireAdmin, async (req, res) => {
  const parsed = doctorCreateSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const value = parsed.data;
    const actor = userContext(req);
    const department = await resolveDepartmentName(client, value.department);
    if (department === null) {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Select a department from the catalog registry.' });
    }
    const existingDoctor = await client.query<{ id: string }>(
      'SELECT id FROM public.doctors WHERE lower(btrim(name))=lower(btrim($1)) ORDER BY created_at LIMIT 1 FOR UPDATE',
      [value.name]
    );
    let doctorId = existingDoctor.rows[0]?.id;
    const reservedIdentity = await client.query<{ doctor_id: string }>(
      `SELECT doctor_id
       FROM private.catalog_doctor_import_keys
       WHERE import_key=lower(btrim($1))
       LIMIT 1
       FOR UPDATE`,
      [value.name]
    );
    if (reservedIdentity.rows[0] && reservedIdentity.rows[0].doctor_id !== doctorId) {
      await client.query('ROLLBACK');
      return void res.status(409).json({
        error: "This doctor's name is already assigned to another catalog import identity.",
      });
    }
    let savedDoctor: Record<string, unknown> | null = null;
    if (doctorId) {
      const existingProfile = await client.query(
        'SELECT doctor_id FROM private.doctor_profiles WHERE doctor_id=$1',
        [doctorId]
      );
      if (existingProfile.rowCount) {
        await client.query('ROLLBACK');
        return void res
          .status(409)
          .json({ error: 'A routing profile already exists for this doctor.' });
      }
      const updatedDoctor = await client.query(
        `UPDATE public.doctors SET department=$2, rank=$3, languages=$4,
          clinical_focus=$5, schedule_summary=$6 WHERE id=$1 RETURNING *`,
        [
          doctorId,
          department,
          value.rank,
          value.languages,
          value.clinicalFocus,
          value.scheduleSummary,
        ]
      );
      savedDoctor = updatedDoctor.rows[0];
    } else {
      const createdDoctor = await client.query<{ id: string; [key: string]: unknown }>(
        `INSERT INTO public.doctors (name, department, rank, languages, clinical_focus, schedule_summary)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [
          value.name,
          department,
          value.rank,
          value.languages,
          value.clinicalFocus,
          value.scheduleSummary,
        ]
      );
      doctorId = createdDoctor.rows[0].id;
      savedDoctor = createdDoctor.rows[0];
    }
    const savedImportKey = await client.query(
      `INSERT INTO private.catalog_doctor_import_keys (import_key, doctor_id)
       VALUES (lower(btrim($1)), $2)
       ON CONFLICT (import_key) DO UPDATE SET doctor_id=EXCLUDED.doctor_id
       WHERE catalog_doctor_import_keys.doctor_id=EXCLUDED.doctor_id
       RETURNING import_key`,
      [value.name, doctorId]
    );
    if (!savedImportKey.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(409).json({
        error: "This doctor's name is already assigned to another catalog import identity.",
      });
    }
    await client.query(
      `DELETE FROM private.catalog_import_tombstones
       WHERE entity_type='doctor_profile' AND entity_key=$1`,
      [doctorId]
    );
    const profile = value.profile;
    const createdProfile = await client.query(
      `INSERT INTO private.doctor_profiles (
        doctor_id, name_ar, biography_en, biography_ar, expertise_en, expertise_ar,
        symptom_keywords_en, symptom_keywords_ar, age_groups, status, source, approver, review_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'dashboard',$11,$12) RETURNING *`,
      [
        doctorId,
        profile.nameAr,
        profile.biographyEn,
        profile.biographyAr,
        profile.expertiseEn,
        profile.expertiseAr,
        profile.symptomKeywordsEn,
        profile.symptomKeywordsAr,
        profile.ageGroups,
        profile.status,
        actor.email ?? actor.id,
        profile.reviewDate,
      ]
    );
    await auditChange(client, req, {
      entityType: 'doctor_profile',
      entityId: doctorId,
      entityCode: doctorId,
      action: 'doctor_profile_created',
      after: { doctor: savedDoctor, profile: createdProfile.rows[0] },
    });
    await client.query('COMMIT');
    res.status(201).json({ status: 'created', id: doctorId });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to create doctor routing profile:', error);
    res.status(500).json({ error: 'Failed to create doctor routing profile.' });
  } finally {
    client.release();
  }
});

clinicalCommandsRouter.patch('/catalog/doctors/:id', requireAdmin, async (req, res) => {
  const parsed = doctorUpdateSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const beforeDoctor = await client.query('SELECT * FROM public.doctors WHERE id=$1 FOR UPDATE', [
      id,
    ]);
    const beforeProfile = await client.query(
      'SELECT * FROM private.doctor_profiles WHERE doctor_id=$1 FOR UPDATE',
      [id]
    );
    if (!beforeDoctor.rowCount || !beforeProfile.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Doctor profile not found.' });
    }
    const value = parsed.data;
    const actor = userContext(req);
    const department = await resolveDepartmentName(client, value.department);
    if (department === null) {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Select a department from the catalog registry.' });
    }
    const conflictingIdentity = await client.query(
      `SELECT doctor_id
       FROM private.catalog_doctor_import_keys
       WHERE import_key=lower(btrim($1)) AND doctor_id <> $2
       UNION ALL
       SELECT id AS doctor_id
       FROM public.doctors
       WHERE lower(btrim(name))=lower(btrim($1)) AND id <> $2
       LIMIT 1`,
      [value.name, id]
    );
    if (conflictingIdentity.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(409).json({
        error: "This doctor's name is already assigned to another catalog import identity.",
      });
    }
    await client.query(
      `INSERT INTO private.catalog_doctor_import_keys (import_key, doctor_id)
       SELECT lower(btrim(name)), $2
       FROM unnest($1::text[]) AS source(name)
       ON CONFLICT (import_key) DO UPDATE SET doctor_id=EXCLUDED.doctor_id`,
      [[beforeDoctor.rows[0].name, value.name], id]
    );
    const updatedDoctor = await client.query(
      `UPDATE public.doctors SET name=$2, department=$3, rank=$4, languages=$5,
        clinical_focus=$6, schedule_summary=$7 WHERE id=$1 RETURNING *`,
      [
        id,
        value.name,
        department,
        value.rank,
        value.languages,
        value.clinicalFocus,
        value.scheduleSummary,
      ]
    );
    const updated = await client.query(
      `UPDATE private.doctor_profiles SET name_ar=$2, biography_en=$3, biography_ar=$4,
        expertise_en=$5, expertise_ar=$6, symptom_keywords_en=$7, symptom_keywords_ar=$8,
        age_groups=$9, status=$10, approver=$11, review_date=$12, source='dashboard'
       WHERE doctor_id=$1 RETURNING *`,
      [
        id,
        value.nameAr,
        value.biographyEn,
        value.biographyAr,
        value.expertiseEn,
        value.expertiseAr,
        value.symptomKeywordsEn,
        value.symptomKeywordsAr,
        value.ageGroups,
        value.status,
        actor.email ?? actor.id,
        value.reviewDate,
      ]
    );
    await auditChange(client, req, {
      entityType: 'doctor_profile',
      entityId: id,
      entityCode: id,
      action: 'doctor_profile_updated',
      before: { doctor: beforeDoctor.rows[0], profile: beforeProfile.rows[0] },
      after: { doctor: updatedDoctor.rows[0], profile: updated.rows[0] },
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

clinicalCommandsRouter.delete('/catalog/doctors/:id', requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const before = await client.query(
      `SELECT to_jsonb(p) AS profile, to_jsonb(d) AS doctor
       FROM private.doctor_profiles p
       JOIN public.doctors d ON d.id=p.doctor_id WHERE p.doctor_id=$1 FOR UPDATE`,
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Doctor routing profile not found.' });
    }
    const actor = userContext(req);
    await client.query(
      `INSERT INTO private.catalog_import_tombstones
         (entity_type, entity_key, deleted_by)
       VALUES ('doctor_profile', $1, $2)
       ON CONFLICT (entity_type, entity_key) DO UPDATE
       SET deleted_by=EXCLUDED.deleted_by, deleted_at=now()`,
      [id, actor.email ?? actor.id]
    );
    await auditChange(client, req, {
      entityType: 'doctor_profile',
      entityId: id,
      entityCode: id,
      action: 'doctor_profile_removed',
      before: before.rows[0],
      notes:
        'Removed from AI doctor routing; the core doctor record and appointment history were retained.',
    });
    await client.query('DELETE FROM private.doctor_profiles WHERE doctor_id=$1', [id]);
    await client.query('COMMIT');
    res.json({ status: 'removed' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to remove doctor routing profile:', error);
    res.status(500).json({ error: 'Failed to remove doctor routing profile.' });
  } finally {
    client.release();
  }
});
const guidanceCode = (topic: string) => {
  const topicCode =
    topic
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'CUSTOM';
  return `GUIDE.${topicCode}.${randomUUID().slice(0, 8).toUpperCase()}`;
};

clinicalCommandsRouter.post('/catalog/guidance', requireAdmin, async (req, res) => {
  const parsed = careGuidanceSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const value = parsed.data;
    const department = await resolveDepartmentName(client, value.recommendedDepartment);
    if (value.recommendedDepartment !== null && department === null) {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Select a department from the catalog registry.' });
    }
    const code = guidanceCode(value.topicEn);
    const created = await client.query(
      `INSERT INTO private.care_guidance_cards (
        code, topic_en, topic_ar, symptom_keywords_en, symptom_keywords_ar,
        red_flags_en, red_flags_ar, comfort_guidance_en, comfort_guidance_ar,
        recommended_department, safety_level, escalation_en, escalation_ar,
        status, source, clinical_approver, review_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'draft','dashboard',NULL,NULL)
       RETURNING *`,
      [
        code,
        value.topicEn,
        value.topicAr,
        value.symptomKeywordsEn,
        value.symptomKeywordsAr,
        value.redFlagsEn,
        value.redFlagsAr,
        value.comfortGuidanceEn,
        value.comfortGuidanceAr,
        department,
        value.safetyLevel,
        value.escalationEn,
        value.escalationAr,
      ]
    );
    await auditChange(client, req, {
      entityType: 'care_guidance',
      entityId: created.rows[0].id,
      entityCode: code,
      action: 'guidance_created',
      after: created.rows[0],
      notes: 'Guidance was saved as a draft pending clinical approval.',
    });
    await client.query('COMMIT');
    res.status(201).json({ status: 'created', id: created.rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to create care guidance:', error);
    res.status(500).json({ error: 'Failed to create care guidance.' });
  } finally {
    client.release();
  }
});

clinicalCommandsRouter.patch('/catalog/guidance/:id', requireAdmin, async (req, res) => {
  const parsed = careGuidanceSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const before = await client.query(
      'SELECT * FROM private.care_guidance_cards WHERE id=$1 FOR UPDATE',
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Care-guidance card not found.' });
    }
    const value = parsed.data;
    const department = await resolveDepartmentName(client, value.recommendedDepartment);
    if (value.recommendedDepartment !== null && department === null) {
      await client.query('ROLLBACK');
      return void res.status(400).json({ error: 'Select a department from the catalog registry.' });
    }
    const updated = await client.query(
      `UPDATE private.care_guidance_cards SET
        topic_en=$2, topic_ar=$3, symptom_keywords_en=$4, symptom_keywords_ar=$5,
        red_flags_en=$6, red_flags_ar=$7, comfort_guidance_en=$8, comfort_guidance_ar=$9,
        recommended_department=$10, safety_level=$11, escalation_en=$12, escalation_ar=$13,
        status='draft', source='dashboard', clinical_approver=NULL, review_date=NULL,
        updated_at=now()
       WHERE id=$1 RETURNING *`,
      [
        id,
        value.topicEn,
        value.topicAr,
        value.symptomKeywordsEn,
        value.symptomKeywordsAr,
        value.redFlagsEn,
        value.redFlagsAr,
        value.comfortGuidanceEn,
        value.comfortGuidanceAr,
        department,
        value.safetyLevel,
        value.escalationEn,
        value.escalationAr,
      ]
    );
    await auditChange(client, req, {
      entityType: 'care_guidance',
      entityId: id,
      entityCode: before.rows[0].code,
      action: 'guidance_updated',
      before: before.rows[0],
      after: updated.rows[0],
    });
    await client.query('COMMIT');
    res.json({ status: 'updated' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to update care guidance:', error);
    res.status(500).json({ error: 'Failed to update care guidance.' });
  } finally {
    client.release();
  }
});

clinicalCommandsRouter.patch(
  '/catalog/guidance/:id/status',
  requireClinicalApprover,
  async (req, res) => {
    const parsed = guidanceApprovalSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error) });
    const id = String(req.params.id);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await lockCatalogWrite(client);
      const before = await client.query(
        'SELECT * FROM private.care_guidance_cards WHERE id=$1 FOR UPDATE',
        [id]
      );
      if (!before.rowCount) {
        await client.query('ROLLBACK');
        return void res.status(404).json({ error: 'Care-guidance card not found.' });
      }
      const actor = userContext(req);
      const updated = await client.query(
        `UPDATE private.care_guidance_cards SET status=$2,
          clinical_approver=CASE WHEN $2='approved' THEN $3 ELSE clinical_approver END,
          review_date=$4, source='dashboard' WHERE id=$1 RETURNING *`,
        [id, parsed.data.status, actor.email ?? actor.id, parsed.data.reviewDate]
      );
      await auditChange(client, req, {
        entityType: 'care_guidance',
        entityId: id,
        entityCode: before.rows[0].code,
        action: parsed.data.status === 'approved' ? 'guidance_approved' : 'guidance_retired',
        before: before.rows[0],
        after: updated.rows[0],
      });
      await client.query('COMMIT');
      res.json({ status: parsed.data.status });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Failed to update care-guidance status:', error);
      res.status(500).json({ error: 'Failed to update care-guidance status.' });
    } finally {
      client.release();
    }
  }
);

clinicalCommandsRouter.delete('/catalog/guidance/:id', requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockCatalogWrite(client);
    const before = await client.query(
      'SELECT * FROM private.care_guidance_cards WHERE id=$1 FOR UPDATE',
      [id]
    );
    if (!before.rowCount) {
      await client.query('ROLLBACK');
      return void res.status(404).json({ error: 'Care-guidance card not found.' });
    }
    if (before.rows[0].status === 'approved') {
      await client.query('ROLLBACK');
      return void res.status(409).json({
        error: 'Approved care guidance must be retired by a clinical approver before deletion.',
      });
    }
    const actor = userContext(req);
    await client.query(
      `INSERT INTO private.catalog_import_tombstones
         (entity_type, entity_key, deleted_by)
       VALUES ('care_guidance', $1, $2)
       ON CONFLICT (entity_type, entity_key) DO UPDATE
       SET deleted_by=EXCLUDED.deleted_by, deleted_at=now()`,
      [before.rows[0].code, actor.email ?? actor.id]
    );
    await auditChange(client, req, {
      entityType: 'care_guidance',
      entityId: id,
      entityCode: before.rows[0].code,
      action: 'guidance_deleted',
      before: before.rows[0],
    });
    await client.query('DELETE FROM private.care_guidance_cards WHERE id=$1', [id]);
    await client.query('COMMIT');
    res.json({ status: 'deleted' });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Failed to delete care guidance:', error);
    res.status(500).json({ error: 'Failed to delete care guidance.' });
  } finally {
    client.release();
  }
});
