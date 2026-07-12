import pg from "pg";
import * as dotenv from "dotenv";
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

dotenv.config();

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.SUPABASE_DATABASE_KEY,
  max: Number.parseInt(process.env.DB_POOL_MAX || '10', 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : undefined,
});

// Drizzle shares the existing pool. Raw SQL remains available for advanced
// Postgres operations such as advisory locks, analytics CTEs, and triggers.
export const db = drizzle(pool, { schema });

// For gracefully shutting down the pool if needed
export const closePool = async () => {
  await pool.end();
};
