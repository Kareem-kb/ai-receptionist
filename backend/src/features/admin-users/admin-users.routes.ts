import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '@/platform/auth/auth.middleware.js';

export const adminUsersRouter = Router();

const adminUserSchema = z.object({
  email: z.string().trim().email().max(254),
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
