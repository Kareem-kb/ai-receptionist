import { Request, Response, NextFunction, type RequestHandler } from 'express';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

let supabase: SupabaseClient | undefined;

const getSupabaseClient = (): SupabaseClient => {
  if (!supabase) {
    supabase = createClient(
      process.env.SUPABASE_URL || '',
      process.env.SUPABASE_ANON_KEY || '',
    );
  }
  return supabase;
};

export type DashboardRole = 'admin' | 'staff' | 'clinician';
export type AuthenticatedRequest = Request & { user?: User };

export const authenticatedUser = (req: Request): User | undefined =>
  (req as AuthenticatedRequest).user;

export const authenticatedRole = (req: Request): DashboardRole | undefined => {
  const role = authenticatedUser(req)?.app_metadata?.role;
  return role === 'admin' || role === 'staff' || role === 'clinician' ? role : undefined;
};

export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing or malformed Authorization header' });
      return;
    }

    const token = authHeader.split(' ')[1];

    // Validate the token against Supabase
    const {
      data: { user },
      error,
    } = await getSupabaseClient().auth.getUser(token);

    if (error || !user) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }

    const role = user.app_metadata?.role;
    if (role !== 'admin' && role !== 'staff' && role !== 'clinician') {
      res.status(403).json({ error: 'Forbidden: Requires clinic dashboard privileges' });
      return;
    }

    // Attach user to request for downstream usage
    Object.assign(req, { user });
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Internal server error during authentication' });
  }
};

export const requireRole = (...roles: DashboardRole[]): RequestHandler => (req, res, next) => {
  const role = authenticatedRole(req);
  if (!role || !roles.includes(role)) {
    res.status(403).json({ error: `Forbidden: Requires ${roles.join(' or ')} privileges` });
    return;
  }
  next();
};

export const requireAdmin = requireRole('admin');
export const requireCatalogAccess = requireRole('admin', 'clinician');

export const requireClinicalApprover: RequestHandler = (req, res, next) => {
  const user = authenticatedUser(req);
  const role = authenticatedRole(req);
  const delegatedClinicalApproval = role === 'admin'
    && user?.app_metadata?.clinical_approver === true;
  if (role !== 'clinician' && !delegatedClinicalApproval) {
    res.status(403).json({ error: 'Forbidden: Requires clinician approval privileges' });
    return;
  }
  next();
};
