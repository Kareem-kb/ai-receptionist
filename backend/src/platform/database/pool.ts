import * as dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import pg from 'pg';

dotenv.config();

const { Pool } = pg;

const databaseSslMode =
  process.env.DB_SSL_MODE?.trim().toLowerCase() ??
  (process.env.NODE_ENV === 'production' ? 'verify-full' : 'disable');

const databaseSsl = (() => {
  if (databaseSslMode === 'disable') return undefined;
  if (databaseSslMode === 'require') return { rejectUnauthorized: false };
  if (databaseSslMode !== 'verify-full') {
    throw new Error('DB_SSL_MODE must be disable, require, or verify-full.');
  }

  // An explicit CA bundle is optional: without DB_SSL_CA_PATH the connection
  // verifies against the host trust store.
  const caPath = process.env.DB_SSL_CA_PATH;
  return {
    ...(caPath ? { ca: readFileSync(caPath, 'utf8') } : {}),
    rejectUnauthorized: true,
  };
})();

// An env var that is set but blank must behave the same as one that is absent.
// `??` alone would treat '' as present and let pg fall back to PGHOST/a local
// socket, so validation and pool construction have to agree on this rule.
const configuredValue = (value: string | undefined): string | undefined =>
  value?.trim() || undefined;

export const pool = new Pool({
  connectionString:
    configuredValue(process.env.DATABASE_URL) ?? configuredValue(process.env.SUPABASE_DATABASE_KEY),
  max: Number.parseInt(process.env.DB_POOL_MAX || '10', 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  application_name: 'ai-receptionist-backend',
  statement_timeout: 15000,
  ssl: databaseSsl,
});

// pg-pool emits 'error' for a client that fails while idle (server restart,
// network blip, firewall idle-drop). Pool extends EventEmitter and Node throws
// on an unhandled 'error' event, so without this listener a single faulty
// connection takes the whole process down.
pool.on('error', (error) => {
  console.error('[DB] idle pool client error', { message: error.message });
});

const requiredDatabaseObjects = [
  'business.profile',
  'business.people',
  'catalog.service_discovery_v',
  'scheduling.bookings',
  'scheduling.create_confirmed_booking',
  'engagement.customers',
  'engagement.handoffs',
  'automation.ai_runs',
] as const;

export const assertDatabaseReady = async (): Promise<void> => {
  const result = await pool.query<{ object_name: string; present: boolean }>(
    `SELECT object_name,
            CASE
              WHEN object_name = 'scheduling.create_confirmed_booking'
                THEN to_regprocedure(
                  'scheduling.create_confirmed_booking(uuid,timestamptz,uuid[],uuid,text,text,text,uuid)'
                ) IS NOT NULL
              ELSE to_regclass(object_name) IS NOT NULL
            END AS present
       FROM unnest($1::text[]) AS required(object_name)`,
    [requiredDatabaseObjects]
  );
  const missing = result.rows.filter((row) => !row.present).map((row) => row.object_name);
  if (missing.length) {
    throw new Error(`Database schema is not ready. Missing: ${missing.join(', ')}`);
  }
};

// Single shutdown path for the pool. Used by the interactive CLI (scripts/chat.ts)
// and by the HTTP server, so neither has to know the pg API directly.
export const closePool = async (): Promise<void> => {
  await pool.end();
};
