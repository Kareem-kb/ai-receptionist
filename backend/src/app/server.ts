import { initializeCheckpointer } from '@/platform/database/checkpointer.js';
import { assertDatabaseReady, pool } from '@/platform/database/pool.js';
import type { Server } from 'node:http';
import { createApp } from './create-app.js';
import { startBackgroundJobs } from './jobs.js';

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });

export async function startServer() {
  // Validate the domain schema before touching anything that creates database
  // objects. initializeCheckpointer runs DDL, so checking first is what turns a
  // missing schema into the explicit "Missing: <object>" report instead of a raw
  // checkpointer failure.
  await assertDatabaseReady();
  await initializeCheckpointer();
  await startBackgroundJobs();

  const app = createApp();
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () =>
    console.log(`Server is running on http://localhost:${port}`)
  );

  const shutdown = async (): Promise<void> => {
    // Drain in-flight requests before closing the pool, otherwise a request that
    // is mid-query is severed when the process exits.
    try {
      await closeServer(server);
      console.log('HTTP server closed.');
    } catch (error) {
      console.error('Error closing the HTTP server', error);
    }

    try {
      await pool.end();
    } catch (error) {
      console.error('Error during database pool shutdown', error);
      process.exit(1);
      return;
    }
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown();
  });
  process.on('SIGINT', () => {
    void shutdown();
  });
  return server;
}
