import { Request, Response, NextFunction, type RequestHandler } from 'express';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import { pool } from '@/platform/database/pool.js';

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

export type DashboardPersonType =
  | 'administrator'
  | 'staff'
  | 'doctor'
  | 'lab_technician'
  | 'stylist'
  | 'technician'
  | 'other';

export interface DashboardPerson {
  id: string;
  authUserId: string;
  personType: DashboardPersonType;
  dashboardRole: DashboardRole;
  displayName: string;
}

export type DashboardRole = 'owner' | 'administrator' | 'manager';
export type AuthenticatedRequest = Request & {
  user?: User;
  dashboardPerson?: DashboardPerson;
};

export const authenticatedUser = (req: Request): User | undefined =>
  (req as AuthenticatedRequest).user;

export const authenticatedPerson = (req: Request): DashboardPerson | undefined =>
  (req as AuthenticatedRequest).dashboardPerson;

export const authenticatedRole = (req: Request): DashboardRole | undefined => {
  return authenticatedPerson(req)?.dashboardRole;
};

const isMissingDashboardRoleColumn = (error: unknown): boolean =>
  typeof error === 'object'
  && error !== null
  && 'code' in error
  && error.code === '42703';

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

    let person: {
      rowCount: number | null;
      rows: Array<{
      id: string;
      auth_user_id: string;
      person_type: DashboardPersonType;
      dashboard_role: DashboardRole | null;
      display_name: string;
      }>;
    };
    try {
      person = await pool.query<{
        id: string;
        auth_user_id: string;
        person_type: DashboardPersonType;
        dashboard_role: DashboardRole | null;
        display_name: string;
      }>(
        `SELECT id, auth_user_id, person_type, dashboard_role, display_name
         FROM business.people
        WHERE auth_user_id = $1`,
        [user.id],
      );
    } catch (error) {
      if (!isMissingDashboardRoleColumn(error)) throw error;
      const legacyPerson = await pool.query<{
        id: string;
        auth_user_id: string;
        person_type: DashboardPersonType;
        display_name: string;
      }>(
        `SELECT id, auth_user_id, person_type, display_name
           FROM business.people
          WHERE auth_user_id = $1`,
        [user.id],
      );
      person = {
        ...legacyPerson,
        rows: legacyPerson.rows.map((row) => ({
          ...row,
          dashboard_role: row.person_type === 'administrator' ? 'administrator' : 'manager',
        })),
      };
    }
    const dashboardPerson = person.rows.find(
      (row) => row.person_type !== 'doctor' && row.dashboard_role,
    );
    if (!dashboardPerson?.dashboard_role) {
      res.status(403).json({ error: 'Forbidden: User is not linked to a dashboard person' });
      return;
    }

    Object.assign(req, {
      user,
      dashboardPerson: {
        id: dashboardPerson.id,
        authUserId: dashboardPerson.auth_user_id,
        personType: dashboardPerson.person_type,
        dashboardRole: dashboardPerson.dashboard_role,
        displayName: dashboardPerson.display_name,
      } satisfies DashboardPerson,
    });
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

export const requireAdmin = requireRole('owner', 'administrator');
export const requireCatalogAccess: RequestHandler = (req, res, next) => {
  if (!authenticatedPerson(req)) {
    res.status(403).json({ error: 'Forbidden: Requires dashboard access' });
    return;
  }
  next();
};
export const requireClinicalApprover = requireCatalogAccess;
