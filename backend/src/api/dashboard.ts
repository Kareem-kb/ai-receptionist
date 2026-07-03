import { Router, Request, Response } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

export const dashboardRouter = Router();

// Secure all dashboard routes with Supabase Auth
dashboardRouter.use(requireAuth);

// GET /api/dashboard/kpis
dashboardRouter.get('/kpis', async (_req: Request, res: Response) => {
  try {
    const today = new Date().toISOString().split('T')[0];

    const todayApptsQuery = await pool.query(
      `SELECT COUNT(*) FROM appointments WHERE DATE(start_time) = $1`,
      [today]
    );

    const conversionQuery = await pool.query(
      `SELECT 
         COUNT(*) FILTER (WHERE status = 'confirmed') as confirmed,
         COUNT(*) as total
       FROM appointments`
    );

    const uniquePatientsQuery = await pool.query(
      `SELECT COUNT(DISTINCT patient_phone) FROM appointments`
    );

    const total = parseInt(conversionQuery.rows[0].total) || 1;
    const confirmed = parseInt(conversionQuery.rows[0].confirmed) || 0;
    
    res.json({
      appointmentsToday: parseInt(todayApptsQuery.rows[0].count),
      conversionRate: Math.round((confirmed / total) * 100),
      uniquePatients: parseInt(uniquePatientsQuery.rows[0].count),
    });
  } catch (error) {
    console.error('Error fetching KPIs:', error);
    res.status(500).json({ error: 'Failed to fetch KPIs' });
  }
});

// GET /api/dashboard/recent-appointments
dashboardRouter.get('/recent-appointments', async (_req: Request, res: Response) => {
  try {
    const query = await pool.query(
      `SELECT a.id, a.patient_name, a.patient_phone, a.start_time, a.status, a.visit_reason, d.name as doctor_name
       FROM appointments a
       JOIN doctors d ON a.doctor_id = d.id
       ORDER BY a.created_at DESC
       LIMIT 10`
    );
    res.json(query.rows);
  } catch (error) {
    console.error('Error fetching recent appointments:', error);
    res.status(500).json({ error: 'Failed to fetch recent appointments' });
  }
});

// GET /api/dashboard/doctor-stats
dashboardRouter.get('/doctor-stats', async (_req: Request, res: Response) => {
  try {
    const query = await pool.query(
      `SELECT d.name, d.department, COUNT(a.id) as appointment_count
       FROM doctors d
       LEFT JOIN appointments a ON d.id = a.doctor_id AND a.status = 'confirmed'
       GROUP BY d.id, d.name, d.department
       ORDER BY appointment_count DESC`
    );
    res.json(query.rows);
  } catch (error) {
    console.error('Error fetching doctor stats:', error);
    res.status(500).json({ error: 'Failed to fetch doctor stats' });
  }
});
