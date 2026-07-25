import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';
import { pool } from '@/platform/database/pool.js';

export const adminUsersRouter = Router();

const adminUserSchema = z.object({
  email: z.string().trim().email().max(254),
  displayName: z.string().trim().min(2).max(120).optional(),
  personType: z.enum([
    'administrator',
    'staff',
    'doctor',
    'lab_technician',
    'stylist',
    'technician',
    'other',
  ]).default('administrator'),
});

const dashboardUserResponse = (
  user: User,
  person: { id: string; person_type: string; display_name: string },
) => ({
  id: user.id,
  personId: person.id,
  email: user.email ?? null,
  displayName: person.display_name,
  personType: person.person_type,
  role: person.person_type === 'administrator'
    ? 'admin'
    : person.person_type === 'doctor'
      ? 'clinician'
      : 'staff',
  createdAt: user.created_at,
  lastSignInAt: user.last_sign_in_at ?? null,
  status: user.banned_until && Date.parse(user.banned_until) > Date.now()
    ? 'blocked' as const
    : user.last_sign_in_at
      ? 'active' as const
      : 'never_signed_in' as const,
});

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

  const users = authUsers
    .map((user) => user);

  const people = await pool.query<{
    id: string;
    auth_user_id: string;
    person_type: string;
    display_name: string;
  }>(
    `SELECT id, auth_user_id, person_type, display_name
       FROM business.people
      WHERE auth_user_id = ANY($1::uuid[])`,
    [users.map((user) => user.id)],
  );
  const peopleByAuthId = new Map(people.rows.map((person) => [person.auth_user_id, person]));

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

  const email = parsed.data.email.toLowerCase();
  const { data, error: creationError } = await supabaseAdmin.auth.admin.createUser({
    email,
    email_confirm: true,
  });

  if (creationError || !data.user) {
    const duplicate = creationError?.status === 422
      || creationError?.code === 'email_exists'
      || creationError?.code === 'user_already_exists';
    console.error('Failed to create admin user:', creationError);
    res.status(duplicate ? 409 : 502).json({
      error: duplicate ? 'A user with this email already exists' : 'Failed to create admin user',
    });
    return;
  }

  try {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO business.people (
         auth_user_id,
         person_type,
         display_name,
         is_bookable
       ) VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [
        data.user.id,
        parsed.data.personType,
        parsed.data.displayName ?? email,
        ['doctor', 'lab_technician', 'stylist', 'technician'].includes(
          parsed.data.personType,
        ),
      ],
    );
    res.status(201).json({
      id: data.user.id,
      personId: created.rows[0].id,
      email,
      displayName: parsed.data.displayName ?? email,
      personType: parsed.data.personType,
    });
  } catch (error) {
    await supabaseAdmin.auth.admin.deleteUser(data.user.id).catch(() => undefined);
    console.error('Failed to link dashboard user to business person:', error);
    res.status(502).json({ error: 'Failed to link dashboard user to the business' });
  }
});
