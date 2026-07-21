import { Router } from 'express';
import { requireAuth } from '@/platform/auth/auth.middleware.js';
import { appointmentDashboardRouter } from '@/features/appointments/appointments.routes.js';
import { insightsDashboardRouter } from '@/features/insights/insights.routes.js';
import { catalogDashboardRouter } from '@/features/catalog/admin/catalog.routes.js';
import { adminUsersRouter } from '@/features/admin-users/admin-users.routes.js';
import { rejectNonAsciiDigits } from '@/platform/validation/ascii-digits.js';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);
dashboardRouter.use(rejectNonAsciiDigits);
dashboardRouter.use(appointmentDashboardRouter);
dashboardRouter.use(insightsDashboardRouter);
dashboardRouter.use(catalogDashboardRouter);
dashboardRouter.use(adminUsersRouter);
