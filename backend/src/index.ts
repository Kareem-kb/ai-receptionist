import dotenv from 'dotenv';
import { startServer } from './app/server.js';

dotenv.config();

startServer().catch((error) => {
  console.error('Failed to initialize dependencies. Exiting...', error);
  process.exit(1);
});
