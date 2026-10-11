import {
  authenticatedRole,
  requireAdmin,
} from '@/platform/auth/auth.middleware.js';
import { pool } from '@/platform/database/pool.js';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { Router } from 'express';
import { z } from 'zod';

export const adminUsersRouter = Router();

const adminUserSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(['owner', 'administrator', 'manager']).default('manager'),
});

const dashboardUserResponse = (
  user: User,
  person: {
    id: string;
    person_type: string;
    dashboard_role: 'owner' | 'administrator' | 'manager';
    display_name: string;
  }
) => ({
  id: user.id,
  personId: person.id,
  email: user.email ?? null,
  displayName: person.display_name,
  personType: person.person_type,
  role: person.dashboard_role,
  createdAt: user.created_at,
  lastSignInAt: user.last_sign_in_at ?? null,
  status:
    user.banned_until && Date.parse(user.banned_until) > Date.now()
      ? ('blocked' as const)
      : user.last_sign_in_at
        ? ('active' as const)
        : ('never_signed_in' as const),
});

const isMissingDashboardRoleColumn = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === '42703';

let adminClient: SupabaseClient | undefined;

const getAdminClient = (): SupabaseClient | null => {
  if (adminClient) return adminClient;
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!supabaseUrl || !secretKey) return null;

  adminClient = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return adminClient;
};

adminUsersRouter.get('/admin-users', requireAdmin, async (_req, res) => {
  const supabaseAdmin = getAdminClient();
  if (!supabaseAdmin) {
    res.status(503).json({ error: 'Admin user listing is not configured' });
    return;
  }

  const perPage = 1000;
  const authUsers: User[] = [];

  for (let page = 1; page <= 1000; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) {
      console.error('Failed to list dashboard users:', error);
      res.status(502).json({ error: 'Failed to list dashboard users' });
      return;
    }

    authUsers.push(...data.users);
    if (data.users.length < perPage || (data.total > 0 && authUsers.length >= data.total)) break;
  }

  const users = authUsers.map((user) => user);

  let people: {
    rows: Array<{
      id: string;
      auth_user_id: string;
      person_type: string;
      dashboard_role: 'owner' | 'administrator' | 'manager';
      display_name: string;
    }>;
  };
  try {
    people = await pool.query<{
      id: string;
      auth_user_id: string;
      person_type: string;
      dashboard_role: 'owner' | 'administrator' | 'manager';
      display_name: string;
    }>(
      `SELECT id, auth_user_id, person_type, dashboard_role, display_name
       FROM business.people
      WHERE auth_user_id = ANY($1::uuid[])
        AND dashboard_role IS NOT NULL`,
      [users.map((user) => user.id)]
    );
  } catch (error) {
    if (!isMissingDashboardRoleColumn(error)) throw error;
    const legacyPeople = await pool.query<{
      id: string;
      auth_user_id: string;
      person_type: string;
      display_name: string;
    }>(
      `SELECT id, auth_user_id, person_type, display_name
         FROM business.people
        WHERE auth_user_id = ANY($1::uuid[])`,
      [users.map((user) => user.id)]
    );
    people = {
      ...legacyPeople,
      rows: legacyPeople.rows.map((person) => ({
        ...person,
        dashboard_role: person.person_type === 'administrator' ? 'administrator' : 'manager',
      })),
    };
  }
  const peopleByAuthId = new Map(
    people.rows
      .filter((person) => person.person_type !== 'doctor')
      .map((person) => [person.auth_user_id, person])
  );

  const linkedUsers = users
    .map((user) => {
      const person = peopleByAuthId.get(user.id);
      return person ? dashboardUserResponse(user, person) : null;
    })
    .filter((user): user is NonNullable<typeof user> => user !== null)
    .sort((left, right) => left.email?.localeCompare(right.email ?? '') ?? 1);

  res.json({ users: linkedUsers });
});

adminUsersRouter.post('/admin-users', requireAdmin, async (req, res) => {
  const parsed = adminUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address' });
    return;
  }

  const supabaseAdmin = getAdminClient();
  if (!supabaseAdmin) {
    res.status(503).json({ error: 'Admin user creation is not configured' });
    return;
  }

  // requireAdmin admits owner and administrator alike, so without this a
  // non-owner administrator could mint an owner. Nothing else in the codebase
  // distinguishes owner today, which is exactly why the assignment has to be
  // constrained here rather than left to the first feature that cares.
  if (parsed.data.role === 'owner' && authenticatedRole(req) !== 'owner') {
    res.status(403).json({ error: 'Only an owner can create another owner' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const { data, error: creationError } = await supabaseAdmin.auth.admin.createUser({
    email,
    email_confirm: true,
  });

  if (creationError || !data.user) {
    const duplicate =
      creationError?.status === 422 ||
      creationError?.code === 'email_exists' ||
      creationError?.code === 'user_already_exists';
    console.error('Failed to create admin user:', creationError);
    res.status(duplicate ? 409 : 502).json({
      error: duplicate ? 'A user with this email already exists' : 'Failed to create admin user',
    });
    return;
  }

  try {
    // On self-hosted PostgreSQL, auth.users is a two-column mirror of Supabase
    // Auth, so business.people.auth_user_id needs its row inserted here. On a
    // Supabase-hosted database the row already exists and carries many NOT NULL
    // columns, so the guard has to skip the insert outright instead of relying
    // on ON CONFLICT: a NOT NULL violation fires before the unique conflict is
    // ever evaluated. Both writes share one statement, so they commit together.
    const created = await pool.query<{ id: string }>(
      `WITH auth_mirror AS (
         INSERT INTO auth.users (id, email)
         SELECT $1::uuid, $2::text
          WHERE NOT EXISTS (
                  SELECT 1 FROM auth.users WHERE id = $1::uuid
                )
       )
       INSERT INTO business.people (
         auth_user_id,
         person_type,
         dashboard_role,
         display_name,
         is_bookable
       ) VALUES ($1::uuid, $3::text, $4::text, $2::text, false)
       RETURNING id`,
      [
        data.user.id,
        email,
        parsed.data.role === 'manager' ? 'staff' : 'administrator',
        parsed.data.role,
      ]
    );
    res.status(201).json({
      id: data.user.id,
      personId: created.rows[0].id,
      email,
      displayName: email,
      role: parsed.data.role,
    });
  } catch (error) {
    await supabaseAdmin.auth.admin.deleteUser(data.user.id).catch(() => undefined);
    console.error('Failed to link dashboard user to business person:', error);
    res.status(502).json({ error: 'Failed to link dashboard user to the business' });
  }
});
