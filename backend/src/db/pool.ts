import pg from "pg";
import * as dotenv from "dotenv";

dotenv.config();

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.SUPABASE_DATABASE_KEY,
  max: 20, // Supabase free tier allows up to 60 direct connections (or 200 via connection pooler)
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : undefined,
});

// For gracefully shutting down the pool if needed
export const closePool = async () => {
  await pool.end();
};
