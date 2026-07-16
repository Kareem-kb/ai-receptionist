import { createApp } from './create-app.js';
import { initializeCheckpointer } from '@/platform/database/checkpointer.js';
import { pool } from '@/platform/database/pool.js';
import { startReminderService } from '@/features/appointments/reminders.job.js';
import { startMaintenanceService } from '@/features/insights/maintenance.job.js';
import { assertReceptionistV2CatalogReady } from '@/features/catalog/catalog.service.js';

export async function startServer() {
  await initializeCheckpointer();
  await pool.query('SELECT 1');
  if (process.env.RECEPTIONIST_V2_ENABLED === 'true') await assertReceptionistV2CatalogReady();
  startReminderService();
  startMaintenanceService();

  const app = createApp();
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => console.log(`Server is running on http://localhost:${port}`));
  const shutdown = async () => {
    server.close(() => console.log('HTTP server closed.'));
    try { await pool.end(); process.exit(0); }
    catch (error) { console.error('Error during database pool shutdown', error); process.exit(1); }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}
