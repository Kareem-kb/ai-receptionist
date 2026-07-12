/* global console, process */
import { pool } from './src/db/pool.js';
async function test() {
  try {
    const res = await pool.query(`
      SELECT column_name, table_name 
      FROM information_schema.columns 
      WHERE table_name IN ('checkpoints', 'checkpoint_blobs', 'checkpoint_writes');
    `);
    console.log(res.rows);
  } catch(e) { console.error(e); }
  process.exit(0);
}
test();
