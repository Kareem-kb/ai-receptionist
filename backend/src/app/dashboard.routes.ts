import { Router } from 'express';
import {
  authenticatedPerson,
  authenticatedRole,
  requireAuth,
} from '@/platform/auth/auth.middleware.js';
import { appointmentDashboardRouter } from '@/features/appointments/appointments.routes.js';
import { insightsDashboardRouter } from '@/features/insights/insights.routes.js';
import { catalogDashboardRouter } from '@/features/catalog/admin/catalog.routes.js';
import { adminUsersRouter } from '@/features/admin-users/admin-users.routes.js';
import { handoffRouter } from '@/features/handoff/handoff.routes.js';
import { rejectNonAsciiDigits } from '@/platform/validation/ascii-digits.js';
import { getClinicIdentity } from '@/features/clinic/clinic.service.js';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);
dashboardRouter.use(rejectNonAsciiDigits);
dashboardRouter.get('/me', (req, res) => {
  const person = authenticatedPerson(req);
  const role = authenticatedRole(req);
  if (!person || !role) {
    res.status(403).json({ error: 'Forbidden: User is not linked to a dashboard person' });
    return;
  }
  res.json({
    id: person.id,
    displayName: person.displayName,
    personType: person.personType,
    role,
  });
});
dashboardRouter.get('/context', async (_req, res) => {
  try {
    const clinic = await getClinicIdentity();
    res.json({
      businessName: clinic.name,
      timeZone: clinic.timezone,
    });
  } catch (error) {
    console.error('Error loading dashboard context:', error);
    res.status(500).json({ error: 'Failed to load dashboard context' });
  }
});
dashboardRouter.use(appointmentDashboardRouter);
dashboardRouter.use(insightsDashboardRouter);
dashboardRouter.use(catalogDashboardRouter);
dashboardRouter.use(adminUsersRouter);
dashboardRouter.use(handoffRouter);
