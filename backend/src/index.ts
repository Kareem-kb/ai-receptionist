import dotenv from 'dotenv';
import { validateEnvironment } from '@/platform/config/environment.js';

dotenv.config();

const main = async () => {
  validateEnvironment();
  const { startServer } = await import('./app/server.js');
  await startServer();
};

main().catch((error) => {
  console.error('Failed to initialize dependencies. Exiting...', error);
  process.exit(1);
});
