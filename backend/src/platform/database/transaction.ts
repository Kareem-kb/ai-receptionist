import type { PoolClient } from 'pg';
import { pool } from './pool.js';

export const withTransaction = async <T>(
  work: (client: PoolClient) => Promise<T>,
  actorPersonId?: string,
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (actorPersonId) {
      await client.query(
        `SELECT set_config('app.actor_person_id', $1, true)`,
        [actorPersonId],
      );
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};
