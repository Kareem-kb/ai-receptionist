import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const DATABASE_NAME_PREFIX = 'ai_receptionist_release_gate_';
const SAFE_DATABASE_NAME = /^ai_receptionist_release_gate_[0-9a-f]{12}$/;

const databaseDirectory = new URL('../../database/', import.meta.url);

// Single source of truth for the Supabase stand-ins: ops/db/auth_shim.sql is
// also what ops/db/provision.sh applies to a real server.
const authShimUrl = new URL('../../../ops/db/auth_shim.sql', import.meta.url);

const managedHostPatterns = [
  /(^|\.)supabase\.(co|com|net)$/,
  /(^|\.)pooler\.supabase\.com$/,
  /\.rds\.amazonaws\.com$/,
  /\.neon\.tech$/,
  /\.render\.com$/,
];

export interface DisposableDatabase {
  name: string;
  url: string;
  drop: () => Promise<void>;
}

const readSql = async (relativePath: string): Promise<string> =>
  readFile(new URL(relativePath, databaseDirectory), 'utf8');

/**
 * The numbered filenames in database/config.toml define dependency order, so
 * the gate reads that list instead of guessing.
 */
const readSchemaPaths = async (): Promise<string[]> => {
  const config = await readSql('config.toml');
  const block = config.match(/schema_paths\s*=\s*\[([\s\S]*?)\]/);
  if (!block) throw new Error('database/config.toml does not declare schema_paths.');
  const paths = [...block[1].matchAll(/"\.\/(schemas\/[^"]+\.sql)"/g)].map((match) => match[1]);
  if (!paths.length) throw new Error('database/config.toml declares an empty schema_paths list.');
  return paths;
};

const requireAdminUrl = (): string => {
  const adminUrl = process.env.RELEASE_GATE_ADMIN_DATABASE_URL;
  if (!adminUrl) {
    throw new Error(
      'RELEASE_GATE_ADMIN_DATABASE_URL is required. Point it at a disposable PostgreSQL ' +
        'maintenance database (for example postgres://postgres:postgres@127.0.0.1:5432/postgres). ' +
        'The gate creates and drops its own database on that server and never reuses DATABASE_URL.'
    );
  }
  const parsed = new URL(adminUrl);
  const host = parsed.hostname.toLowerCase();
  const managed = managedHostPatterns.some((pattern) => pattern.test(host));
  if (managed && process.env.RELEASE_GATE_ALLOW_MANAGED_HOST !== 'i-know-this-is-disposable') {
    throw new Error(
      `Refusing to run the release gate against the managed host ${host}. ` +
        'Use a local or CI PostgreSQL server, or set ' +
        'RELEASE_GATE_ALLOW_MANAGED_HOST=i-know-this-is-disposable for a dedicated throwaway project.'
    );
  }
  return adminUrl;
};

const withDatabase = (adminUrl: string, databaseName: string): string => {
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
};

const runOnAdmin = async <T>(
  adminUrl: string,
  operation: (client: pg.Client) => Promise<T>
): Promise<T> => {
  const client = new pg.Client({
    connectionString: adminUrl,
    application_name: 'ai-receptionist-gate',
  });
  await client.connect();
  try {
    return await operation(client);
  } finally {
    await client.end();
  }
};

export const provisionDisposableDatabase = async (): Promise<DisposableDatabase> => {
  const adminUrl = requireAdminUrl();
  const name = `${DATABASE_NAME_PREFIX}${randomBytes(6).toString('hex')}`;
  if (!SAFE_DATABASE_NAME.test(name)) throw new Error('Generated an unsafe gate database name.');

  const schemaPaths = await readSchemaPaths();
  const shim =
    process.env.RELEASE_GATE_SKIP_SUPABASE_SHIM === 'true'
      ? null
      : await readFile(authShimUrl, 'utf8');
  const schemas = await Promise.all(schemaPaths.map((path) => readSql(path)));
  const seed = await readSql('seed.sql');

  await runOnAdmin(adminUrl, (client) =>
    client.query(`CREATE DATABASE "${name}" TEMPLATE template0 ENCODING 'UTF8'`)
  );

  const url = withDatabase(adminUrl, name);
  const drop = async () => {
    if (process.env.RELEASE_GATE_KEEP_DATABASE === 'true') {
      console.warn(`[release-gate] keeping database ${name} for inspection.`);
      return;
    }
    await runOnAdmin(adminUrl, async (client) => {
      await client.query(
        `SELECT pg_terminate_backend(pid)
           FROM pg_stat_activity
          WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [name]
      );
      await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    });
  };

  try {
    const client = new pg.Client({
      connectionString: url,
      application_name: 'ai-receptionist-gate',
    });
    await client.connect();
    try {
      if (shim) await client.query(shim);
      for (const [index, sql] of schemas.entries()) {
        try {
          await client.query(sql);
        } catch (error) {
          throw new Error(
            `Failed to apply ${schemaPaths[index]}: ${
              error instanceof Error ? error.message : String(error)
            }`,
            { cause: error }
          );
        }
      }
      await client.query(seed);
    } finally {
      await client.end();
    }
  } catch (error) {
    await drop().catch(() => undefined);
    throw error;
  }

  return { name, url, drop };
};
