import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { appointmentDashboardRouter } from './dashboard/appointments.js';
import { insightsDashboardRouter } from './dashboard/insights.js';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);
dashboardRouter.use(appointmentDashboardRouter);
dashboardRouter.use(insightsDashboardRouter);
