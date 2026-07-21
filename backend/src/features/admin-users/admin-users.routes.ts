import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';

export const adminUsersRouter = Router();

const adminUserSchema = z.object({
  email: z.string().trim().email().max(254),
});

const dashboardRoles = ['admin', 'staff', 'clinician'] as const;
type DashboardRole = (typeof dashboardRoles)[number];

const dashboardRole = (user: User): DashboardRole | null => {
  const role = user.app_metadata?.role;
  return dashboardRoles.find((candidate) => candidate === role) ?? null;
};

const dashboardUserResponse = (user: User, role: DashboardRole) => ({
  id: user.id,
  email: user.email ?? null,
  role,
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
    .map((user) => {
      const role = dashboardRole(user);
      return role ? dashboardUserResponse(user, role) : null;
    })
    .filter((user): user is NonNullable<typeof user> => user !== null)
    .sort((left, right) => left.email?.localeCompare(right.email ?? '') ?? 1);

  res.json({ users });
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
    app_metadata: { role: 'admin' },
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

  res.status(201).json({ id: data.user.id, email });
});
