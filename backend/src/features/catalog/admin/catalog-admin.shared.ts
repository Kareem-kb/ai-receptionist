import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import type { ZodError } from 'zod';
import { authenticatedRole, authenticatedUser } from '@/platform/auth/auth.middleware.js';

export const userContext = (req: Request) => {
  const user = authenticatedUser(req);
  return {
    id: user?.id ?? '',
    email: user?.email ?? null,
    role: authenticatedRole(req) === 'clinician' ? 'clinician' as const : 'admin' as const,
  };
};

export const firstIssue = (error: ZodError) => error.issues[0]?.message ?? 'Invalid catalog data.';

export const auditChange = async (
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

export const databaseValidation = async (client: PoolClient) => {
  const result = await client.query<{ error_code: string; entity_code: string; detail: string }>(
    'SELECT * FROM private.validate_outpatient_catalog(CURRENT_DATE)',
  );
  return result.rows.map((row) => ({ code: row.error_code, entity: row.entity_code, detail: row.detail }));
};

export const rollbackValidation = async (client: PoolClient, res: Response, issues: unknown[]) => {
  await client.query('ROLLBACK');
  res.status(409).json({ error: 'Catalog validation failed.', issues });
};
