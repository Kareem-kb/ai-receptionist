import pg from "pg";
import * as dotenv from "dotenv";
import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

dotenv.config();

const { Pool } = pg;

const databaseSsl = process.env.NODE_ENV === 'production'
  ? {
      ca: readFileSync(
        process.env.DB_SSL_CA_PATH
          ?? new URL('../../../certs/supabase-prod-ca-2021.crt', import.meta.url),
        'utf8',
      ),
      rejectUnauthorized: true,
    }
  : undefined;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? process.env.SUPABASE_DATABASE_KEY,
  max: Number.parseInt(process.env.DB_POOL_MAX || '10', 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  application_name: 'ai-mind-backend',
  statement_timeout: 15000,
  ssl: databaseSsl,
});

// Drizzle shares the existing pool. Raw SQL remains available for advanced
// Postgres operations such as advisory locks, analytics CTEs, and triggers.
export const db = drizzle(pool, { schema });

const requiredDatabaseObjects = [
  'business.profile',
  'business.people',
  'catalog.service_discovery_v',
  'scheduling.bookings',
  'scheduling.create_confirmed_booking',
  'engagement.customers',
  'automation.ai_runs',
  'knowledge.approved_chunks_v',
] as const;

export const assertDatabaseReady = async (): Promise<void> => {
  const result = await pool.query<{ object_name: string; present: boolean }>(
    `SELECT object_name,
            CASE
              WHEN object_name IN (
                'catalog.service_discovery_v',
                'knowledge.approved_chunks_v'
              ) THEN to_regclass(object_name) IS NOT NULL
              WHEN object_name = 'scheduling.create_confirmed_booking'
                THEN to_regprocedure(
                  'scheduling.create_confirmed_booking(uuid,timestamptz,uuid[],uuid,text,text,text,uuid)'
                ) IS NOT NULL
              ELSE to_regclass(object_name) IS NOT NULL
            END AS present
       FROM unnest($1::text[]) AS required(object_name)`,
    [requiredDatabaseObjects],
  );
  const missing = result.rows.filter((row) => !row.present).map((row) => row.object_name);
  if (missing.length) {
    throw new Error(`Database schema is not ready. Missing: ${missing.join(', ')}`);
  }
};

// For gracefully shutting down the pool if needed
export const closePool = async () => {
  await pool.end();
};
